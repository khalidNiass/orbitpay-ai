import type { HorizonAccount, HorizonBalanceLine } from '../stellar/horizon.ts';
import { parseStroops } from './money.ts';

export interface SpendableXlmBalance {
  readonly rawStroops: bigint;
  readonly minimumReserveStroops: bigint;
  readonly sellingLiabilitiesStroops: bigint;
  readonly spendableStroops: bigint;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function findNativeBalanceLine(account: HorizonAccount): HorizonBalanceLine | null {
  const nativeLines = account.balances.filter((line) => line.assetType === 'native');
  return nativeLines.length === 1 ? (nativeLines[0] ?? null) : null;
}

/**
 * Calculates spendable native XLM in stroops using Stellar's current minimum
 * reserve formula: (2 + subentries + sponsoring - sponsored) * base reserve.
 * Selling liabilities are subtracted after the minimum reserve. Returns null
 * when any required field is missing, malformed or inconsistent so callers
 * can fail closed.
 */
export function calculateSpendableXlm(
  account: HorizonAccount,
  baseReserveStroops: number,
): SpendableXlmBalance | null {
  if (
    typeof baseReserveStroops !== 'number' ||
    !Number.isSafeInteger(baseReserveStroops) ||
    baseReserveStroops <= 0
  ) {
    return null;
  }
  const { subentryCount, numSponsoring, numSponsored } = account;
  if (
    !isNonNegativeInteger(subentryCount) ||
    !isNonNegativeInteger(numSponsoring) ||
    !isNonNegativeInteger(numSponsored)
  ) {
    return null;
  }
  const reserveUnits = 2 + subentryCount + numSponsoring - numSponsored;
  if (!Number.isSafeInteger(reserveUnits) || reserveUnits < 0) return null;

  const native = findNativeBalanceLine(account);
  if (native === null) return null;

  const rawStroops = parseStroops(native.balance);
  const sellingLiabilitiesStroops = parseStroops(native.sellingLiabilities);
  if (rawStroops === null || sellingLiabilitiesStroops === null) return null;

  const minimumReserveStroops = BigInt(reserveUnits) * BigInt(baseReserveStroops);
  const spendableStroops = rawStroops - minimumReserveStroops - sellingLiabilitiesStroops;
  if (spendableStroops < 0n) return null;

  return {
    rawStroops,
    minimumReserveStroops,
    sellingLiabilitiesStroops,
    spendableStroops,
  };
}
