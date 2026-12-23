import { createHash, randomUUID } from 'node:crypto';
import type { AppConfig } from '../../config/env.ts';
import { apiError } from '../../lib/errors.ts';
import type { AuthenticatedSession } from '../auth/service.ts';
import {
  findAllowedAsset,
  resolvePaymentAssetAllowlist,
  TESTNET_NETWORK_PASSPHRASE,
} from '../stellar/config.ts';
import type { PaymentAsset, PaymentAssetAllowlist } from '../stellar/config.ts';
import type { HorizonAccount, HorizonClient } from '../stellar/horizon.ts';
import { decodeSignedPaymentTransaction } from '../stellar/xdr.ts';
import { DEFAULT_LIMITS, validatePaymentFields } from './draft-validation.ts';
import { formatStroops, normalizeAmount, parseStroops, utcDateKey, utcDateValue } from './money.ts';
import { calculateSpendableXlm } from './xlm-balance.ts';
import type {
  PaymentIntentRecord,
  PaymentRepository,
  PaymentWarning,
  SpendingLimitRecord,
} from './types.ts';

const INTENT_TTL_MS = 10 * 60 * 1000;
const AUTHORIZATION_TTL_MS = 5 * 60 * 1000;
const TX_EXPIRY_BUFFER_MS = 60 * 1000;
const EXPLORER_TX_BASE = 'https://stellar.expert/explorer/testnet/tx/';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const TX_HASH_PATTERN = /^[0-9a-f]{64}$/u;

// Phase 7 default limits are shared with read-only AI draft validation.
export { DEFAULT_LIMITS };

export interface PaymentContext {
  readonly requestId: string;
}

export interface PrepareIntentInput {
  readonly recipient: string;
  readonly assetCode: string;
  readonly amount: string;
  readonly source?: 'MANUAL' | 'AI' | 'PREFILLED' | undefined;
}

export interface SubmittedInput {
  readonly txHash: string;
  readonly outcomeHint: 'ACCEPTED' | 'SUBMITTED' | 'ERROR';
  readonly errorCode?: string | undefined;
}

export interface PaymentIntentView {
  readonly id: string;
  readonly status: string;
  readonly network: 'testnet';
  readonly sourceAddress: string;
  readonly recipientAddress: string;
  readonly assetCode: string;
  readonly assetIssuer: string | null;
  readonly amount: string;
  readonly feeStroops: number | null;
  readonly feeXlm: string | null;
  readonly totalDebit: string | null;
  readonly sequence: string | null;
  readonly createdAt: string;
  readonly expiresAt: string | null;
  readonly authorizationExpiresAt: string | null;
  readonly txMaxTime: string | null;
  readonly txHash: string | null;
  readonly failureReason: string | null;
  readonly warnings: readonly PaymentWarning[];
  readonly explorerUrl: string | null;
  readonly verifiedLedger: number | null;
}

export interface PaymentLimitsView {
  readonly maxPerTransaction: string;
  readonly dailyLimit: string;
  readonly remainingToday: string;
}

export interface PaymentOptionsView {
  readonly network: 'testnet';
  readonly networkPassphrase: string;
  readonly paymentsEnabled: boolean;
  readonly assets: readonly PaymentAsset[];
  readonly usdcProblem: 'not_approved' | 'invalid_issuer' | null;
}

export interface PrepareIntentResult {
  readonly statusCode: 200 | 201;
  readonly replay: boolean;
  readonly body: {
    readonly intent: PaymentIntentView;
    readonly limits: PaymentLimitsView;
    readonly expiresAt: string;
  };
}

export interface AuthorizeResult {
  readonly authorizationExpiresAt: string;
  readonly txMaxTime: string;
  readonly networkPassphrase: string;
  readonly baseFeeStroops: number;
  readonly sequence: string;
  readonly intent: PaymentIntentView;
}

export interface VerifyResult {
  readonly status: string;
  readonly txHash: string | null;
  readonly ledger: number | null;
  readonly explorerUrl: string | null;
  readonly intent: PaymentIntentView;
}

export interface PaymentsService {
  getOptions(): PaymentOptionsView;
  prepareIntent(
    auth: AuthenticatedSession,
    input: PrepareIntentInput,
    idempotencyKey: string | undefined,
    context: PaymentContext,
  ): Promise<PrepareIntentResult>;
  getIntent(auth: AuthenticatedSession, id: string): Promise<PaymentIntentView>;
  authorize(
    auth: AuthenticatedSession,
    id: string,
    context: PaymentContext,
  ): Promise<AuthorizeResult>;
  reject(
    auth: AuthenticatedSession,
    id: string,
    context: PaymentContext,
  ): Promise<PaymentIntentView>;
  registerSigned(
    auth: AuthenticatedSession,
    id: string,
    signedXdr: string,
    context: PaymentContext,
  ): Promise<PaymentIntentView>;
  markSubmitted(
    auth: AuthenticatedSession,
    id: string,
    input: SubmittedInput,
    context: PaymentContext,
  ): Promise<VerifyResult>;
  verify(auth: AuthenticatedSession, id: string, context: PaymentContext): Promise<VerifyResult>;
}

export interface PaymentsServiceOptions {
  readonly config: Pick<
    AppConfig,
    | 'stellarNetwork'
    | 'paymentsEnabled'
    | 'verificationWindowSeconds'
    | 'paymentAssetAllowlist'
    | 'usdcIssuer'
  >;
  readonly repository: PaymentRepository;
  readonly horizon: HorizonClient;
  readonly now?: () => Date;
}

function iso(date: Date | null): string | null {
  return date === null ? null : date.toISOString();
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

function payloadHash(input: PrepareIntentInput, normalizedAmount: string): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        recipient: input.recipient,
        assetCode: input.assetCode.toUpperCase(),
        amount: normalizedAmount,
      }),
      'utf8',
    )
    .digest('hex');
}

function toView(
  intent: PaymentIntentRecord,
  verifiedLedger: number | null = null,
): PaymentIntentView {
  const feeXlm = intent.feeStroops === null ? null : formatStroops(BigInt(intent.feeStroops));
  let totalDebit: string | null = null;
  if (feeXlm !== null) {
    if (intent.assetCode === 'XLM') {
      const amount = parseStroops(intent.amount) ?? 0n;
      totalDebit = `${formatStroops(amount + BigInt(intent.feeStroops ?? 0))} XLM`;
    } else {
      totalDebit = `${intent.amount} USDC + ${feeXlm} XLM`;
    }
  }
  return {
    id: intent.id,
    status: intent.status,
    network: 'testnet',
    sourceAddress: intent.sourceAddress,
    recipientAddress: intent.recipientAddress,
    assetCode: intent.assetCode,
    assetIssuer: intent.assetIssuer,
    amount: intent.amount,
    feeStroops: intent.feeStroops,
    feeXlm,
    totalDebit,
    sequence: intent.sequence,
    createdAt: intent.createdAt.toISOString(),
    expiresAt: iso(intent.expiresAt),
    authorizationExpiresAt: iso(intent.authorizationExpiresAt),
    txMaxTime: iso(intent.txMaxTime),
    txHash: intent.txHash,
    failureReason: intent.failureReason,
    warnings: intent.warnings,
    explorerUrl: intent.txHash === null ? null : `${EXPLORER_TX_BASE}${intent.txHash}`,
    verifiedLedger,
  };
}

export function createPaymentsService(options: PaymentsServiceOptions): PaymentsService {
  const { config, repository, horizon } = options;
  const now = options.now ?? (() => new Date());
  const allowlist: PaymentAssetAllowlist = resolvePaymentAssetAllowlist(config);

  function assertEnabled(): void {
    if (config.stellarNetwork !== 'testnet') {
      throw apiError('WRONG_NETWORK', 'Only Stellar Testnet is supported.');
    }
    if (!config.paymentsEnabled) {
      throw apiError('PAYMENTS_DISABLED', 'Payments are temporarily disabled.');
    }
  }

  async function horizonCall<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw apiError('NETWORK_UNAVAILABLE', 'Stellar Testnet is temporarily unavailable.');
    }
  }

  async function requireSpendableXlm(sourceAccount: HorizonAccount): Promise<bigint> {
    return horizonCall(async () => {
      const baseReserveStroops = await horizon.getBaseReserveStroops();
      const balance = calculateSpendableXlm(sourceAccount, baseReserveStroops);
      if (balance === null) throw new Error('invalid_xlm_balance_data');
      return balance.spendableStroops;
    });
  }

  async function recordEvent(
    auth: AuthenticatedSession,
    type: string,
    severity: 'INFO' | 'WARNING' | 'CRITICAL',
    message: string,
    metadata: Record<string, string | number | boolean | null>,
    context: PaymentContext,
    at: Date,
  ): Promise<void> {
    await repository.recordSecurityEvent({
      userId: auth.userId,
      type,
      severity,
      message,
      metadata,
      requestId: context.requestId,
      createdAt: at,
    });
  }

  async function ensureLimit(
    auth: AuthenticatedSession,
    asset: PaymentAsset,
    at: Date,
  ): Promise<{ limit: SpendingLimitRecord; usedDefault: boolean }> {
    const existing = await repository.findLimit(auth.userId, asset.assetKey);
    if (existing !== null) return { limit: existing, usedDefault: false };
    const defaults = DEFAULT_LIMITS[asset.code];
    const limit = await repository.ensureDefaultLimit({
      userId: auth.userId,
      assetKey: asset.assetKey,
      assetCode: asset.code,
      assetIssuer: asset.issuer,
      maxPerTransaction: defaults.maxPerTransaction,
      dailyLimit: defaults.dailyLimit,
      now: at,
    });
    return { limit, usedDefault: true };
  }

  function limitPreview(
    limit: SpendingLimitRecord,
    usage: { usedAmount: string; reservedAmount: string },
  ): PaymentLimitsView {
    const daily = parseStroops(limit.dailyLimit) ?? 0n;
    const used = parseStroops(usage.usedAmount) ?? 0n;
    const reserved = parseStroops(usage.reservedAmount) ?? 0n;
    const remaining = daily - used - reserved;
    return {
      maxPerTransaction: limit.maxPerTransaction,
      dailyLimit: limit.dailyLimit,
      remainingToday: formatStroops(remaining > 0n ? remaining : 0n),
    };
  }

  function requireOwnedIntent(
    auth: AuthenticatedSession,
    intent: PaymentIntentRecord | null,
  ): PaymentIntentRecord {
    if (intent === null || intent.userId !== auth.userId) {
      throw apiError('NOT_FOUND', 'Payment intent was not found.');
    }
    return intent;
  }

  function resolveStoredAsset(intent: PaymentIntentRecord): PaymentAsset {
    const asset = findAllowedAsset(allowlist, intent.assetCode);
    if (
      asset === null ||
      asset.issuer !== intent.assetIssuer ||
      (intent.assetCode === 'USDC' && config.stellarNetwork !== 'testnet')
    ) {
      throw apiError('UNSUPPORTED_ASSET', 'This asset is not supported.');
    }
    return asset;
  }

  function assertSignedFields(
    intent: PaymentIntentRecord,
    signedXdr: string,
    at: Date,
  ): { txHash: string; txMaxTime: Date } {
    const decoded = decodeSignedPaymentTransaction(signedXdr, intent.sourceAddress);
    if (!decoded.ok) {
      throw apiError('XDR_MISMATCH', 'Signed transaction does not match the payment review.');
    }
    const tx = decoded.transaction;
    const op = tx.operations[0];
    const nowSeconds = Math.floor(at.getTime() / 1000);
    const maxAllowed = intent.authorizedTxMaxTime
      ? Math.floor(intent.authorizedTxMaxTime.getTime() / 1000)
      : 0;
    const amountMatches =
      op !== undefined &&
      op.destination === intent.recipientAddress &&
      op.assetCode === intent.assetCode &&
      (op.assetIssuer ?? null) === (intent.assetIssuer ?? null) &&
      normalizeAmount(op.amount) === intent.amount;
    const memoMatches =
      intent.memo === null
        ? tx.memoType === 'none'
        : tx.memoType === 'text' && tx.memo === intent.memo;
    const timeValid = tx.maxTime > nowSeconds && tx.maxTime > 0 && tx.maxTime <= maxAllowed;
    const feeValid = tx.feeStroops === intent.feeStroops && tx.feeStroops >= 100;
    // The authorize response returns the current account sequence. TransactionBuilder increments it.
    const expectedTxSequence =
      intent.sequence !== null && /^\d+$/.test(intent.sequence)
        ? (BigInt(intent.sequence) + 1n).toString()
        : null;
    const sequenceValid = expectedTxSequence !== null && tx.sequence === expectedTxSequence;
    if (
      !amountMatches ||
      !memoMatches ||
      !timeValid ||
      !feeValid ||
      !sequenceValid ||
      !tx.signerValid ||
      tx.minTime > nowSeconds
    ) {
      throw apiError('XDR_MISMATCH', 'Signed transaction does not match the payment review.');
    }
    return { txHash: tx.hash, txMaxTime: new Date(tx.maxTime * 1000) };
  }

  async function verifyOwnedIntent(
    auth: AuthenticatedSession,
    owned: PaymentIntentRecord,
    context: PaymentContext,
  ): Promise<VerifyResult> {
    const at = now();
    let intent = owned;

    if (['SUCCESSFUL', 'FAILED', 'REJECTED_BY_USER', 'EXPIRED'].includes(intent.status)) {
      return {
        status: intent.status,
        txHash: intent.txHash,
        ledger: null,
        explorerUrl: intent.txHash === null ? null : `${EXPLORER_TX_BASE}${intent.txHash}`,
        intent: toView(intent),
      };
    }

    if (
      intent.status === 'PREPARED' ||
      intent.status === 'AWAITING_APPROVAL' ||
      intent.txHash === null
    ) {
      if (
        intent.status === 'AWAITING_APPROVAL' &&
        intent.authorizationExpiresAt !== null &&
        at.getTime() >= intent.authorizationExpiresAt.getTime()
      ) {
        const expired = await repository.transition({
          intentId: intent.id,
          expected: ['AWAITING_APPROVAL'],
          patch: { status: 'EXPIRED', resolvedAt: at },
          now: at,
          reservationAction: 'release',
          event: {
            fromStatus: 'AWAITING_APPROVAL',
            toStatus: 'EXPIRED',
            actor: 'SYSTEM',
            metadata: { reason: 'AUTHORIZATION_EXPIRED' },
          },
        });
        if (expired) intent = expired;
      }
      return {
        status: intent.status,
        txHash: intent.txHash,
        ledger: null,
        explorerUrl: null,
        intent: toView(intent),
      };
    }

    const txHash = intent.txHash as string;
    const horizonTransaction = await horizonCall(() => horizon.getTransaction(txHash));
    const latestLedger = await horizonCall(() => horizon.getLatestLedger());

    if (horizonTransaction === null) {
      const maxTimeMs = intent.txMaxTime ? intent.txMaxTime.getTime() : null;
      if (maxTimeMs !== null && at.getTime() > maxTimeMs + TX_EXPIRY_BUFFER_MS) {
        const expired = await repository.transition({
          intentId: intent.id,
          expected: ['SIGNED', 'SUBMITTED', 'PENDING_VERIFICATION', 'VERIFICATION_REQUIRED'],
          patch: { status: 'EXPIRED', resolvedAt: at, failureReason: 'TX_EXPIRED' },
          now: at,
          reservationAction: 'release',
          event: {
            fromStatus: intent.status,
            toStatus: 'EXPIRED',
            actor: 'SYSTEM',
            metadata: { reason: 'TX_EXPIRED_AND_ABSENT' },
          },
        });
        if (expired) intent = expired;
        return {
          status: intent.status,
          txHash: intent.txHash,
          ledger: null,
          explorerUrl: null,
          intent: toView(intent),
        };
      }
      const windowMs = config.verificationWindowSeconds * 1000;
      const submittedReference = intent.submittedAt ?? intent.reservedAt ?? intent.createdAt;
      let nextStatus: string = intent.status;
      if (intent.status === 'SIGNED' || intent.status === 'SUBMITTED') {
        const moved = await repository.transition({
          intentId: intent.id,
          expected: ['SIGNED', 'SUBMITTED'],
          patch: { status: 'PENDING_VERIFICATION' },
          now: at,
          event: {
            fromStatus: intent.status,
            toStatus: 'PENDING_VERIFICATION',
            actor: 'NETWORK',
            metadata: { result: 'not_found_yet' },
          },
        });
        if (moved) {
          intent = moved;
          nextStatus = moved.status;
        }
      }
      if (
        at.getTime() - submittedReference.getTime() > windowMs &&
        nextStatus !== 'VERIFICATION_REQUIRED'
      ) {
        const moved = await repository.transition({
          intentId: intent.id,
          expected: ['SIGNED', 'SUBMITTED', 'PENDING_VERIFICATION'],
          patch: { status: 'VERIFICATION_REQUIRED' },
          now: at,
          event: {
            fromStatus: intent.status,
            toStatus: 'VERIFICATION_REQUIRED',
            actor: 'SYSTEM',
            metadata: { reason: 'VERIFICATION_WINDOW_ELAPSED' },
          },
        });
        if (moved) intent = moved;
      }
      return {
        status: intent.status,
        txHash: intent.txHash,
        ledger: null,
        explorerUrl: null,
        intent: toView(intent),
      };
    }

    // Require a validated, closed ledger before accepting any outcome.
    const ledgerValidated =
      Number.isInteger(horizonTransaction.ledger) &&
      horizonTransaction.ledger > 0 &&
      horizonTransaction.ledger <= latestLedger;
    if (!ledgerValidated) {
      return {
        status: 'PENDING_VERIFICATION',
        txHash: intent.txHash,
        ledger: null,
        explorerUrl: `${EXPLORER_TX_BASE}${intent.txHash}`,
        intent: toView(intent),
      };
    }

    const decoded = decodeSignedPaymentTransaction(
      horizonTransaction.envelopeXdr,
      intent.sourceAddress,
    );
    const tx = decoded.ok ? decoded.transaction : null;
    const op = tx?.operations[0];
    const checksPassed = {
      hash: horizonTransaction.hash === txHash,
      ledger: ledgerValidated,
      source: tx !== null && tx.source === intent.sourceAddress,
      destination: op !== undefined && op.destination === intent.recipientAddress,
      asset:
        op !== undefined &&
        op.assetCode === intent.assetCode &&
        (op.assetIssuer ?? null) === (intent.assetIssuer ?? null),
      amount: op !== undefined && normalizeAmount(op.amount) === intent.amount,
      memo:
        tx !== null &&
        (intent.memo === null
          ? tx.memoType === 'none'
          : tx.memoType === 'text' && tx.memo === intent.memo),
      success: horizonTransaction.successful === true,
    };
    const allChecksPass = Object.values(checksPassed).every(Boolean);
    const occurredAt = at;

    if (allChecksPass) {
      const recordId = randomUUID();
      const verificationId = randomUUID();
      const record = {
        id: recordId,
        userId: auth.userId,
        walletAddress: intent.sourceAddress,
        network: 'TESTNET' as const,
        txHash,
        ledger: horizonTransaction.ledger,
        direction: 'SENT' as const,
        counterparty: intent.recipientAddress,
        assetCode: intent.assetCode,
        assetIssuer: intent.assetIssuer,
        amount: intent.amount,
        feeAmount: formatStroops(BigInt(intent.feeStroops ?? 0)),
        memo: intent.memo,
        status: 'SUCCESSFUL' as const,
        source: 'ORBITPAY_AI' as const,
        isOrbitPayAi: true as const,
        paymentIntentId: intent.id,
        operationIndex: 0 as const,
        occurredAt,
        createdAt: at,
      };
      const verification = {
        id: verificationId,
        transactionRecordId: recordId,
        paymentIntentId: intent.id,
        verifiedAt: at,
        ledger: horizonTransaction.ledger,
        horizonResult: {
          hash: horizonTransaction.hash,
          ledger: horizonTransaction.ledger,
          successful: horizonTransaction.successful,
        },
        checksPassed,
        outcome: 'VERIFIED_SUCCESS' as const,
      };
      const updated = await repository.transition({
        intentId: intent.id,
        expected: ['SIGNED', 'SUBMITTED', 'PENDING_VERIFICATION', 'VERIFICATION_REQUIRED'],
        patch: { status: 'SUCCESSFUL', resolvedAt: at, failureReason: null },
        now: at,
        reservationAction: 'commit',
        record,
        verification,
        event: {
          fromStatus: intent.status,
          toStatus: 'SUCCESSFUL',
          actor: 'NETWORK',
          metadata: { ledger: horizonTransaction.ledger, txHash },
        },
      });
      if (updated) intent = updated;
      await recordEvent(
        auth,
        'PAYMENT_VERIFIED_SUCCESS',
        'INFO',
        'Payment verified on a validated ledger.',
        { intentId: intent.id, ledger: horizonTransaction.ledger, txHash },
        context,
        at,
      );
      return {
        status: intent.status,
        txHash,
        ledger: horizonTransaction.ledger,
        explorerUrl: `${EXPLORER_TX_BASE}${txHash}`,
        intent: toView(intent, horizonTransaction.ledger),
      };
    }

    // Fields matched but the transaction failed on the ledger; release the reservation.
    const failureReason = horizonTransaction.successful ? 'VERIFICATION_MISMATCH' : 'LEDGER_FAILED';
    const failed = await repository.transition({
      intentId: intent.id,
      expected: ['SIGNED', 'SUBMITTED', 'PENDING_VERIFICATION', 'VERIFICATION_REQUIRED'],
      patch: { status: 'FAILED', resolvedAt: at, failureReason },
      now: at,
      reservationAction: 'release',
      event: {
        fromStatus: intent.status,
        toStatus: 'FAILED',
        actor: 'NETWORK',
        metadata: { ledger: horizonTransaction.ledger, reason: failureReason },
      },
    });
    if (failed) intent = failed;
    await recordEvent(
      auth,
      'PAYMENT_VERIFIED_FAILED',
      'WARNING',
      'Payment failed ledger verification.',
      { intentId: intent.id, ledger: horizonTransaction.ledger, reason: failureReason },
      context,
      at,
    );
    return {
      status: intent.status,
      txHash: intent.txHash,
      ledger: horizonTransaction.ledger,
      explorerUrl: `${EXPLORER_TX_BASE}${intent.txHash}`,
      intent: toView(intent, horizonTransaction.ledger),
    };
  }

  return {
    getOptions(): PaymentOptionsView {
      return {
        network: 'testnet',
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
        paymentsEnabled: config.stellarNetwork === 'testnet' && config.paymentsEnabled,
        assets: allowlist.assets,
        usdcProblem: allowlist.usdcProblem,
      };
    },

    async prepareIntent(auth, input, idempotencyKey, context): Promise<PrepareIntentResult> {
      assertEnabled();
      const at = now();
      if (typeof idempotencyKey !== 'string' || !UUID_PATTERN.test(idempotencyKey)) {
        throw apiError('VALIDATION_ERROR', 'A valid Idempotency-Key header is required.', {
          issues: [{ path: 'Idempotency-Key', code: 'custom', message: 'A UUID is required.' }],
        });
      }
      const fields = validatePaymentFields(
        { recipient: input.recipient, assetCode: input.assetCode, amount: input.amount },
        auth.walletAddress,
        allowlist,
      );
      if (!fields.ok) throw apiError(fields.code, fields.message);
      const { asset, normalizedAmount } = fields;
      const hash = payloadHash(input, normalizedAmount);

      const existing = await repository.findIntentByIdempotency(auth.userId, idempotencyKey);
      if (existing !== null) {
        if (existing.payloadHash !== hash) {
          throw apiError(
            'IDEMPOTENCY_CONFLICT',
            'This idempotency key was used for another payment.',
          );
        }
        const limit = await repository.findLimit(
          auth.userId,
          existing.reservationAssetKey ?? asset.assetKey,
        );
        const usage = await repository.getUsage(
          auth.userId,
          existing.reservationAssetKey ?? asset.assetKey,
          utcDateValue(utcDateKey(at)),
        );
        const resolvedLimit = limit ?? (await ensureLimit(auth, asset, at)).limit;
        return {
          statusCode: 200,
          replay: true,
          body: {
            intent: toView(existing),
            limits: limitPreview(resolvedLimit, usage),
            expiresAt: existing.expiresAt ? existing.expiresAt.toISOString() : at.toISOString(),
          },
        };
      }

      const [recipientAccount, sourceAccount] = await Promise.all([
        horizonCall(() => horizon.loadAccount(input.recipient)),
        horizonCall(() => horizon.loadAccount(auth.walletAddress)),
      ]);
      if (recipientAccount === null) {
        throw apiError(
          'INVALID_RECIPIENT',
          'The recipient account does not exist on Stellar Testnet.',
        );
      }
      if (sourceAccount === null) {
        throw apiError('INSUFFICIENT_BALANCE', 'Your Stellar Testnet account was not found.');
      }

      const recipientAssetBalance = findBalance(recipientAccount, asset);
      const sourceAssetBalance = findBalance(sourceAccount, asset);
      if (asset.code === 'USDC' && recipientAssetBalance === null) {
        throw apiError('INVALID_RECIPIENT', 'The recipient has no trustline for this USDC issuer.');
      }
      if (asset.code === 'USDC' && sourceAssetBalance === null) {
        throw apiError(
          'INSUFFICIENT_BALANCE',
          'Your account has no USDC trustline for this issuer.',
        );
      }
      const amountStroops = parseStroops(normalizedAmount);
      if (amountStroops === null) {
        throw apiError('AMOUNT_INVALID', 'Enter a positive amount with up to 7 decimal places.');
      }
      if (
        asset.code === 'USDC' &&
        (sourceAssetBalance === null || sourceAssetBalance < amountStroops)
      ) {
        throw apiError('INSUFFICIENT_BALANCE', 'The amount exceeds your available balance.');
      }

      const baseFee = await horizonCall(() => horizon.getBaseFeeStroops());
      const feeStroops = baseFee >= 100 ? baseFee : 100;
      const spendableXlmStroops = await requireSpendableXlm(sourceAccount);
      if (asset.code === 'XLM') {
        if (spendableXlmStroops < amountStroops + BigInt(feeStroops)) {
          throw apiError(
            'INSUFFICIENT_BALANCE',
            'The amount plus network fee exceeds your available XLM balance.',
          );
        }
      } else if (spendableXlmStroops < BigInt(feeStroops)) {
        throw apiError(
          'INSUFFICIENT_BALANCE',
          'Your available XLM balance cannot cover the network fee.',
        );
      }

      const { limit, usedDefault } = await ensureLimit(auth, asset, at);
      const usageBefore = await repository.getUsage(
        auth.userId,
        asset.assetKey,
        utcDateValue(utcDateKey(at)),
      );
      const limits = limitPreview(limit, usageBefore);
      const maxPerTx = parseStroops(limit.maxPerTransaction) ?? 0n;
      const remaining = parseStroops(limits.remainingToday) ?? 0n;
      const reserveAmount =
        asset.code === 'XLM'
          ? formatStroops((amountStroops ?? 0n) + BigInt(feeStroops))
          : normalizedAmount;
      const reserveStroops = parseStroops(reserveAmount) ?? 0n;
      if ((amountStroops ?? 0n) > maxPerTx || reserveStroops > remaining) {
        await recordEvent(
          auth,
          'LIMIT_EXCEEDED',
          'WARNING',
          'Payment exceeded the configured spending limit.',
          { assetKey: asset.assetKey, code: 'PREPARE_LIMIT_CHECK' },
          context,
          at,
        );
        throw apiError('LIMIT_EXCEEDED', 'This payment exceeds your spending limit.', {
          asset: asset.code,
          maxPerTransaction: limit.maxPerTransaction,
          remainingToday: limits.remainingToday,
        });
      }

      const warnings: PaymentWarning[] = [];
      if (usedDefault) {
        warnings.push({
          code: 'DEFAULT_LIMIT_APPLIED',
          severity: 'INFO',
          message: 'Default Phase 7 spending limits were applied to this asset.',
        });
      }

      const expiresAt = new Date(at.getTime() + INTENT_TTL_MS);
      const intent: PaymentIntentRecord = {
        id: randomUUID(),
        userId: auth.userId,
        network: 'TESTNET',
        sourceAddress: auth.walletAddress,
        recipientAddress: input.recipient,
        assetCode: asset.code,
        assetIssuer: asset.issuer,
        amount: normalizedAmount,
        memo: null,
        memoType: null,
        status: 'PREPARED',
        source: input.source === 'AI' || input.source === 'PREFILLED' ? input.source : 'MANUAL',
        idempotencyKey,
        payloadHash: hash,
        warnings,
        feeStroops,
        sequence: null,
        txHash: null,
        signedXdrHash: null,
        reservationAssetKey: null,
        reservedAmount: null,
        reservedAt: null,
        reservationReleasedAt: null,
        committedAt: null,
        txMaxTime: null,
        failureReason: null,
        createdAt: at,
        updatedAt: at,
        preparedAt: at,
        authorizedAt: null,
        submittedAt: null,
        resolvedAt: null,
        expiresAt,
        authorizationExpiresAt: null,
        authorizedTxMaxTime: null,
      };
      const created = await repository.createIntent({
        record: intent,
        event: {
          paymentIntentId: intent.id,
          fromStatus: null,
          toStatus: 'PREPARED',
          actor: input.source === 'AI' ? 'AI' : 'USER',
          metadata: { assetCode: asset.code, feeStroops },
          createdAt: at,
        },
      });
      if (!created.created) {
        if (created.intent.payloadHash !== hash) {
          throw apiError(
            'IDEMPOTENCY_CONFLICT',
            'This idempotency key was used for another payment.',
          );
        }
        return {
          statusCode: 200,
          replay: true,
          body: {
            intent: toView(created.intent),
            limits,
            expiresAt: created.intent.expiresAt?.toISOString() ?? expiresAt.toISOString(),
          },
        };
      }
      await recordEvent(
        auth,
        'PAYMENT_PREPARED',
        'INFO',
        'Payment intent prepared.',
        { intentId: intent.id, assetCode: asset.code, feeStroops },
        context,
        at,
      );
      return {
        statusCode: 201,
        replay: false,
        body: { intent: toView(intent), limits, expiresAt: expiresAt.toISOString() },
      };
    },

    async getIntent(auth, id): Promise<PaymentIntentView> {
      const intent = requireOwnedIntent(auth, await repository.findIntentById(id));
      return toView(intent);
    },

    async authorize(auth, id, context): Promise<AuthorizeResult> {
      assertEnabled();
      const at = now();
      const intent = requireOwnedIntent(auth, await repository.findIntentById(id));
      if (intent.status !== 'PREPARED') {
        throw apiError('CONFLICT', 'This payment can no longer be authorized.');
      }
      if (intent.expiresAt !== null && at.getTime() >= intent.expiresAt.getTime()) {
        await repository.transition({
          intentId: intent.id,
          expected: ['PREPARED'],
          patch: { status: 'EXPIRED', resolvedAt: at },
          now: at,
          event: {
            fromStatus: 'PREPARED',
            toStatus: 'EXPIRED',
            actor: 'SYSTEM',
            metadata: { reason: 'PREPARED_EXPIRED' },
          },
        });
        throw apiError('INTENT_EXPIRED', 'This payment review expired. Start a new payment.');
      }
      const asset = resolveStoredAsset(intent);
      const sourceAccount = await horizonCall(() => horizon.loadAccount(auth.walletAddress));
      if (sourceAccount === null) {
        throw apiError('INSUFFICIENT_BALANCE', 'Your Stellar Testnet account was not found.');
      }
      const amount = parseStroops(intent.amount) ?? 0n;
      const fee = BigInt(intent.feeStroops ?? 0);
      if (asset.code === 'USDC') {
        const balance = findBalance(sourceAccount, asset);
        if (balance === null || balance < amount) {
          throw apiError('INSUFFICIENT_BALANCE', 'The amount exceeds your available balance.');
        }
      }
      const spendableXlmStroops = await requireSpendableXlm(sourceAccount);
      if (asset.code === 'XLM' && spendableXlmStroops < amount + fee) {
        throw apiError(
          'INSUFFICIENT_BALANCE',
          'The amount plus network fee exceeds your available XLM balance.',
        );
      }
      if (asset.code === 'USDC' && spendableXlmStroops < fee) {
        throw apiError(
          'INSUFFICIENT_BALANCE',
          'Your available XLM balance cannot cover the network fee.',
        );
      }
      const { limit } = await ensureLimit(auth, asset, at);
      const usageDate = utcDateValue(utcDateKey(at));
      const reserveAmount = asset.code === 'XLM' ? formatStroops(amount + fee) : intent.amount;
      const authorizationExpiresAt = new Date(at.getTime() + AUTHORIZATION_TTL_MS);
      const result = await repository.authorizeAndReserve({
        intentId: intent.id,
        userId: auth.userId,
        assetKey: asset.assetKey,
        reserveAmount,
        maxPerTransaction: limit.maxPerTransaction,
        dailyLimit: limit.dailyLimit,
        usageDate,
        authorizationExpiresAt,
        authorizedTxMaxTime: authorizationExpiresAt,
        sequence: sourceAccount.sequence,
        feeStroops: intent.feeStroops ?? Math.max(100, Number(fee)),
        now: at,
      });
      if (!result.ok) {
        if (result.code === 'INTENT_EXPIRED') {
          throw apiError('INTENT_EXPIRED', 'This payment review expired. Start a new payment.');
        }
        if (result.code === 'LIMIT_EXCEEDED') {
          await recordEvent(
            auth,
            'LIMIT_EXCEEDED',
            'WARNING',
            'Payment authorization exceeded the configured spending limit.',
            { intentId: intent.id, assetKey: asset.assetKey },
            context,
            at,
          );
          throw apiError('LIMIT_EXCEEDED', 'This payment exceeds your spending limit.', {
            asset: asset.code,
          });
        }
        throw apiError('CONFLICT', 'This payment can no longer be authorized.');
      }
      await recordEvent(
        auth,
        'PAYMENT_AWAITING_APPROVAL',
        'INFO',
        'Payment authorized and spending limit reserved.',
        { intentId: intent.id, assetKey: asset.assetKey, reservedAmount: reserveAmount },
        context,
        at,
      );
      return {
        authorizationExpiresAt: authorizationExpiresAt.toISOString(),
        txMaxTime: authorizationExpiresAt.toISOString(),
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
        baseFeeStroops: result.intent.feeStroops ?? intent.feeStroops ?? 100,
        sequence: sourceAccount.sequence,
        intent: toView(result.intent),
      };
    },

    async reject(auth, id, context): Promise<PaymentIntentView> {
      const at = now();
      const intent = requireOwnedIntent(auth, await repository.findIntentById(id));
      if (intent.status === 'REJECTED_BY_USER') return toView(intent);
      if (intent.status === 'PREPARED') {
        const updated = await repository.transition({
          intentId: intent.id,
          expected: ['PREPARED'],
          patch: { status: 'REJECTED_BY_USER', resolvedAt: at },
          now: at,
          event: {
            fromStatus: 'PREPARED',
            toStatus: 'REJECTED_BY_USER',
            actor: 'USER',
            metadata: { reason: 'USER_REJECTED' },
          },
        });
        if (updated) {
          await recordEvent(
            auth,
            'PAYMENT_REJECTED_BY_USER',
            'INFO',
            'Payment rejected by user.',
            { intentId: intent.id },
            context,
            at,
          );
          return toView(updated);
        }
      }
      if (intent.status === 'AWAITING_APPROVAL') {
        const updated = await repository.transition({
          intentId: intent.id,
          expected: ['AWAITING_APPROVAL'],
          patch: { status: 'REJECTED_BY_USER', resolvedAt: at },
          now: at,
          reservationAction: 'release',
          event: {
            fromStatus: 'AWAITING_APPROVAL',
            toStatus: 'REJECTED_BY_USER',
            actor: 'USER',
            metadata: { reason: 'USER_REJECTED' },
          },
        });
        if (updated) {
          await recordEvent(
            auth,
            'PAYMENT_REJECTED_BY_USER',
            'INFO',
            'Payment rejected by user.',
            { intentId: intent.id },
            context,
            at,
          );
          return toView(updated);
        }
      }
      throw apiError('CONFLICT', 'This payment can no longer be rejected.');
    },

    async registerSigned(auth, id, signedXdr, context): Promise<PaymentIntentView> {
      assertEnabled();
      const at = now();
      const intent = requireOwnedIntent(auth, await repository.findIntentById(id));
      if (intent.status === 'AWAITING_APPROVAL') {
        if (
          intent.authorizationExpiresAt !== null &&
          at.getTime() >= intent.authorizationExpiresAt.getTime()
        ) {
          const expired = await repository.transition({
            intentId: intent.id,
            expected: ['AWAITING_APPROVAL'],
            patch: { status: 'EXPIRED', resolvedAt: at },
            now: at,
            reservationAction: 'release',
            event: {
              fromStatus: 'AWAITING_APPROVAL',
              toStatus: 'EXPIRED',
              actor: 'SYSTEM',
              metadata: { reason: 'AUTHORIZATION_EXPIRED' },
            },
          });
          void expired;
          throw apiError('INTENT_EXPIRED', 'The signing window expired. Start a new payment.');
        }
        let verified: { txHash: string; txMaxTime: Date };
        try {
          verified = assertSignedFields(intent, signedXdr, at);
        } catch (error) {
          await recordEvent(
            auth,
            'PAYMENT_XDR_MISMATCH',
            'WARNING',
            'Signed transaction did not match the authorized payment.',
            { intentId: intent.id },
            context,
            at,
          );
          throw error;
        }
        const signedXdrHash = createHash('sha256').update(signedXdr, 'utf8').digest('hex');
        const result = await repository.markSigned({
          intentId: intent.id,
          txHash: verified.txHash,
          signedXdrHash,
          txMaxTime: verified.txMaxTime,
          now: at,
          event: {
            paymentIntentId: intent.id,
            fromStatus: 'AWAITING_APPROVAL',
            toStatus: 'SIGNED',
            actor: 'USER',
            metadata: { txHash: verified.txHash },
            createdAt: at,
          },
        });
        if (!result.ok) {
          if (result.code === 'DUPLICATE_PAYMENT') {
            throw apiError('DUPLICATE_PAYMENT', 'This signed transaction is already registered.');
          }
          throw apiError('CONFLICT', 'This payment can no longer be signed.');
        }
        await recordEvent(
          auth,
          'PAYMENT_SIGNED',
          'INFO',
          'Signed transaction registered.',
          { intentId: intent.id, txHash: verified.txHash },
          context,
          at,
        );
        return toView(result.intent);
      }

      if (
        [
          'SIGNED',
          'SUBMITTED',
          'PENDING_VERIFICATION',
          'VERIFICATION_REQUIRED',
          'SUCCESSFUL',
        ].includes(intent.status) &&
        intent.txHash !== null
      ) {
        return toView(intent);
      }
      throw apiError('CONFLICT', 'This payment can no longer be signed.');
    },

    async markSubmitted(auth, id, input, context): Promise<VerifyResult> {
      assertEnabled();
      const at = now();
      let intent = requireOwnedIntent(auth, await repository.findIntentById(id));
      if (!TX_HASH_PATTERN.test(input.txHash)) {
        throw apiError('VALIDATION_ERROR', 'Invalid transaction hash.');
      }
      if (intent.txHash === null || intent.txHash !== input.txHash) {
        throw apiError('XDR_MISMATCH', 'Transaction hash does not match the signed payment.');
      }
      if (intent.status === 'SIGNED') {
        const submitted = await repository.transition({
          intentId: intent.id,
          expected: ['SIGNED'],
          patch: { status: 'SUBMITTED', submittedAt: at },
          now: at,
          event: {
            fromStatus: 'SIGNED',
            toStatus: 'SUBMITTED',
            actor: 'NETWORK',
            metadata: { outcomeHint: input.outcomeHint, errorCode: input.errorCode ?? null },
          },
        });
        if (submitted) intent = submitted;
        const pending = await repository.transition({
          intentId: intent.id,
          expected: ['SUBMITTED'],
          patch: { status: 'PENDING_VERIFICATION' },
          now: at,
          event: {
            fromStatus: 'SUBMITTED',
            toStatus: 'PENDING_VERIFICATION',
            actor: 'NETWORK',
            metadata: { outcomeHint: input.outcomeHint },
          },
        });
        if (pending) intent = pending;
        await recordEvent(
          auth,
          'PAYMENT_SUBMITTED',
          'INFO',
          'Payment submission observed; verification pending.',
          { intentId: intent.id, outcomeHint: input.outcomeHint },
          context,
          at,
        );
      } else if (
        ![
          'SUBMITTED',
          'PENDING_VERIFICATION',
          'VERIFICATION_REQUIRED',
          'SUCCESSFUL',
          'FAILED',
          'EXPIRED',
        ].includes(intent.status)
      ) {
        throw apiError('CONFLICT', 'This payment has not been signed.');
      }
      return verifyOwnedIntent(auth, intent, context);
    },

    async verify(auth, id, context): Promise<VerifyResult> {
      const intent = requireOwnedIntent(auth, await repository.findIntentById(id));
      return verifyOwnedIntent(auth, intent, context);
    },
  };
}
