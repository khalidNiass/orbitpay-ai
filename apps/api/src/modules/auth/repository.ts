import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '../../generated/prisma/client.ts';
import { apiError } from '../../lib/errors.ts';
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

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error !== null && typeof error === 'object' && (error as { code?: unknown }).code === 'P2002'
  );
}

function toUser(record: {
  id: string;
  status: 'ACTIVE' | 'DELETING' | 'DELETED';
  createdAt: Date;
}): AuthUserRecord {
  return { id: record.id, status: record.status, createdAt: record.createdAt };
}

function toWallet(record: {
  id: string;
  userId: string;
  address: string;
  network: 'TESTNET' | 'MAINNET';
  walletProvider: 'FREIGHTER';
  isPrimary: boolean;
  createdAt: Date;
}): AuthWalletRecord {
  return {
    id: record.id,
    userId: record.userId,
    address: record.address,
    network: record.network,
    walletProvider: record.walletProvider,
    isPrimary: record.isPrimary,
    createdAt: record.createdAt,
  };
}

export function createPrismaAuthRepository(client: PrismaClient): AuthRepository {
  async function findWalletByAddress(
    address: string,
    network: 'TESTNET' | 'MAINNET',
  ): Promise<AuthSessionAccount['wallet'] | null> {
    const wallet = await client.wallet.findUnique({
      where: { address_network: { address, network } },
    });
    return wallet === null ? null : toWallet(wallet);
  }

  return {
    async createChallenge(input: CreateChallengeInput): Promise<void> {
      await client.authChallenge.create({
        data: {
          id: input.id,
          nonce: input.nonce,
          walletAddress: input.walletAddress,
          network: input.network,
          message: input.message,
          purpose: input.purpose,
          ipHash: input.ipHash,
          expiresAt: input.expiresAt,
          createdAt: input.createdAt,
        },
      });
    },

    async consumeChallenge(id: string, now: Date): Promise<AuthChallengeRecord | null> {
      // Atomic single-use: only one caller can move consumedAt from null.
      const result = await client.authChallenge.updateMany({
        where: {
          id,
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });
      if (result.count !== 1) return null;
      const challenge = await client.authChallenge.findUnique({ where: { id } });
      if (challenge === null) return null;
      return {
        id: challenge.id,
        nonce: challenge.nonce,
        walletAddress: challenge.walletAddress,
        network: challenge.network,
        message: challenge.message,
        purpose: challenge.purpose,
        expiresAt: challenge.expiresAt,
        consumedAt: challenge.consumedAt,
        createdAt: challenge.createdAt,
      };
    },

    async findOrCreateUserWallet(
      address: string,
      network: 'TESTNET' | 'MAINNET',
    ): Promise<AuthUserWallet> {
      const existingWallet = await findWalletByAddress(address, network);
      if (existingWallet !== null) {
        const user = await client.user.findUnique({ where: { id: existingWallet.userId } });
        if (user === null) throw apiError('INTERNAL_ERROR', 'Account record is incomplete.');
        return { user: toUser(user), wallet: existingWallet };
      }

      try {
        return await client.$transaction(async (tx) => {
          const user = await tx.user.create({ data: { status: 'ACTIVE' } });
          const wallet = await tx.wallet.create({
            data: {
              userId: user.id,
              address,
              network,
              walletProvider: 'FREIGHTER',
              isPrimary: true,
            },
          });
          return { user: toUser(user), wallet: toWallet(wallet) };
        });
      } catch (error) {
        // Concurrent first sign-in for the same address can hit the unique
        // (address, network) constraint. Return the account created by the winner.
        if (isUniqueConstraintError(error)) {
          const wallet = await findWalletByAddress(address, network);
          if (wallet !== null) {
            const user = await client.user.findUnique({ where: { id: wallet.userId } });
            if (user !== null) return { user: toUser(user), wallet };
          }
        }
        throw error;
      }
    },

    async createSession(input: CreateSessionInput): Promise<AuthSessionRecord> {
      return client.session.create({
        data: {
          id: input.id,
          userId: input.userId,
          network: input.network,
          refreshTokenHash: input.refreshTokenHash,
          userAgentHash: input.userAgentHash,
          ipHash: input.ipHash,
          createdAt: input.createdAt,
          lastUsedAt: input.createdAt,
          expiresAt: input.expiresAt,
        },
      });
    },

    async findSessionAccountByRefreshHash(
      refreshTokenHash: string,
    ): Promise<AuthSessionAccount | null> {
      const session = await client.session.findUnique({ where: { refreshTokenHash } });
      if (session === null) return null;
      const user = await client.user.findUnique({ where: { id: session.userId } });
      if (user === null) return null;
      const wallet = await client.wallet.findFirst({
        where: { userId: session.userId, network: session.network, isPrimary: true },
      });
      if (wallet === null) return null;
      return { session, user: toUser(user), wallet: toWallet(wallet) };
    },

    async rotateRefreshToken(
      sessionId: string,
      currentHash: string,
      newHash: string,
      now: Date,
    ): Promise<boolean> {
      const result = await client.session.updateMany({
        where: {
          id: sessionId,
          refreshTokenHash: currentHash,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: { refreshTokenHash: newHash, lastUsedAt: now },
      });
      return result.count === 1;
    },

    async revokeSessionByRefreshHash(
      refreshTokenHash: string,
      reason: string,
      now: Date,
    ): Promise<AuthSessionRecord | null> {
      const session = await client.session.findUnique({ where: { refreshTokenHash } });
      if (session === null) return null;
      if (session.revokedAt !== null) return session;
      const result = await client.session.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: now, revokedReason: reason },
      });
      if (result.count !== 1) {
        const current = await client.session.findUnique({ where: { id: session.id } });
        return current;
      }
      const updated = await client.session.findUnique({ where: { id: session.id } });
      return updated;
    },

    async revokeSessionById(sessionId: string, reason: string, now: Date): Promise<boolean> {
      const result = await client.session.updateMany({
        where: { id: sessionId, revokedAt: null },
        data: { revokedAt: now, revokedReason: reason },
      });
      return result.count === 1;
    },

    async revokeSessionForRefreshReuse(
      sessionId: string,
      event: SecurityEventInput,
    ): Promise<boolean> {
      // One transaction: the conditional revocation and the security event commit
      // together, and only the caller that moved revokedAt from null reports it.
      return client.$transaction(async (tx) => {
        const result = await tx.session.updateMany({
          where: { id: sessionId, revokedAt: null },
          data: { revokedAt: event.createdAt, revokedReason: 'REFRESH_TOKEN_REUSE' },
        });
        if (result.count !== 1) return false;
        await tx.securityEvent.create({
          data: {
            id: randomUUID(),
            userId: event.userId,
            type: event.type,
            severity: event.severity,
            message: event.message,
            metadata: event.metadata,
            ipHash: event.ipHash,
            requestId: event.requestId,
            createdAt: event.createdAt,
          },
        });
        return true;
      });
    },

    async touchSession(sessionId: string, now: Date): Promise<void> {
      await client.session.updateMany({
        where: { id: sessionId, revokedAt: null },
        data: { lastUsedAt: now },
      });
    },

    async findSessionAccountById(sessionId: string): Promise<AuthSessionAccount | null> {
      const session = await client.session.findUnique({ where: { id: sessionId } });
      if (session === null) return null;
      const user = await client.user.findUnique({ where: { id: session.userId } });
      if (user === null) return null;
      const wallet = await client.wallet.findFirst({
        where: { userId: session.userId, network: session.network, isPrimary: true },
      });
      if (wallet === null) return null;
      return { session, user: toUser(user), wallet: toWallet(wallet) };
    },

    async listActiveSessions(userId: string, now: Date): Promise<readonly AuthSessionRecord[]> {
      return client.session.findMany({
        where: { userId, revokedAt: null, expiresAt: { gt: now } },
        orderBy: { createdAt: 'desc' },
      });
    },

    async recordSecurityEvent(input: SecurityEventInput): Promise<void> {
      // Authentication must still succeed if a security event write fails;
      // callers catch and ignore this secondary record's failure.
      await client.securityEvent.create({
        data: {
          id: randomUUID(),
          userId: input.userId,
          type: input.type,
          severity: input.severity,
          message: input.message,
          metadata: input.metadata,
          ipHash: input.ipHash,
          requestId: input.requestId,
          createdAt: input.createdAt,
        },
      });
    },
  };
}
