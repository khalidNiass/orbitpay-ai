import type { AppConfig } from '../../config/env.ts';
import { isValidStellarPublicKey } from '../auth/signature.ts';
import type { AuthenticatedSession } from '../auth/service.ts';
import { findAllowedAsset, resolvePaymentAssetAllowlist } from '../stellar/config.ts';
import type { PaymentAsset, PaymentAssetAllowlist } from '../stellar/config.ts';
import type { HorizonAccount, HorizonClient } from '../stellar/horizon.ts';
import { formatStroops, normalizeAmount, parseStroops, utcDateKey, utcDateValue } from './money.ts';
import { calculateSpendableXlm } from './xlm-balance.ts';
import type { PaymentRepository, PaymentWarning } from './types.ts';

// Phase 7 default limits, persisted as normal SpendingLimit rows on first use by
// the payment workflow. AI draft previews use these defaults read-only and never
// persist or modify a SpendingLimit row.
export const DEFAULT_LIMITS = {
  XLM: { maxPerTransaction: '100.0000000', dailyLimit: '500.0000000' },
  USDC: { maxPerTransaction: '100.0000000', dailyLimit: '500.0000000' },
} as const;

export interface PaymentDraftFields {
  readonly recipient: string;
  readonly assetCode: string;
  readonly amount: string;
}

export type PaymentFieldErrorCode = 'INVALID_RECIPIENT' | 'AMOUNT_INVALID' | 'UNSUPPORTED_ASSET';

export type PaymentFieldsValidation =
  | {
      readonly ok: true;
      readonly asset: PaymentAsset;
      readonly normalizedAmount: string;
    }
  | {
      readonly ok: false;
      readonly code: PaymentFieldErrorCode;
      readonly message: string;
    };

/**
 * Shared, read-only field validation used by the payment prepare workflow and
 * AI payment draft validation. It never touches the database or Horizon.
 */
export function validatePaymentFields(
  input: PaymentDraftFields,
  walletAddress: string,
  allowlist: PaymentAssetAllowlist,
): PaymentFieldsValidation {
  if (!isValidStellarPublicKey(input.recipient)) {
    return {
      ok: false,
      code: 'INVALID_RECIPIENT',
      message: 'Enter a valid Stellar public address.',
    };
  }
  if (input.recipient === walletAddress) {
    return {
      ok: false,
      code: 'INVALID_RECIPIENT',
      message: 'The recipient must be a different Stellar account.',
    };
  }
  const normalizedAmount = normalizeAmount(input.amount);
  if (normalizedAmount === null) {
    return {
      ok: false,
      code: 'AMOUNT_INVALID',
      message: 'Enter a positive amount with up to 7 decimal places.',
    };
  }
  const asset = findAllowedAsset(allowlist, input.assetCode.toUpperCase());
  if (asset === null) {
    return {
      ok: false,
      code: 'UNSUPPORTED_ASSET',
      message: 'This asset is not available for payments.',
    };
  }
  return { ok: true, asset, normalizedAmount };
}

export type DraftMissingField = 'RECIPIENT' | 'AMOUNT' | 'ASSET' | 'CONTACT_DISAMBIGUATION';

export interface DraftValidationError {
  readonly field: DraftMissingField | 'GENERAL';
  readonly code: string;
  readonly message: string;
}

export interface DraftLimitsPreview {
  readonly maxPerTransaction: string;
  readonly dailyLimit: string;
  readonly remainingToday: string;
}

export interface ValidatedPaymentDraft {
  readonly recipientType: 'ADDRESS';
  readonly recipientAddress: string;
  readonly contactId: null;
  readonly recipientName: null;
  readonly assetCode: 'XLM' | 'USDC';
  readonly assetIssuer: string | null;
  readonly amount: string;
  readonly memo: string | null;
  readonly warnings: readonly PaymentWarning[];
}

export type PaymentDraftValidationResult =
  | {
      readonly ok: true;
      readonly draft: ValidatedPaymentDraft;
      readonly limits: DraftLimitsPreview;
      readonly balanceUnavailable: boolean;
    }
  | {
      readonly ok: false;
      readonly errors: readonly DraftValidationError[];
      readonly warnings: readonly PaymentWarning[];
      readonly assetIssuer: string | null;
      readonly amount: string | null;
    };

export interface PaymentDraftValidationInput {
  readonly recipientType: 'ADDRESS' | 'CONTACT' | null;
  readonly recipientAddress: string | null;
  readonly contactId: string | null;
  readonly recipientName: string | null;
  readonly assetCode: 'XLM' | 'USDC' | null;
  readonly amount: string | null;
  readonly memo: string | null;
}

export interface ValidatePaymentDraftOptions {
  readonly config: Pick<
    AppConfig,
    'stellarNetwork' | 'paymentsEnabled' | 'paymentAssetAllowlist' | 'usdcIssuer'
  >;
  readonly repository: PaymentRepository;
  readonly horizon: HorizonClient;
  readonly now?: () => Date;
}

function findBalance(account: HorizonAccount, asset: PaymentAsset): bigint | null {
  const line = account.balances.find((entry) => {
    if (asset.code === 'XLM') return entry.assetType === 'native';
    return (
      entry.assetType !== 'native' &&
      entry.assetCode === 'USDC' &&
      entry.assetIssuer === asset.issuer
    );
  });
  if (!line) return null;
  return parseStroops(line.balance);
}

/**
 * Read-only payment draft validation for AI. Reuses the payment field rules,
 * allowlist, balance rules and spending-limit calculation, but never creates a
 * PaymentIntent, SpendingLimit, SpendingUsage or PaymentEvent row and never
 * reserves funds.
 */
export async function validatePaymentDraft(
  auth: AuthenticatedSession,
  input: PaymentDraftValidationInput,
  options: ValidatePaymentDraftOptions,
): Promise<PaymentDraftValidationResult> {
  const { config, repository, horizon } = options;
  const now = options.now ?? (() => new Date());
  const resolvedAllowlist = resolvePaymentAssetAllowlist(config);
  const warnings: PaymentWarning[] = [];

  if (config.stellarNetwork !== 'testnet') {
    return {
      ok: false,
      errors: [
        {
          field: 'GENERAL',
          code: 'WRONG_NETWORK',
          message: 'Only Stellar Testnet is supported.',
        },
      ],
      warnings,
      assetIssuer: null,
      amount: null,
    };
  }

  if (
    input.recipientType === 'CONTACT' ||
    input.contactId !== null ||
    input.recipientName !== null
  ) {
    return {
      ok: false,
      errors: [
        {
          field: 'RECIPIENT',
          code: 'INVALID_RECIPIENT',
          message: 'Contact lookup is unavailable. Enter the recipient Stellar address.',
        },
      ],
      warnings,
      assetIssuer: null,
      amount: null,
    };
  }

  if (input.recipientAddress === null || input.recipientAddress.trim() === '') {
    return {
      ok: false,
      errors: [
        {
          field: 'RECIPIENT',
          code: 'INVALID_RECIPIENT',
          message: 'Enter the recipient Stellar address.',
        },
      ],
      warnings,
      assetIssuer: null,
      amount: null,
    };
  }
  if (input.assetCode === null) {
    return {
      ok: false,
      errors: [
        {
          field: 'ASSET',
          code: 'UNSUPPORTED_ASSET',
          message: 'Choose XLM or USDC.',
        },
      ],
      warnings,
      assetIssuer: null,
      amount: null,
    };
  }
  if (input.amount === null) {
    return {
      ok: false,
      errors: [
        {
          field: 'AMOUNT',
          code: 'AMOUNT_INVALID',
          message: 'Enter a payment amount.',
        },
      ],
      warnings,
      assetIssuer: null,
      amount: null,
    };
  }

  const fieldResult = validatePaymentFields(
    {
      recipient: input.recipientAddress,
      assetCode: input.assetCode,
      amount: input.amount,
    },
    auth.walletAddress,
    resolvedAllowlist,
  );
  const memo = input.memo === null || input.memo === '' ? null : input.memo;
  if (!fieldResult.ok) {
    const field: DraftValidationError['field'] =
      fieldResult.code === 'INVALID_RECIPIENT'
        ? 'RECIPIENT'
        : fieldResult.code === 'UNSUPPORTED_ASSET'
          ? 'ASSET'
          : 'AMOUNT';
    return {
      ok: false,
      errors: [{ field, code: fieldResult.code, message: fieldResult.message }],
      warnings,
      assetIssuer: null,
      amount: null,
    };
  }
  const { asset, normalizedAmount } = fieldResult;

  if (memo !== null && Buffer.byteLength(memo, 'utf8') > 28) {
    return {
      ok: false,
      errors: [
        {
          field: 'GENERAL',
          code: 'VALIDATION_ERROR',
          message: 'The payment memo must be 28 bytes or fewer.',
        },
      ],
      warnings,
      assetIssuer: asset.issuer,
      amount: normalizedAmount,
    };
  }

  if (!config.paymentsEnabled) {
    warnings.push({
      code: 'PAYMENTS_DISABLED',
      severity: 'WARNING',
      message: 'Payments are disabled. A payment draft cannot be prepared now.',
    });
    return {
      ok: false,
      errors: [
        {
          field: 'GENERAL',
          code: 'PAYMENTS_DISABLED',
          message: 'Payments are disabled right now. Payment drafts are unavailable.',
        },
      ],
      warnings,
      assetIssuer: asset.issuer,
      amount: normalizedAmount,
    };
  }

  let balanceUnavailable = false;
  let recipientAccount: HorizonAccount | null = null;
  let sourceAccount: HorizonAccount | null = null;
  try {
    [recipientAccount, sourceAccount] = await Promise.all([
      horizon.loadAccount(input.recipientAddress),
      horizon.loadAccount(auth.walletAddress),
    ]);
  } catch {
    balanceUnavailable = true;
  }

  if (!balanceUnavailable) {
    if (recipientAccount === null) {
      return {
        ok: false,
        errors: [
          {
            field: 'RECIPIENT',
            code: 'INVALID_RECIPIENT',
            message: 'The recipient account does not exist on Stellar Testnet.',
          },
        ],
        warnings,
        assetIssuer: asset.issuer,
        amount: normalizedAmount,
      };
    }
    if (sourceAccount === null) {
      balanceUnavailable = true;
    }
  }

  let feeStroops = 100;
  try {
    const baseFee = await horizon.getBaseFeeStroops();
    feeStroops = baseFee >= 100 ? baseFee : 100;
  } catch {
    balanceUnavailable = true;
  }

  let xlmSpendableStroops: bigint | null = null;
  if (!balanceUnavailable && sourceAccount !== null) {
    try {
      const baseReserveStroops = await horizon.getBaseReserveStroops();
      const spendable = calculateSpendableXlm(sourceAccount, baseReserveStroops);
      if (spendable === null) balanceUnavailable = true;
      else xlmSpendableStroops = spendable.spendableStroops;
    } catch {
      balanceUnavailable = true;
    }
  }

  if (balanceUnavailable) {
    warnings.push({
      code: 'BALANCE_UNAVAILABLE',
      severity: 'WARNING',
      message:
        'Balance and recipient availability could not be verified because Stellar network data is unavailable. Check the address and balance before approving.',
    });
    return {
      ok: false,
      errors: [
        {
          field: 'GENERAL',
          code: 'BALANCE_UNAVAILABLE',
          message:
            "I couldn't verify the recipient and your balance because Stellar network data is unavailable. Please try again shortly.",
        },
      ],
      warnings,
      assetIssuer: asset.issuer,
      amount: normalizedAmount,
    };
  }

  const amountStroops = parseStroops(normalizedAmount) ?? 0n;
  const reserveStroops = asset.code === 'XLM' ? amountStroops + BigInt(feeStroops) : amountStroops;

  if (!balanceUnavailable && sourceAccount !== null && xlmSpendableStroops !== null) {
    if (asset.code === 'XLM') {
      if (xlmSpendableStroops < amountStroops + BigInt(feeStroops)) {
        warnings.push({
          code: 'INSUFFICIENT_BALANCE',
          severity: 'DANGER',
          message: 'The amount plus the network fee exceeds your available XLM balance.',
        });
      }
    } else {
      const assetBalance = findBalance(sourceAccount, asset);
      if (assetBalance === null) {
        warnings.push({
          code: 'INSUFFICIENT_BALANCE',
          severity: 'DANGER',
          message: 'Your account has no USDC trustline for this issuer.',
        });
      } else if (assetBalance < amountStroops) {
        warnings.push({
          code: 'INSUFFICIENT_BALANCE',
          severity: 'DANGER',
          message: 'The amount exceeds your available USDC balance.',
        });
      }
      if (xlmSpendableStroops < BigInt(feeStroops)) {
        warnings.push({
          code: 'INSUFFICIENT_BALANCE',
          severity: 'DANGER',
          message: 'Your available XLM balance cannot cover the network fee.',
        });
      }
    }
    const recipientAssetBalance =
      recipientAccount === null ? null : findBalance(recipientAccount, asset);
    if (asset.code === 'USDC' && recipientAssetBalance === null) {
      return {
        ok: false,
        errors: [
          {
            field: 'RECIPIENT',
            code: 'INVALID_RECIPIENT',
            message: 'The recipient has no trustline for this USDC issuer.',
          },
        ],
        warnings,
        assetIssuer: asset.issuer,
        amount: normalizedAmount,
      };
    }
  }

  // Read-only limit and usage preview. No default limit row is persisted.
  const at = now();
  const existingLimit = await repository.findLimit(auth.userId, asset.assetKey);
  const defaults = DEFAULT_LIMITS[asset.code];
  const maxPerTransaction = existingLimit?.maxPerTransaction ?? defaults.maxPerTransaction;
  const dailyLimit = existingLimit?.dailyLimit ?? defaults.dailyLimit;
  const usage = await repository.getUsage(
    auth.userId,
    asset.assetKey,
    utcDateValue(utcDateKey(at)),
  );
  const dailyStroops = parseStroops(dailyLimit) ?? 0n;
  const usedStroops = parseStroops(usage.usedAmount) ?? 0n;
  const reservedStroops = parseStroops(usage.reservedAmount) ?? 0n;
  const remainingStroops = dailyStroops - usedStroops - reservedStroops;
  const remainingToday = formatStroops(remainingStroops > 0n ? remainingStroops : 0n);
  const maxPerTxStroops = parseStroops(maxPerTransaction) ?? 0n;

  if (amountStroops > maxPerTxStroops || reserveStroops > remainingStroops) {
    warnings.push({
      code: 'LIMIT_EXCEEDED',
      severity: 'DANGER',
      message: 'This payment exceeds your spending limit.',
    });
  } else if (
    (maxPerTxStroops > 0n && amountStroops * 5n > maxPerTxStroops * 4n) ||
    (remainingStroops > 0n && reserveStroops * 5n > remainingStroops * 4n)
  ) {
    warnings.push({
      code: 'LIMIT_NEAR',
      severity: 'WARNING',
      message: 'This payment is close to your spending limit.',
    });
  }
  if (maxPerTxStroops > 0n && amountStroops * 2n >= maxPerTxStroops) {
    warnings.push({
      code: 'UNUSUAL_AMOUNT',
      severity: 'WARNING',
      message: 'This amount is large compared with your per-transaction limit.',
    });
  }
  warnings.push({
    code: 'NEW_RECIPIENT',
    severity: 'WARNING',
    message: 'This recipient is not a saved trusted contact. Verify the address before approving.',
  });

  return {
    ok: true,
    draft: {
      recipientType: 'ADDRESS',
      recipientAddress: input.recipientAddress,
      contactId: null,
      recipientName: null,
      assetCode: asset.code,
      assetIssuer: asset.issuer,
      amount: normalizedAmount,
      memo,
      warnings: Object.freeze(warnings),
    },
    limits: {
      maxPerTransaction,
      dailyLimit,
      remainingToday,
    },
    balanceUnavailable: false,
  };
}
