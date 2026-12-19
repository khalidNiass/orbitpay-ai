import { vi } from 'vitest';
import { StrKey } from '@stellar/stellar-sdk';
import { TESTNET_NETWORK_PASSPHRASE } from '../lib/stellar/network';

export const TEST_ADDRESS = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(7));
export const SECOND_ADDRESS = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(8));

export const TESTNET = {
  network: 'TESTNET',
  networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
};

export const MAINNET = {
  network: 'PUBLIC',
  networkPassphrase: 'Public Global Stellar Network ; September 2015',
};

export function makeChallenge(overrides: Record<string, unknown> = {}) {
  return {
    challengeId: '11111111-1111-4111-8111-111111111111',
    purpose: 'LOGIN' as const,
    message:
      'OrbitPay AI wants you to sign in with your Stellar Testnet account.\nAddress: ' +
      TEST_ADDRESS +
      '\nNonce: test-nonce',
    expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    ...overrides,
  };
}

export function makeSession(
  address: string = TEST_ADDRESS,
  overrides: Record<string, unknown> = {},
) {
  return {
    accessToken: 'access-token-1',
    expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    sessionExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      walletAddress: address,
      network: 'testnet' as const,
      createdAt: '2026-12-18T00:00:00.000Z',
    },
    ...overrides,
  };
}

export type AuthFetchPath = 'challenge' | 'verify' | 'refresh' | 'logout';

export interface AuthFetchCall {
  readonly path: string;
  readonly method: string;
  readonly body: unknown;
  readonly credentials: RequestCredentials | undefined;
  readonly authorization: string | null;
}

export interface AuthFetchReply {
  readonly status: number;
  readonly body?: unknown;
}

export type AuthFetchHandler = (call: AuthFetchCall) => AuthFetchReply | Promise<AuthFetchReply>;

export function createAuthFetch(handlers: Partial<Record<AuthFetchPath, AuthFetchHandler>>) {
  const calls: AuthFetchCall[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const path = new URL(url).pathname;
    const method = init?.method ?? 'GET';
    let body: unknown;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = undefined;
      }
    }
    const headers = new Headers(init?.headers);
    const call: AuthFetchCall = {
      path,
      method,
      body,
      credentials: init?.credentials,
      authorization: headers.get('Authorization'),
    };
    calls.push(call);

    const key = path.replace('/api/v1/auth/', '') as AuthFetchPath;
    const handler = handlers[key];
    if (handler === undefined) {
      return new Response(
        JSON.stringify({ error: { code: 'NOT_FOUND', message: 'No test route.' } }),
        { status: 404, headers: { 'Content-Type': 'application/json' } },
      );
    }
    const reply = await handler(call);
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status,
      headers: reply.body === undefined ? {} : { 'Content-Type': 'application/json' },
    });
  });
  return { fetchMock, calls };
}
