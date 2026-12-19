import { apiRequest } from '../api/client';
import type { ApiResult } from '../api/client';

export interface AuthUser {
  readonly id: string;
  readonly walletAddress: string;
  readonly network: 'testnet';
  readonly createdAt: string;
}

export interface AuthChallenge {
  readonly challengeId: string;
  readonly purpose: 'LOGIN';
  readonly message: string;
  readonly expiresAt: string;
}

export interface AuthSession {
  readonly accessToken: string;
  readonly expiresAt: string;
  readonly sessionExpiresAt: string;
  readonly user: AuthUser;
}

export type AuthApiResult<T> = ApiResult<T>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isAuthChallenge(value: unknown): value is AuthChallenge {
  if (!isRecord(value)) return false;
  return (
    typeof value.challengeId === 'string' &&
    value.challengeId.length > 0 &&
    value.purpose === 'LOGIN' &&
    typeof value.message === 'string' &&
    value.message.length > 0 &&
    typeof value.expiresAt === 'string' &&
    !Number.isNaN(Date.parse(value.expiresAt))
  );
}

function isAuthUser(value: unknown): value is AuthUser {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.walletAddress === 'string' &&
    value.walletAddress.length > 0 &&
    value.network === 'testnet' &&
    typeof value.createdAt === 'string'
  );
}

function isAuthSession(value: unknown): value is AuthSession {
  if (!isRecord(value)) return false;
  return (
    typeof value.accessToken === 'string' &&
    value.accessToken.length > 0 &&
    typeof value.expiresAt === 'string' &&
    typeof value.sessionExpiresAt === 'string' &&
    !Number.isNaN(Date.parse(value.expiresAt)) &&
    !Number.isNaN(Date.parse(value.sessionExpiresAt)) &&
    isAuthUser(value.user)
  );
}

export async function requestChallenge(address: string): Promise<AuthApiResult<AuthChallenge>> {
  const result = await apiRequest<unknown>('/api/v1/auth/challenge', {
    method: 'POST',
    body: { publicKey: address, network: 'testnet', purpose: 'LOGIN' },
  });
  if (!result.ok) return result;
  if (!isAuthChallenge(result.data)) {
    return {
      ok: false,
      status: result.status,
      code: 'INVALID_RESPONSE',
      message: 'The authentication challenge response was incomplete.',
    };
  }
  return { ok: true, status: result.status, data: result.data };
}

export interface VerifyChallengeInput {
  readonly challengeId: string;
  readonly publicKey: string;
  readonly signedMessage: string;
}

export async function verifyChallenge(
  input: VerifyChallengeInput,
): Promise<AuthApiResult<AuthSession>> {
  const result = await apiRequest<unknown>('/api/v1/auth/verify', {
    method: 'POST',
    body: {
      challengeId: input.challengeId,
      publicKey: input.publicKey,
      network: 'testnet',
      purpose: 'LOGIN',
      signedMessage: input.signedMessage,
    },
  });
  if (!result.ok) return result;
  if (!isAuthSession(result.data)) {
    return {
      ok: false,
      status: result.status,
      code: 'INVALID_RESPONSE',
      message: 'The authentication response was incomplete.',
    };
  }
  return { ok: true, status: result.status, data: result.data };
}

export async function refreshSession(): Promise<AuthApiResult<AuthSession>> {
  const result = await apiRequest<unknown>('/api/v1/auth/refresh', { method: 'POST' });
  if (!result.ok) return result;
  if (!isAuthSession(result.data)) {
    return {
      ok: false,
      status: result.status,
      code: 'INVALID_RESPONSE',
      message: 'The restored session response was incomplete.',
    };
  }
  return { ok: true, status: result.status, data: result.data };
}

export async function logoutSession(
  accessToken: string | null,
): Promise<{ ok: boolean; status: number }> {
  const result = await apiRequest<unknown>('/api/v1/auth/logout', {
    method: 'POST',
    accessToken,
  });
  return { ok: result.ok, status: result.status };
}
