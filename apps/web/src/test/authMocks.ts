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

export function makeTransactionListResponse(items: readonly unknown[] = []) {
  return {
    items,
    total: items.length,
    page: 1,
    limit: 20,
    totalPages: 1,
    hasMore: false,
    summary: {
      total: items.length,
      sent: 0,
      received: 0,
      successful: 0,
      failed: 0,
      pending: 0,
      unverified: 0,
      confirmed: 0,
      orbitPay: 0,
      external: 0,
    },
    supportedAssets: [{ code: 'XLM', issuer: null, assetKey: 'XLM' }],
    excludedUnsupportedCount: 0,
    meta: {
      horizonFetchedAt: '2026-12-22T15:00:00.000Z',
      windowLimit: 200,
      windowFilled: false,
    },
  };
}

export function makeTransactionEntry(overrides: Record<string, unknown> = {}) {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    network: 'testnet' as const,
    txHash: 'a'.repeat(64),
    ledger: 6384853,
    operationIndex: 0,
    direction: 'SENT' as const,
    source: 'ORBITPAY_AI' as const,
    isOrbitPayAi: true,
    orbitPayVerified: true,
    status: 'SUCCESSFUL' as const,
    confirmation: 'LEDGER' as const,
    sender: TEST_ADDRESS,
    recipient: SECOND_ADDRESS,
    counterparty: SECOND_ADDRESS,
    assetCode: 'XLM',
    assetIssuer: null,
    amount: '2.5000000',
    feeStroops: 100,
    feeXlm: '0.0000100',
    memo: null,
    createdAt: '2026-12-22T14:00:00.000Z',
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${'a'.repeat(64)}`,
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

/** Non-auth paths that a page loads, keyed by their full path. */
export type AuthFetchRoutes = Record<string, AuthFetchHandler>;

export function createAuthFetch(
  handlers: Partial<Record<AuthFetchPath, AuthFetchHandler>>,
  routes: AuthFetchRoutes = {},
) {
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

    const isAuthPath = path.startsWith('/api/v1/auth/');
    const key = isAuthPath ? (path.slice('/api/v1/auth/'.length) as AuthFetchPath) : null;
    const handler = key !== null && isAuthPath ? handlers[key] : routes[path];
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
