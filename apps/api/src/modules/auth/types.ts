export type AuthNetwork = 'TESTNET' | 'MAINNET';
export type AuthPurpose = 'LOGIN' | 'ACCOUNT_DELETE';

export interface AuthUserRecord {
  readonly id: string;
  readonly status: 'ACTIVE' | 'DELETING' | 'DELETED';
  readonly createdAt: Date;
}

export interface AuthWalletRecord {
  readonly id: string;
  readonly userId: string;
  readonly address: string;
  readonly network: AuthNetwork;
  readonly walletProvider: 'FREIGHTER';
  readonly isPrimary: boolean;
  readonly createdAt: Date;
}

export interface AuthChallengeRecord {
  readonly id: string;
  readonly nonce: string;
  readonly walletAddress: string;
  readonly network: AuthNetwork;
  readonly message: string;
  readonly purpose: AuthPurpose;
  readonly expiresAt: Date;
  readonly consumedAt: Date | null;
  readonly createdAt: Date;
}

export interface AuthSessionRecord {
  readonly id: string;
  readonly userId: string;
  readonly network: AuthNetwork;
  readonly refreshTokenHash: string;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
  readonly revokedReason: string | null;
  readonly createdAt: Date;
  readonly lastUsedAt: Date;
}

export interface AuthUserWallet {
  readonly user: AuthUserRecord;
  readonly wallet: AuthWalletRecord;
}

export interface AuthSessionAccount extends AuthUserWallet {
  readonly session: AuthSessionRecord;
}

export interface CreateSessionInput {
  readonly id: string;
  readonly userId: string;
  readonly network: AuthNetwork;
  readonly refreshTokenHash: string;
  readonly userAgentHash: string | null;
  readonly ipHash: string | null;
  readonly expiresAt: Date;
  readonly createdAt: Date;
}

export interface CreateChallengeInput {
  readonly id: string;
  readonly nonce: string;
  readonly walletAddress: string;
  readonly network: AuthNetwork;
  readonly message: string;
  readonly purpose: AuthPurpose;
  readonly ipHash: string | null;
  readonly expiresAt: Date;
  readonly createdAt: Date;
}

export interface SecurityEventInput {
  readonly userId: string | null;
  readonly type: string;
  readonly severity: 'INFO' | 'WARNING' | 'CRITICAL';
  readonly message: string;
  readonly metadata: Record<string, string | number | boolean | null>;
  readonly ipHash: string | null;
  readonly requestId: string | null;
  readonly createdAt: Date;
}

export interface AuthRepository {
  createChallenge(input: CreateChallengeInput): Promise<void>;
  consumeChallenge(id: string, now: Date): Promise<AuthChallengeRecord | null>;
  findOrCreateUserWallet(address: string, network: AuthNetwork): Promise<AuthUserWallet>;
  createSession(input: CreateSessionInput): Promise<AuthSessionRecord>;
  findSessionAccountByRefreshHash(refreshTokenHash: string): Promise<AuthSessionAccount | null>;
  rotateRefreshToken(
    sessionId: string,
    currentHash: string,
    newHash: string,
    now: Date,
  ): Promise<boolean>;
  revokeSessionByRefreshHash(
    refreshTokenHash: string,
    reason: string,
    now: Date,
  ): Promise<AuthSessionRecord | null>;
  revokeSessionById(sessionId: string, reason: string, now: Date): Promise<boolean>;
  /**
   * Atomically revokes a session for refresh-token reuse and records the reuse
   * event. Returns true only for the single caller that performed the revocation,
   * so concurrent reuse reports the event exactly once.
   */
  revokeSessionForRefreshReuse(sessionId: string, event: SecurityEventInput): Promise<boolean>;
  touchSession(sessionId: string, now: Date): Promise<void>;
  findSessionAccountById(sessionId: string): Promise<AuthSessionAccount | null>;
  listActiveSessions(userId: string, now: Date): Promise<readonly AuthSessionRecord[]>;
  recordSecurityEvent(input: SecurityEventInput): Promise<void>;
}
