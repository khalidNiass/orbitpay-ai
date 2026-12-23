import { randomUUID } from 'node:crypto';
import type {
  AuthChallengeRecord,
  AuthRepository,
  AuthSessionAccount,
  AuthSessionRecord,
  AuthUserRecord,
  AuthUserWallet,
  AuthWalletRecord,
  CreateChallengeInput,
  CreateSessionInput,
  SecurityEventInput,
} from './types.ts';

interface StoredSession extends AuthSessionRecord {
  readonly userAgentHash: string | null;
  readonly ipHash: string | null;
}

/**
 * In-memory auth repository for deterministic API integration tests. It uses
 * the same single-use and rotation conditions as the Prisma repository.
 */
export function createInMemoryAuthRepository(): AuthRepository & {
  readonly securityEvents: readonly SecurityEventInput[];
  readonly sessions: () => readonly StoredSession[];
  readonly challenges: () => readonly AuthChallengeRecord[];
  readonly users: () => readonly AuthUserRecord[];
  readonly wallets: () => readonly AuthWalletRecord[];
} {
  const challenges = new Map<string, AuthChallengeRecord>();
  const users = new Map<string, AuthUserRecord>();
  const walletsByAddress = new Map<string, AuthWalletRecord>();
  const sessions = new Map<string, StoredSession>();
  const securityEventsList: SecurityEventInput[] = [];

  function toPublicSession(session: StoredSession): AuthSessionRecord {
    return {
      id: session.id,
      userId: session.userId,
      network: session.network,
      refreshTokenHash: session.refreshTokenHash,
      expiresAt: session.expiresAt,
      revokedAt: session.revokedAt,
      revokedReason: session.revokedReason,
      createdAt: session.createdAt,
      lastUsedAt: session.lastUsedAt,
    };
  }

  function accountFor(session: StoredSession): AuthSessionAccount | null {
    const user = users.get(session.userId);
    if (!user) return null;
    const wallet = [...walletsByAddress.values()].find(
      (candidate) =>
        candidate.userId === session.userId &&
        candidate.network === session.network &&
        candidate.isPrimary,
    );
    if (!wallet) return null;
    return { session: toPublicSession(session), user, wallet };
  }

  return {
    get securityEvents() {
      return securityEventsList;
    },
    sessions: () => [...sessions.values()],
    challenges: () => [...challenges.values()],
    users: () => [...users.values()],
    wallets: () => [...walletsByAddress.values()],

    async createChallenge(input: CreateChallengeInput): Promise<void> {
      challenges.set(input.id, {
        id: input.id,
        nonce: input.nonce,
        walletAddress: input.walletAddress,
        network: input.network,
        message: input.message,
        purpose: input.purpose,
        expiresAt: input.expiresAt,
        consumedAt: null,
        createdAt: input.createdAt,
      });
    },

    async consumeChallenge(id: string, now: Date): Promise<AuthChallengeRecord | null> {
      const challenge = challenges.get(id);
      if (!challenge) return null;
      if (challenge.consumedAt !== null || challenge.expiresAt.getTime() <= now.getTime()) {
        return null;
      }
      const consumed: AuthChallengeRecord = { ...challenge, consumedAt: now };
      challenges.set(id, consumed);
      return consumed;
    },

    async findOrCreateUserWallet(
      address: string,
      network: 'TESTNET' | 'MAINNET',
    ): Promise<AuthUserWallet> {
      const key = `${network}:${address}`;
      const existingWallet = walletsByAddress.get(key);
      if (existingWallet) {
        const existingUser = users.get(existingWallet.userId);
        if (!existingUser) throw new Error('in-memory account is incomplete');
        return { user: existingUser, wallet: existingWallet };
      }
      const user: AuthUserRecord = {
        id: randomUUID(),
        status: 'ACTIVE',
        createdAt: new Date(),
      };
      const wallet: AuthWalletRecord = {
        id: randomUUID(),
        userId: user.id,
        address,
        network,
        walletProvider: 'FREIGHTER',
        isPrimary: true,
        createdAt: new Date(),
      };
      users.set(user.id, user);
      walletsByAddress.set(key, wallet);
      return { user, wallet };
    },

    async createSession(input: CreateSessionInput): Promise<AuthSessionRecord> {
      const session: StoredSession = {
        id: input.id,
        userId: input.userId,
        network: input.network,
        refreshTokenHash: input.refreshTokenHash,
        expiresAt: input.expiresAt,
        revokedAt: null,
        revokedReason: null,
        createdAt: input.createdAt,
        lastUsedAt: input.createdAt,
        userAgentHash: input.userAgentHash,
        ipHash: input.ipHash,
      };
      sessions.set(session.id, session);
      return toPublicSession(session);
    },

    async findSessionAccountByRefreshHash(
      refreshTokenHash: string,
    ): Promise<AuthSessionAccount | null> {
      for (const session of sessions.values()) {
        if (session.refreshTokenHash === refreshTokenHash) return accountFor(session);
      }
      return null;
    },

    async rotateRefreshToken(
      sessionId: string,
      currentHash: string,
      newHash: string,
      now: Date,
    ): Promise<boolean> {
      const session = sessions.get(sessionId);
      if (!session) return false;
      if (
        session.refreshTokenHash !== currentHash ||
        session.revokedAt !== null ||
        session.expiresAt.getTime() <= now.getTime()
      ) {
        return false;
      }
      sessions.set(sessionId, { ...session, refreshTokenHash: newHash, lastUsedAt: now });
      return true;
    },

    async revokeSessionByRefreshHash(
      refreshTokenHash: string,
      reason: string,
      now: Date,
    ): Promise<AuthSessionRecord | null> {
      for (const session of sessions.values()) {
        if (session.refreshTokenHash !== refreshTokenHash) continue;
        if (session.revokedAt !== null) {
          return toPublicSession(session);
        }
        const revoked: StoredSession = {
          ...session,
          revokedAt: now,
          revokedReason: reason,
        };
        sessions.set(session.id, revoked);
        return toPublicSession(revoked);
      }
      return null;
    },

    async revokeSessionById(sessionId: string, reason: string, now: Date): Promise<boolean> {
      const session = sessions.get(sessionId);
      if (!session || session.revokedAt !== null) return false;
      sessions.set(sessionId, { ...session, revokedAt: now, revokedReason: reason });
      return true;
    },

    async revokeSessionForRefreshReuse(
      sessionId: string,
      event: SecurityEventInput,
    ): Promise<boolean> {
      const session = sessions.get(sessionId);
      if (!session || session.revokedAt !== null) return false;
      sessions.set(sessionId, {
        ...session,
        revokedAt: event.createdAt,
        revokedReason: 'REFRESH_TOKEN_REUSE',
      });
      securityEventsList.push(event);
      return true;
    },

    async touchSession(sessionId: string, now: Date): Promise<void> {
      const session = sessions.get(sessionId);
      if (!session || session.revokedAt !== null) return;
      sessions.set(sessionId, { ...session, lastUsedAt: now });
    },

    async findSessionAccountById(sessionId: string): Promise<AuthSessionAccount | null> {
      const session = sessions.get(sessionId);
      return session ? accountFor(session) : null;
    },

    async listActiveSessions(userId: string, now: Date): Promise<readonly AuthSessionRecord[]> {
      return [...sessions.values()]
        .filter(
          (session) =>
            session.userId === userId &&
            session.revokedAt === null &&
            session.expiresAt.getTime() > now.getTime(),
        )
        .sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime())
        .map(toPublicSession);
    },

    async recordSecurityEvent(input: SecurityEventInput): Promise<void> {
      securityEventsList.push(input);
    },
  };
}
