import { Horizon, NetworkError, NotFoundError, StrKey } from '@stellar/stellar-sdk';
import type { StellarTestnetConfig } from './network';

const STROOP_SCALE = 10_000_000n;
const AMOUNT_PATTERN = /^(?:0|[1-9]\d*)(?:\.\d+)?$/u;
const MAX_INTEGER_DIGITS = 13;

export type UsdcBalanceResult =
  | { readonly status: 'success'; readonly balance: string; readonly issuer: string }
  | { readonly status: 'missing_trustline'; readonly issuer: string }
  | { readonly status: 'not_approved' }
  | { readonly status: 'invalid_issuer' };

export interface AccountBalances {
  readonly xlmBalance: string;
  readonly xlmSpendableBalance: string;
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
  readonly selling_liabilities?: unknown;
}

export interface AccountLike {
  readonly balances: readonly BalanceLineLike[];
  readonly subentry_count?: unknown;
  readonly num_sponsoring?: unknown;
  readonly num_sponsored?: unknown;
}

function parseStroops(value: unknown): bigint | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text === '' || !AMOUNT_PATTERN.test(text)) return null;
  const [integerPart = '', fractionPart = ''] = text.split('.');
  if (integerPart.length > MAX_INTEGER_DIGITS || fractionPart.length > 7) return null;
  const padded = fractionPart.padEnd(7, '0');
  try {
    return BigInt(integerPart) * STROOP_SCALE + BigInt(padded === '' ? '0' : padded);
  } catch {
    return null;
  }
}

function formatStroops(stroops: bigint): string {
  const integerPart = stroops / STROOP_SCALE;
  const fractionPart = (stroops % STROOP_SCALE).toString().padStart(7, '0');
  return `${integerPart.toString()}.${fractionPart}`;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function extractAccountBalances(
  account: AccountLike,
  config: Pick<StellarTestnetConfig, 'usdcIssuer' | 'usdcIssuerProblem'>,
  baseReserveStroops: unknown,
): AccountBalances | null {
  if (
    typeof baseReserveStroops !== 'number' ||
    !Number.isSafeInteger(baseReserveStroops) ||
    baseReserveStroops <= 0
  ) {
    return null;
  }
  const {
    subentry_count: subentryCount,
    num_sponsoring: numSponsoring,
    num_sponsored: numSponsored,
  } = account;
  if (
    !isNonNegativeInteger(subentryCount) ||
    !isNonNegativeInteger(numSponsoring) ||
    !isNonNegativeInteger(numSponsored)
  ) {
    return null;
  }
  const reserveUnits = 2 + subentryCount + numSponsoring - numSponsored;
  if (!Number.isSafeInteger(reserveUnits) || reserveUnits < 0) return null;

  const nativeLines = account.balances.filter((line) => line.asset_type === 'native');
  if (nativeLines.length !== 1) return null;
  const native = nativeLines[0];
  if (!native) return null;
  const rawStroops = parseStroops(native.balance);
  const sellingLiabilitiesStroops = parseStroops(native.selling_liabilities);
  if (rawStroops === null || sellingLiabilitiesStroops === null) return null;
  const minimumReserveStroops = BigInt(reserveUnits) * BigInt(baseReserveStroops);
  const spendableStroops = rawStroops - minimumReserveStroops - sellingLiabilitiesStroops;
  if (spendableStroops < 0n) return null;

  let usdc: UsdcBalanceResult;
  if (config.usdcIssuerProblem === 'invalid') {
    usdc = { status: 'invalid_issuer' };
  } else if (config.usdcIssuer === undefined) {
    usdc = { status: 'not_approved' };
  } else {
    const matchingLine = account.balances.find(
      (line) =>
        line.asset_type !== 'native' &&
        line.asset_code === 'USDC' &&
        line.asset_issuer === config.usdcIssuer,
    );
    if (!matchingLine) {
      usdc = { status: 'missing_trustline', issuer: config.usdcIssuer };
    } else if (parseStroops(matchingLine.balance) === null) {
      return null;
    } else {
      usdc = {
        status: 'success',
        balance: matchingLine.balance,
        issuer: config.usdcIssuer,
      };
    }
  }

  return {
    xlmBalance: native.balance,
    xlmSpendableBalance: formatStroops(spendableStroops),
    usdc,
  };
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
    const ledgerPage = await withTimeout(server.ledgers().order('desc').limit(1).call(), timeoutMs);
    const baseReserveStroops = ledgerPage.records[0]?.base_reserve_in_stroops;
    const balances = extractAccountBalances(account, config, baseReserveStroops);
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
