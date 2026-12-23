import { randomUUID } from 'node:crypto';
import { apiError } from '../../lib/errors.ts';
import type { AppConfig } from '../../config/env.ts';
import { buildChallengeMessage } from './challenge.ts';
import { isValidStellarPublicKey, verifySep53Signature } from './signature.ts';
import {
  ACCESS_TOKEN_TTL_SECONDS,
  CHALLENGE_TTL_MS,
  SESSION_TTL_MS,
  generateChallengeNonce,
  generateRefreshToken,
  generateSessionId,
  hashContextValue,
  hashRefreshToken,
  parseRefreshToken,
  refreshTokenHashMatches,
  signAccessToken,
  verifyAccessToken,
} from './tokens.ts';
import type {
  AuthSessionAccount,
  AuthSessionRecord,
  AuthUserRecord,
  AuthWalletRecord,
} from './types.ts';
import type { AuthRepository } from './types.ts';

export interface AuthRequestContext {
  readonly ip: string | undefined;
  readonly userAgent: string | undefined;
  readonly requestId: string;
}

export interface AuthChallengeInput {
  readonly publicKey: string;
  readonly network: string;
  readonly purpose?: 'LOGIN' | undefined;
}

export interface AuthVerifyInput {
  readonly challengeId: string;
  readonly publicKey: string;
  readonly network: string;
  readonly purpose?: 'LOGIN' | undefined;
  readonly signedMessage: string;
}

export interface AuthPublicUser {
  readonly id: string;
  readonly walletAddress: string;
  readonly network: 'testnet';
  readonly createdAt: string;
}

export interface AuthChallengeResponse {
  readonly challengeId: string;
  readonly purpose: 'LOGIN';
  readonly message: string;
  readonly expiresAt: string;
}

export interface AuthSessionResponse {
  readonly accessToken: string;
  readonly expiresAt: string;
  readonly sessionExpiresAt: string;
  readonly user: AuthPublicUser;
}

export interface AuthVerifyResult {
  readonly response: AuthSessionResponse;
  readonly refreshToken: string;
  readonly refreshMaxAgeSeconds: number;
}

export type AuthRefreshResult = AuthVerifyResult;

export interface AuthenticatedSession {
  readonly userId: string;
  readonly sessionId: string;
  readonly walletAddress: string;
  readonly network: 'testnet';
  readonly user: AuthUserRecord;
  readonly wallet: AuthWalletRecord;
  readonly session: AuthSessionRecord;
}

export interface AuthSessionSummary {
  readonly id: string;
  readonly createdAt: string;
  readonly lastUsedAt: string;
  readonly expiresAt: string;
  readonly current: boolean;
}

export interface AuthService {
  createChallenge(
    input: AuthChallengeInput,
    context: AuthRequestContext,
  ): Promise<AuthChallengeResponse>;
  verifyChallenge(input: AuthVerifyInput, context: AuthRequestContext): Promise<AuthVerifyResult>;
  refreshSession(refreshToken: string, context: AuthRequestContext): Promise<AuthRefreshResult>;
  logout(
    options: { refreshToken?: string | undefined; accessToken?: string | undefined },
    context: AuthRequestContext,
  ): Promise<void>;
  authenticateAccessToken(token: string): Promise<AuthenticatedSession>;
  listSessions(authenticated: AuthenticatedSession): Promise<readonly AuthSessionSummary[]>;
  hashIp(ip: string | undefined): string | null;
}

export interface AuthServiceOptions {
  readonly config: Pick<
    AppConfig,
    'appOrigin' | 'nodeEnv' | 'stellarNetwork' | 'jwtAccessSecret' | 'jwtRefreshSecret'
  >;
  readonly repository: AuthRepository;
  readonly now?: () => Date;
  readonly logger?: {
    readonly error: (...args: readonly unknown[]) => void;
  };
}

function iso(date: Date): string {
  return date.toISOString();
}

function userFromRecord(userId: string, address: string, createdAt: Date): AuthPublicUser {
  return {
    id: userId,
    walletAddress: address,
    network: 'testnet',
    createdAt: iso(createdAt),
  };
}

function sessionResponse(
  account: Pick<AuthSessionAccount, 'session' | 'user' | 'wallet'>,
  accessToken: string,
  accessExpiresAt: Date,
): AuthSessionResponse {
  return {
    accessToken,
    expiresAt: iso(accessExpiresAt),
    sessionExpiresAt: iso(account.session.expiresAt),
    user: userFromRecord(account.user.id, account.wallet.address, account.user.createdAt),
  };
}

function accessExpiry(now: Date, sessionExpiresAt: Date): Date {
  const fixed = new Date(now.getTime() + ACCESS_TOKEN_TTL_SECONDS * 1000);
  return fixed.getTime() > sessionExpiresAt.getTime() ? sessionExpiresAt : fixed;
}

export function createAuthService(options: AuthServiceOptions): AuthService {
  const { config, repository } = options;
  const logger = options.logger;
  const now = options.now ?? (() => new Date());

  function assertTestnetEnabled(): void {
    if (config.stellarNetwork !== 'testnet') {
      throw apiError('WRONG_NETWORK', 'Only Stellar Testnet is supported.');
    }
  }

  function ipHash(ip: string | undefined): string | null {
    return hashContextValue(ip, config.jwtRefreshSecret);
  }

  function userAgentHash(userAgent: string | undefined): string | null {
    return hashContextValue(userAgent, config.jwtRefreshSecret);
  }

  async function recordEvent(input: {
    userId: string | null;
    type: string;
    severity: 'INFO' | 'WARNING' | 'CRITICAL';
    message: string;
    metadata: Record<string, string | number | boolean | null>;
    context: AuthRequestContext;
    at: Date;
  }): Promise<void> {
    try {
      await repository.recordSecurityEvent({
        userId: input.userId,
        type: input.type,
        severity: input.severity,
        message: input.message,
        metadata: input.metadata,
        ipHash: ipHash(input.context.ip),
        requestId: input.context.requestId,
        createdAt: input.at,
      });
    } catch {
      // Security events are secondary records. Do not expose internal errors or
      // block a valid authentication response on a logging write failure.
    }
  }

  async function recordVerifyFailure(
    context: AuthRequestContext,
    at: Date,
    reason: string,
    userId: string | null = null,
  ): Promise<never> {
    await recordEvent({
      userId,
      type: 'AUTH_VERIFY_FAILED',
      severity: 'WARNING',
      message: 'Wallet authentication verification failed.',
      metadata: { network: 'testnet', reason },
      context,
      at,
    });
    throw apiError('INVALID_SIGNATURE', 'Could not verify the wallet signature.');
  }

  async function recordRefreshRejection(
    context: AuthRequestContext,
    at: Date,
    reason: string,
    userId: string | null,
  ): Promise<never> {
    await recordEvent({
      userId,
      type: 'AUTH_REFRESH_REJECTED',
      severity: 'WARNING',
      message: 'Session refresh was rejected.',
      metadata: { network: 'testnet', reason },
      context,
      at,
    });
    throw apiError('SESSION_REVOKED', 'Session is no longer valid.');
  }

  // Reuse of any previously rotated generation revokes the whole session. The
  // repository commits the revocation and the single reuse event together, so
  // concurrent reuse cannot produce duplicate events. No token material is
  // recorded: metadata holds only the network and a fixed reason code.
  // A failed transaction is logged (redacted) and is NOT reported as a
  // successful revocation; the external response stays generic.
  async function recordRefreshReuse(
    account: AuthSessionAccount,
    context: AuthRequestContext,
    at: Date,
  ): Promise<never> {
    let revoked = false;
    try {
      revoked = await repository.revokeSessionForRefreshReuse(account.session.id, {
        userId: account.user.id,
        type: 'AUTH_REFRESH_REUSE',
        severity: 'CRITICAL',
        message: 'Refresh token reuse detected; the session was revoked.',
        metadata: { network: 'testnet', reason: 'refresh_token_reuse' },
        ipHash: ipHash(context.ip),
        requestId: context.requestId,
        createdAt: at,
      });
    } catch (error) {
      // Operational visibility only; never include token or hash material.
      logger?.error(
        {
          err: error instanceof Error ? { name: error.name, message: error.message } : error,
          sessionId: account.session.id,
          userId: account.user.id,
        },
        'Refresh-token reuse revocation transaction failed.',
      );
    }
    if (!revoked) {
      logger?.error(
        { sessionId: account.session.id, userId: account.user.id },
        'Refresh-token reuse revocation did not revoke the session.',
      );
    }
    throw apiError('SESSION_REVOKED', 'Session is no longer valid.');
  }

  return {
    hashIp: ipHash,

    async createChallenge(input, context) {
      assertTestnetEnabled();
      if (!isValidStellarPublicKey(input.publicKey)) {
        throw apiError('VALIDATION_ERROR', 'Request validation failed.', {
          issues: [{ path: 'publicKey', code: 'custom', message: 'Invalid Stellar public key.' }],
        });
      }
      if (input.network !== 'testnet') {
        throw apiError('WRONG_NETWORK', 'Only Stellar Testnet is supported.');
      }
      if (input.purpose !== undefined && input.purpose !== 'LOGIN') {
        throw apiError('VALIDATION_ERROR', 'Request validation failed.', {
          issues: [{ path: 'purpose', code: 'invalid_value', message: 'Invalid value.' }],
        });
      }

      const at = now();
      const expiresAt = new Date(at.getTime() + CHALLENGE_TTL_MS);
      const nonce = generateChallengeNonce();
      const challengeId = randomUUID();
      const message = buildChallengeMessage({
        appOrigin: config.appOrigin,
        address: input.publicKey,
        networkLabel: 'Testnet',
        purpose: 'LOGIN',
        nonce,
        issuedAt: at,
        expiresAt,
      });

      await repository.createChallenge({
        id: challengeId,
        nonce,
        walletAddress: input.publicKey,
        network: 'TESTNET',
        message,
        purpose: 'LOGIN',
        ipHash: ipHash(context.ip),
        expiresAt,
        createdAt: at,
      });

      await recordEvent({
        userId: null,
        type: 'AUTH_CHALLENGE_ISSUED',
        severity: 'INFO',
        message: 'Wallet authentication challenge issued.',
        metadata: { network: 'testnet', purpose: 'LOGIN' },
        context,
        at,
      });

      return {
        challengeId,
        purpose: 'LOGIN',
        message,
        expiresAt: iso(expiresAt),
      };
    },

    async verifyChallenge(input, context) {
      assertTestnetEnabled();
      const at = now();

      // Consume first, even if later checks fail. This keeps a challenge
      // single-use under concurrent attempts and prevents signature probing.
      const challenge = await repository.consumeChallenge(input.challengeId, at);
      if (challenge === null) {
        return recordVerifyFailure(context, at, 'challenge_unavailable');
      }

      const expectedPurpose = input.purpose ?? 'LOGIN';
      if (
        challenge.walletAddress !== input.publicKey ||
        challenge.network !== 'TESTNET' ||
        challenge.purpose !== 'LOGIN' ||
        input.network !== 'testnet' ||
        expectedPurpose !== 'LOGIN'
      ) {
        return recordVerifyFailure(context, at, 'challenge_mismatch');
      }

      if (!isValidStellarPublicKey(input.publicKey)) {
        return recordVerifyFailure(context, at, 'invalid_public_key');
      }
      if (!verifySep53Signature(challenge.message, input.signedMessage, input.publicKey)) {
        return recordVerifyFailure(context, at, 'invalid_signature');
      }

      const account = await repository.findOrCreateUserWallet(input.publicKey, 'TESTNET');
      if (account.user.status !== 'ACTIVE') {
        throw apiError('FORBIDDEN', 'This account is not active.');
      }

      const sessionId = generateSessionId();
      const refreshToken = generateRefreshToken(sessionId);
      const refreshTokenHash = hashRefreshToken(refreshToken, config.jwtRefreshSecret);
      const sessionExpiresAt = new Date(at.getTime() + SESSION_TTL_MS);
      const session = await repository.createSession({
        id: sessionId,
        userId: account.user.id,
        network: 'TESTNET',
        refreshTokenHash,
        userAgentHash: userAgentHash(context.userAgent),
        ipHash: ipHash(context.ip),
        expiresAt: sessionExpiresAt,
        createdAt: at,
      });

      const accessExpiresAt = accessExpiry(at, session.expiresAt);
      const accessToken = signAccessToken(
        {
          userId: account.user.id,
          sessionId: session.id,
          walletAddress: account.wallet.address,
          network: 'testnet',
          issuedAt: at,
          expiresAt: accessExpiresAt,
        },
        config.jwtAccessSecret,
      );

      const sessionAccount: AuthSessionAccount = {
        session,
        user: account.user,
        wallet: account.wallet,
      };
      const response = sessionResponse(sessionAccount, accessToken, accessExpiresAt);

      await recordEvent({
        userId: account.user.id,
        type: 'AUTH_VERIFY_SUCCESS',
        severity: 'INFO',
        message: 'Wallet authentication succeeded.',
        metadata: { network: 'testnet' },
        context,
        at,
      });
      await recordEvent({
        userId: account.user.id,
        type: 'SESSION_CREATED',
        severity: 'INFO',
        message: 'Wallet session created.',
        metadata: { network: 'testnet', sessionDays: 7 },
        context,
        at,
      });

      return {
        response,
        refreshToken,
        refreshMaxAgeSeconds: Math.max(1, Math.floor(SESSION_TTL_MS / 1000)),
      };
    },

    async refreshSession(refreshToken, context) {
      assertTestnetEnabled();
      const at = now();
      const parsed = parseRefreshToken(refreshToken);
      if (parsed === null) {
        return recordRefreshRejection(context, at, 'invalid_token', null);
      }
      const account = await repository.findSessionAccountById(parsed.sessionId);
      if (account === null) {
        return recordRefreshRejection(context, at, 'unknown_session', null);
      }
      if (
        account.session.revokedAt !== null ||
        account.session.expiresAt.getTime() <= at.getTime()
      ) {
        return recordRefreshRejection(context, at, 'revoked_or_expired', account.user.id);
      }
      if (account.user.status !== 'ACTIVE' || account.session.network !== 'TESTNET') {
        throw apiError('SESSION_REVOKED', 'Session is no longer valid.');
      }
      // Any token that is not the current generation is a reuse attempt, including
      // a token rotated away by a concurrent request with the same value.
      if (
        !refreshTokenHashMatches(
          refreshToken,
          account.session.refreshTokenHash,
          config.jwtRefreshSecret,
        )
      ) {
        return recordRefreshReuse(account, context, at);
      }

      const newRefreshToken = generateRefreshToken(account.session.id);
      const newHash = hashRefreshToken(newRefreshToken, config.jwtRefreshSecret);
      const rotated = await repository.rotateRefreshToken(
        account.session.id,
        account.session.refreshTokenHash,
        newHash,
        at,
      );
      if (!rotated) return recordRefreshReuse(account, context, at);

      const accessExpiresAt = accessExpiry(at, account.session.expiresAt);
      const accessToken = signAccessToken(
        {
          userId: account.user.id,
          sessionId: account.session.id,
          walletAddress: account.wallet.address,
          network: 'testnet',
          issuedAt: at,
          expiresAt: accessExpiresAt,
        },
        config.jwtAccessSecret,
      );
      const remainingSeconds = Math.floor(
        (account.session.expiresAt.getTime() - at.getTime()) / 1000,
      );
      return {
        response: sessionResponse(account, accessToken, accessExpiresAt),
        refreshToken: newRefreshToken,
        refreshMaxAgeSeconds: Math.max(1, remainingSeconds),
      };
    },

    async logout(input, context) {
      const at = now();

      if (typeof input.refreshToken === 'string' && input.refreshToken !== '') {
        const hash = hashRefreshToken(input.refreshToken, config.jwtRefreshSecret);
        const revoked = await repository.revokeSessionByRefreshHash(hash, 'USER_DISCONNECT', at);
        if (revoked !== null && revoked.revokedAt?.getTime() === at.getTime()) {
          await recordEvent({
            userId: revoked.userId,
            type: 'SESSION_REVOKED',
            severity: 'INFO',
            message: 'Wallet session revoked.',
            metadata: { network: 'testnet', reason: 'USER_DISCONNECT' },
            context,
            at,
          });
        }
        return;
      }

      if (typeof input.accessToken === 'string' && input.accessToken !== '') {
        const claims = verifyAccessToken(input.accessToken, config.jwtAccessSecret, at);
        if (claims !== null) {
          const revoked = await repository.revokeSessionById(
            claims.sessionId,
            'USER_DISCONNECT',
            at,
          );
          if (revoked) {
            await recordEvent({
              userId: claims.userId,
              type: 'SESSION_REVOKED',
              severity: 'INFO',
              message: 'Wallet session revoked.',
              metadata: { network: 'testnet', reason: 'USER_DISCONNECT' },
              context,
              at,
            });
          }
        }
      }
    },

    async authenticateAccessToken(token) {
      const at = now();
      const claims = verifyAccessToken(token, config.jwtAccessSecret, at);
      if (claims === null) {
        throw apiError('UNAUTHENTICATED', 'Authentication is required.');
      }
      const account = await repository.findSessionAccountById(claims.sessionId);
      if (account === null) {
        throw apiError('SESSION_REVOKED', 'Session is no longer valid.');
      }
      if (
        account.session.revokedAt !== null ||
        account.session.expiresAt.getTime() <= at.getTime()
      ) {
        throw apiError('SESSION_REVOKED', 'Session is no longer valid.');
      }
      if (
        account.session.userId !== claims.userId ||
        account.session.network !== 'TESTNET' ||
        account.wallet.address !== claims.walletAddress ||
        account.user.status !== 'ACTIVE'
      ) {
        throw apiError('UNAUTHENTICATED', 'Authentication is required.');
      }
      return {
        userId: claims.userId,
        sessionId: claims.sessionId,
        walletAddress: claims.walletAddress,
        network: 'testnet',
        user: account.user,
        wallet: account.wallet,
        session: account.session,
      };
    },

    async listSessions(authenticated) {
      const at = now();
      const sessions = await repository.listActiveSessions(authenticated.userId, at);
      return sessions.map((session) => ({
        id: session.id.slice(-8),
        createdAt: iso(session.createdAt),
        lastUsedAt: iso(session.lastUsedAt),
        expiresAt: iso(session.expiresAt),
        current: session.id === authenticated.sessionId,
      }));
    },
  };
}
