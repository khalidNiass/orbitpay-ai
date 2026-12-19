import { Horizon, NetworkError, NotFoundError, StrKey } from '@stellar/stellar-sdk';
import type { StellarTestnetConfig } from './network';

export type UsdcBalanceResult =
  | { readonly status: 'success'; readonly balance: string; readonly issuer: string }
  | { readonly status: 'missing_trustline'; readonly issuer: string }
  | { readonly status: 'not_approved' }
  | { readonly status: 'invalid_issuer' };

export interface AccountBalances {
  readonly xlmBalance: string;
  readonly usdc: UsdcBalanceResult;
}

export interface AccountBalanceSnapshot extends AccountBalances {
  readonly fetchedAt: string;
}

export type BalanceErrorCode =
  'invalid_address' | 'account_missing' | 'network_unavailable' | 'invalid_response';

export type BalanceLoadResult =
  | { readonly ok: true; readonly snapshot: AccountBalanceSnapshot }
  | { readonly ok: false; readonly code: BalanceErrorCode };

export interface BalanceLineLike {
  readonly asset_type: string;
  readonly balance: string;
  readonly asset_code?: string | undefined;
  readonly asset_issuer?: string | undefined;
}

function isDecimalAmount(value: unknown): value is string {
  return typeof value === 'string' && /^\d+(?:\.\d+)?$/u.test(value);
}

export function extractAccountBalances(
  balances: readonly BalanceLineLike[],
  config: Pick<StellarTestnetConfig, 'usdcIssuer' | 'usdcIssuerProblem'>,
): AccountBalances | null {
  const native = balances.find((line) => line.asset_type === 'native');
  if (!native || !isDecimalAmount(native.balance)) return null;

  let usdc: UsdcBalanceResult;
  if (config.usdcIssuerProblem === 'invalid') {
    usdc = { status: 'invalid_issuer' };
  } else if (config.usdcIssuer === undefined) {
    usdc = { status: 'not_approved' };
  } else {
    const matchingLine = balances.find(
      (line) =>
        line.asset_type !== 'native' &&
        line.asset_code === 'USDC' &&
        line.asset_issuer === config.usdcIssuer,
    );
    if (!matchingLine) {
      usdc = { status: 'missing_trustline', issuer: config.usdcIssuer };
    } else if (!isDecimalAmount(matchingLine.balance)) {
      return null;
    } else {
      usdc = {
        status: 'success',
        balance: matchingLine.balance,
        issuer: config.usdcIssuer,
      };
    }
  }

  return { xlmBalance: native.balance, usdc };
}

function withTimeout<T>(promise: PromiseLike<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error('failure'));
      },
    );
  });
}

export async function loadTestnetBalances(
  address: string,
  config: StellarTestnetConfig,
  timeoutMs = 10_000,
): Promise<BalanceLoadResult> {
  if (!StrKey.isValidEd25519PublicKey(address)) {
    return { ok: false, code: 'invalid_address' };
  }

  const server = new Horizon.Server(config.horizonUrl, { allowHttp: false });

  try {
    const account = await withTimeout(server.loadAccount(address), timeoutMs);
    const balances = extractAccountBalances(account.balances, config);
    if (balances === null) return { ok: false, code: 'invalid_response' };

    return {
      ok: true,
      snapshot: {
        ...balances,
        fetchedAt: new Date().toISOString(),
      },
    };
  } catch (error) {
    if (error instanceof NotFoundError) return { ok: false, code: 'account_missing' };
    if (error instanceof NetworkError) {
      return error.response.status === 404
        ? { ok: false, code: 'account_missing' }
        : { ok: false, code: 'network_unavailable' };
    }
    return { ok: false, code: 'network_unavailable' };
  }
}
