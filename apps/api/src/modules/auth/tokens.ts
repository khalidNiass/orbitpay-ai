import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { apiError } from '../../lib/errors.ts';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const CHALLENGE_TTL_MS = 5 * 60 * 1000;

interface AccessTokenPayload {
  readonly sub: string;
  readonly sid: string;
  readonly wal: string;
  readonly net: 'testnet';
  readonly iat: number;
  readonly exp: number;
  readonly jti: string;
}

export interface AccessTokenClaims {
  readonly userId: string;
  readonly sessionId: string;
  readonly walletAddress: string;
  readonly network: 'testnet';
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly tokenId: string;
}

function base64UrlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function signHmac(value: string, secret: string): string {
  return createHmac('sha256', secret).update(value, 'utf8').digest('base64url');
}

export function signAccessToken(
  claims: Omit<AccessTokenClaims, 'issuedAt' | 'expiresAt' | 'tokenId'> & {
    readonly issuedAt: Date;
    readonly expiresAt: Date;
  },
  secret: string,
): string {
  const payload: AccessTokenPayload = {
    sub: claims.userId,
    sid: claims.sessionId,
    wal: claims.walletAddress,
    net: claims.network,
    iat: Math.floor(claims.issuedAt.getTime() / 1000),
    exp: Math.floor(claims.expiresAt.getTime() / 1000),
    jti: randomUUID(),
  };
  const header = base64UrlJson({ alg: 'HS256', typ: 'JWT' });
  const body = base64UrlJson(payload);
  const signingInput = `${header}.${body}`;
  return `${signingInput}.${signHmac(signingInput, secret)}`;
}

function parseJsonPart(part: string): unknown {
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as unknown;
  } catch {
    return null;
  }
}

/**
 * Verifies an access token signature and standard claims. Session state
 * (revocation, absolute expiry, account ownership) is checked in the database
 * by the auth service after this step.
 */
export function verifyAccessToken(
  token: string,
  secret: string,
  now: Date = new Date(),
): AccessTokenClaims | null {
  if (typeof token !== 'string' || token.length === 0 || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerPart, payloadPart, signaturePart] = parts;
  if (!headerPart || !payloadPart || !signaturePart) return null;
  if (!/^[A-Za-z0-9_-]+$/u.test(headerPart) || !/^[A-Za-z0-9_-]+$/u.test(payloadPart)) {
    return null;
  }
  if (!/^[A-Za-z0-9_-]+$/u.test(signaturePart)) return null;

  const expected = Buffer.from(signHmac(`${headerPart}.${payloadPart}`, secret), 'utf8');
  const actual = Buffer.from(signaturePart, 'utf8');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

  const header = parseJsonPart(headerPart);
  if (
    header === null ||
    typeof header !== 'object' ||
    Array.isArray(header) ||
    (header as Record<string, unknown>).alg !== 'HS256' ||
    (header as Record<string, unknown>).typ !== 'JWT'
  ) {
    return null;
  }

  const payload = parseJsonPart(payloadPart);
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const record = payload as Record<string, unknown>;
  const { sub, sid, wal, net, iat, exp, jti } = record;
  if (
    typeof sub !== 'string' ||
    typeof sid !== 'string' ||
    typeof wal !== 'string' ||
    net !== 'testnet' ||
    typeof iat !== 'number' ||
    !Number.isInteger(iat) ||
    typeof exp !== 'number' ||
    !Number.isInteger(exp) ||
    typeof jti !== 'string' ||
    sub.length === 0 ||
    sid.length === 0 ||
    wal.length === 0 ||
    jti.length === 0
  ) {
    return null;
  }

  const nowSeconds = Math.floor(now.getTime() / 1000);
  if (exp <= nowSeconds) return null;
  if (iat > nowSeconds + 60) return null;
  if (exp - iat > ACCESS_TOKEN_TTL_SECONDS + 60) return null;

  return {
    userId: sub,
    sessionId: sid,
    walletAddress: wal,
    network: 'testnet',
    issuedAt: iat,
    expiresAt: exp,
    tokenId: jti,
  };
}

// Refresh tokens are self-describing so that reuse of an older rotation can be
// attributed to its session without a token-history table: rt.<sessionId>.<secret>.
// Only the HMAC-SHA256 hash of the full token is ever stored.
export const REFRESH_TOKEN_PREFIX = 'rt';
const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const REFRESH_SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/u;

export function generateRefreshToken(sessionId: string): string {
  return `${REFRESH_TOKEN_PREFIX}.${sessionId}.${randomBytes(32).toString('base64url')}`;
}

export interface ParsedRefreshToken {
  readonly sessionId: string;
}

/** Returns the session a refresh token belongs to, or null for a malformed value. */
export function parseRefreshToken(token: string): ParsedRefreshToken | null {
  if (typeof token !== 'string' || token.length === 0 || token.length > 256) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [prefix, sessionId, secret] = parts;
  if (prefix !== REFRESH_TOKEN_PREFIX) return null;
  if (sessionId === undefined || !SESSION_ID_PATTERN.test(sessionId)) return null;
  if (secret === undefined || !REFRESH_SECRET_PATTERN.test(secret)) return null;
  return { sessionId };
}

export function hashRefreshToken(token: string, secret: string): string {
  return createHmac('sha256', secret).update(token, 'utf8').digest('hex');
}

/** Constant-time comparison of a presented token against a stored hash. */
export function refreshTokenHashMatches(
  token: string,
  storedHash: string,
  secret: string,
): boolean {
  const expected = Buffer.from(storedHash, 'utf8');
  const actual = Buffer.from(hashRefreshToken(token, secret), 'utf8');
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

export function hashContextValue(value: string | undefined, secret: string): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  return createHmac('sha256', secret).update(value, 'utf8').digest('hex');
}

export function generateChallengeNonce(): string {
  return randomBytes(32).toString('base64url');
}

export function generateSessionId(): string {
  return randomUUID();
}

export function requireBearerToken(authorizationHeader: string | undefined): string {
  if (typeof authorizationHeader !== 'string') {
    throw apiError('UNAUTHENTICATED', 'Authentication is required.');
  }
  const match = /^Bearer ([A-Za-z0-9._-]+)$/u.exec(authorizationHeader.trim());
  if (!match || !match[1]) throw apiError('UNAUTHENTICATED', 'Authentication is required.');
  return match[1];
}
