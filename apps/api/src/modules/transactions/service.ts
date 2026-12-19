import type { AppConfig } from '../../config/env.ts';
import { apiError } from '../../lib/errors.ts';
import type { AuthenticatedSession } from '../auth/service.ts';
import { isValidStellarPublicKey } from '../auth/signature.ts';
import { findAllowedAsset, resolvePaymentAssetAllowlist } from '../stellar/config.ts';
import type { PaymentAssetAllowlist } from '../stellar/config.ts';
import type { HorizonAccountTransaction, HorizonClient } from '../stellar/horizon.ts';
import { formatStroops, parseStroops } from '../payments/money.ts';
import { decodeHistoryTransaction } from './envelope.ts';
import type { DecodedHistoryOperation, DecodedHistoryTransaction } from './envelope.ts';
import type {
  StoredPaymentIntent,
  StoredTransactionRecord,
  TransactionConfirmation,
  TransactionEntryView,
  TransactionFilters,
  TransactionListResponse,
  TransactionRepository,
  TransactionStatus,
  TransactionSummary,
} from './types.ts';

const EXPLORER_TX_BASE = 'https://stellar.expert/explorer/testnet/tx/';
const TX_HASH_PATTERN = /^[0-9a-f]{64}$/u;
const TRANSACTION_ID_PATTERN = /^([0-9a-f]{64}):(\d{1,3})$/u;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;
export const HISTORY_WINDOW_LIMIT = 200;
export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 50;

const INTENT_PENDING_STATUSES = new Set(['SIGNED', 'SUBMITTED', 'PENDING_VERIFICATION']);
const INTENT_VISIBLE_STATUSES = new Set([
  'SIGNED',
  'SUBMITTED',
  'PENDING_VERIFICATION',
  'VERIFICATION_REQUIRED',
  'FAILED',
  'SUCCESSFUL',
]);

type Built<T> = { readonly kind: 'entry'; readonly entry: T } | { readonly kind: 'unsupported' };

export interface TransactionsService {
  listTransactions(
    auth: AuthenticatedSession,
    filters: TransactionFilters,
  ): Promise<TransactionListResponse>;
  getTransaction(auth: AuthenticatedSession, id: string): Promise<TransactionEntryView>;
}

export interface TransactionsServiceOptions {
  readonly config: Pick<AppConfig, 'stellarNetwork' | 'paymentAssetAllowlist' | 'usdcIssuer'>;
  readonly repository: TransactionRepository;
  readonly horizon: HorizonClient;
  readonly now?: () => Date;
}

function explorerUrl(txHash: string): string | null {
  return TX_HASH_PATTERN.test(txHash) ? `${EXPLORER_TX_BASE}${txHash}` : null;
}

function isSupportedAsset(
  allowlist: PaymentAssetAllowlist,
  assetCode: string,
  assetIssuer: string | null,
): boolean {
  const asset = findAllowedAsset(allowlist, assetCode);
  if (asset === null) return false;
  if (asset.code === 'XLM') return assetIssuer === null;
  return asset.issuer === assetIssuer;
}

function parseDateBoundary(value: string, endOfDay: boolean): number | null {
  if (!ISO_DATE_PATTERN.test(value)) return null;
  const day = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== value) return null;
  const time = Date.parse(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`);
  return Number.isNaN(time) ? null : time;
}

function validDate(value: Date): boolean {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

function normalizedAmount(value: string): string | null {
  const stroops = parseStroops(value);
  if (stroops === null || stroops <= 0n) return null;
  return formatStroops(stroops);
}

function feeFromStroops(feeStroops: number | null): { stroops: number | null; xlm: string | null } {
  if (feeStroops === null || !Number.isInteger(feeStroops) || feeStroops < 0) {
    return { stroops: null, xlm: null };
  }
  return { stroops: feeStroops, xlm: formatStroops(BigInt(feeStroops)) };
}

function feeFromAmount(feeAmount: string | null): { stroops: number | null; xlm: string | null } {
  if (feeAmount === null) return { stroops: null, xlm: null };
  const stroops = parseStroops(feeAmount);
  if (stroops === null) return { stroops: null, xlm: null };
  return { stroops: Number(stroops), xlm: formatStroops(stroops) };
}

function horizonOpEntry(
  record: HorizonAccountTransaction,
  decoded: DecodedHistoryTransaction,
  op: DecodedHistoryOperation,
  walletAddress: string,
  allowlist: PaymentAssetAllowlist,
  latestLedger: number,
):
  | { readonly kind: 'entry'; readonly entry: TransactionEntryView }
  | { readonly kind: 'unsupported' }
  | null {
  if (op.type !== 'payment' || op.source === null || op.destination === null) return null;
  const from = op.source;
  const to = op.destination;
  if (from !== walletAddress && to !== walletAddress) return null;
  if (op.assetCode === null || op.amount === null) return null;
  if (!isSupportedAsset(allowlist, op.assetCode, op.assetIssuer)) {
    return { kind: 'unsupported' };
  }
  const amount = normalizedAmount(op.amount);
  if (amount === null) return null;
  const created = new Date(record.createdAt);
  if (!validDate(created)) return null;
  const direction = from === walletAddress ? 'SENT' : 'RECEIVED';
  const counterparty = direction === 'SENT' ? to : from;
  const ledgerValidated =
    Number.isInteger(record.ledger) && record.ledger > 0 && record.ledger <= latestLedger;
  let status: TransactionStatus;
  if (!ledgerValidated) status = 'PENDING';
  else status = record.successful ? 'SUCCESSFUL' : 'FAILED';
  const confirmation: TransactionConfirmation = ledgerValidated ? 'LEDGER' : 'PENDING';
  const fee = feeFromStroops(record.feeChargedStroops);
  return {
    kind: 'entry',
    entry: {
      id: `${record.hash}:${op.index}`,
      network: 'testnet',
      txHash: record.hash,
      ledger: record.ledger > 0 ? record.ledger : null,
      operationIndex: op.index,
      direction,
      source: 'EXTERNAL',
      isOrbitPayAi: false,
      orbitPayVerified: false,
      status,
      confirmation,
      sender: from,
      recipient: to,
      counterparty,
      assetCode: op.assetCode,
      assetIssuer: op.assetIssuer,
      amount,
      feeStroops: fee.stroops,
      feeXlm: fee.xlm,
      memo: decoded.memoType === 'text' ? decoded.memo : null,
      createdAt: created.toISOString(),
      explorerUrl: explorerUrl(record.hash),
    },
  };
}

function recordEntry(
  record: StoredTransactionRecord,
  allowlist: PaymentAssetAllowlist,
): Built<TransactionEntryView> | null {
  if (!TX_HASH_PATTERN.test(record.txHash)) return null;
  if (record.direction !== 'SENT' && record.direction !== 'RECEIVED') return null;
  const issuer = record.assetIssuer ?? null;
  if (!isSupportedAsset(allowlist, record.assetCode, issuer)) {
    return { kind: 'unsupported' };
  }
  const amount = normalizedAmount(record.amount);
  if (amount === null) return null;
  const created = validDate(record.occurredAt) ? record.occurredAt : record.createdAt;
  if (!validDate(created)) return null;
  const source = record.source === 'ORBITPAY_AI' ? 'ORBITPAY_AI' : 'EXTERNAL';
  const verifiedSuccess =
    source === 'ORBITPAY_AI' &&
    record.isOrbitPayAi &&
    record.verificationOutcome === 'VERIFIED_SUCCESS' &&
    record.status === 'SUCCESSFUL';
  let status: TransactionStatus;
  if (record.status === 'SUCCESSFUL') status = verifiedSuccess ? 'SUCCESSFUL' : 'UNVERIFIED';
  else if (record.status === 'FAILED') status = 'FAILED';
  else status = 'PENDING';
  const confirmation: TransactionConfirmation =
    status === 'SUCCESSFUL' ? 'LEDGER' : status === 'PENDING' ? 'PENDING' : 'UNVERIFIED';
  const fee = feeFromAmount(record.feeAmount);
  const direction = record.direction;
  const counterparty = record.counterparty ?? '';
  const sender = direction === 'SENT' ? record.walletAddress : counterparty;
  const recipient = direction === 'SENT' ? counterparty : record.walletAddress;
  return {
    kind: 'entry',
    entry: {
      id: `${record.txHash}:${record.operationIndex}`,
      network: 'testnet',
      txHash: record.txHash,
      ledger: record.ledger,
      operationIndex: record.operationIndex,
      direction,
      source,
      isOrbitPayAi: source === 'ORBITPAY_AI',
      orbitPayVerified: verifiedSuccess,
      status,
      confirmation,
      sender,
      recipient,
      counterparty,
      assetCode: record.assetCode,
      assetIssuer: issuer,
      amount,
      feeStroops: fee.stroops,
      feeXlm: fee.xlm,
      memo: record.memo,
      createdAt: created.toISOString(),
      explorerUrl: explorerUrl(record.txHash),
    },
  };
}

function intentEntry(
  intent: StoredPaymentIntent,
  walletAddress: string,
  allowlist: PaymentAssetAllowlist,
): Built<TransactionEntryView> | null {
  if (!TX_HASH_PATTERN.test(intent.txHash)) return null;
  if (!INTENT_VISIBLE_STATUSES.has(intent.status)) return null;
  if (intent.sourceAddress !== walletAddress) return null;
  const issuer = intent.assetIssuer ?? null;
  if (!isSupportedAsset(allowlist, intent.assetCode, issuer)) {
    return { kind: 'unsupported' };
  }
  const amount = normalizedAmount(intent.amount);
  if (amount === null) return null;
  const created = intent.submittedAt ?? intent.createdAt;
  if (!validDate(created)) return null;
  let status: TransactionStatus;
  let confirmation: TransactionConfirmation;
  if (INTENT_PENDING_STATUSES.has(intent.status)) {
    status = 'PENDING';
    confirmation = 'PENDING';
  } else if (intent.status === 'FAILED') {
    status = 'FAILED';
    confirmation = 'UNVERIFIED';
  } else {
    // VERIFICATION_REQUIRED and any unmerged SUCCESSFUL intent are never
    // reported as a confirmed successful transfer.
    status = 'UNVERIFIED';
    confirmation = 'UNVERIFIED';
  }
  const fee = feeFromStroops(intent.feeStroops);
  return {
    kind: 'entry',
    entry: {
      id: `${intent.txHash}:0`,
      network: 'testnet',
      txHash: intent.txHash,
      ledger: null,
      operationIndex: 0,
      direction: 'SENT',
      source: 'ORBITPAY_AI',
      isOrbitPayAi: true,
      orbitPayVerified: false,
      status,
      confirmation,
      sender: intent.sourceAddress,
      recipient: intent.recipientAddress,
      counterparty: intent.recipientAddress,
      assetCode: intent.assetCode,
      assetIssuer: issuer,
      amount,
      feeStroops: fee.stroops,
      feeXlm: fee.xlm,
      memo: null,
      createdAt: created.toISOString(),
      explorerUrl: explorerUrl(intent.txHash),
    },
  };
}

function recordsMatch(entry: TransactionEntryView, record: StoredTransactionRecord): boolean {
  const recordAmount = normalizedAmount(record.amount);
  if (recordAmount === null || recordAmount !== entry.amount) return false;
  if (record.assetCode !== entry.assetCode) return false;
  if ((record.assetIssuer ?? null) !== entry.assetIssuer) return false;
  if (record.direction !== entry.direction) return false;
  if ((record.counterparty ?? '') !== entry.counterparty) return false;
  if (record.ledger !== null && record.ledger !== entry.ledger) return false;
  return true;
}

function intentsMatch(entry: TransactionEntryView, intent: StoredPaymentIntent): boolean {
  if ((intent.assetIssuer ?? null) !== entry.assetIssuer) return false;
  if (intent.assetCode !== entry.assetCode) return false;
  if (intent.recipientAddress !== entry.counterparty) return false;
  const intentAmount = normalizedAmount(intent.amount);
  return intentAmount !== null && intentAmount === entry.amount;
}

function applyStoredRecord(
  entry: TransactionEntryView,
  record: StoredTransactionRecord,
  allowlist: PaymentAssetAllowlist,
): TransactionEntryView {
  const built = recordEntry(record, allowlist);
  if (built === null || built.kind !== 'entry') return entry;
  if (!recordsMatch(entry, record)) return entry;
  const verified =
    built.entry.source === 'ORBITPAY_AI' &&
    built.entry.orbitPayVerified &&
    entry.status === 'SUCCESSFUL' &&
    entry.confirmation === 'LEDGER';
  return {
    ...entry,
    source: built.entry.source,
    isOrbitPayAi: built.entry.source === 'ORBITPAY_AI',
    orbitPayVerified: verified,
  };
}

function applyIntent(
  entry: TransactionEntryView,
  intent: StoredPaymentIntent,
): TransactionEntryView {
  if (entry.operationIndex !== 0) return entry;
  if (!intentsMatch(entry, intent)) return entry;
  return {
    ...entry,
    source: 'ORBITPAY_AI',
    isOrbitPayAi: true,
  };
}

function summarize(items: readonly TransactionEntryView[]): TransactionSummary {
  let sent = 0;
  let received = 0;
  let successful = 0;
  let failed = 0;
  let pending = 0;
  let unverified = 0;
  let confirmed = 0;
  let orbitPay = 0;
  let external = 0;
  for (const item of items) {
    if (item.direction === 'SENT') sent += 1;
    else received += 1;
    if (item.status === 'SUCCESSFUL') successful += 1;
    else if (item.status === 'FAILED') failed += 1;
    else if (item.status === 'PENDING') pending += 1;
    else unverified += 1;
    if (item.confirmation === 'LEDGER') confirmed += 1;
    if (item.source === 'ORBITPAY_AI') orbitPay += 1;
    else external += 1;
  }
  return {
    total: items.length,
    sent,
    received,
    successful,
    failed,
    pending,
    unverified,
    confirmed,
    orbitPay,
    external,
  };
}

function parseTransactionId(id: string): { txHash: string; operationIndex: number } | null {
  const match = TRANSACTION_ID_PATTERN.exec(id);
  if (match === null) return null;
  const txHash = match[1];
  const operationIndex = Number(match[2]);
  if (txHash === undefined || !Number.isInteger(operationIndex) || operationIndex < 0) return null;
  return { txHash, operationIndex };
}

function compareEntries(a: TransactionEntryView, b: TransactionEntryView): number {
  const timeA = Date.parse(a.createdAt);
  const timeB = Date.parse(b.createdAt);
  if (timeA !== timeB) return timeB - timeA;
  if (a.txHash !== b.txHash) return a.txHash < b.txHash ? 1 : -1;
  if (a.operationIndex !== b.operationIndex) return b.operationIndex - a.operationIndex;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

export function createTransactionsService(
  options: TransactionsServiceOptions,
): TransactionsService {
  const { config, repository, horizon } = options;
  const now = options.now ?? (() => new Date());
  const allowlist: PaymentAssetAllowlist = resolvePaymentAssetAllowlist(config);

  function assertTestnet(auth: AuthenticatedSession): void {
    if (config.stellarNetwork !== 'testnet') {
      throw apiError('WRONG_NETWORK', 'Only Stellar Testnet is supported.');
    }
    if (auth.network !== 'testnet' || !isValidStellarPublicKey(auth.walletAddress)) {
      throw apiError('UNAUTHENTICATED', 'Authentication is required.');
    }
  }

  async function horizonCall<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw apiError('NETWORK_UNAVAILABLE', 'Stellar Testnet is temporarily unavailable.');
    }
  }

  async function buildWalletEntries(
    auth: AuthenticatedSession,
    records: readonly StoredTransactionRecord[],
    intents: readonly StoredPaymentIntent[],
    horizonTransactions: readonly HorizonAccountTransaction[],
    latestLedger: number,
    excluded: { count: number },
  ): Promise<TransactionEntryView[]> {
    const map = new Map<string, TransactionEntryView>();

    for (const record of horizonTransactions) {
      if (!TX_HASH_PATTERN.test(record.hash)) continue;
      const decoded = decodeHistoryTransaction(record.envelopeXdr, record.hash);
      if (decoded === null) continue;
      for (const op of decoded.operations) {
        const built = horizonOpEntry(
          record,
          decoded,
          op,
          auth.walletAddress,
          allowlist,
          latestLedger,
        );
        if (built === null) continue;
        if (built.kind === 'unsupported') {
          excluded.count += 1;
          continue;
        }
        map.set(built.entry.id, built.entry);
      }
    }

    for (const record of records) {
      if (record.userId !== auth.userId || record.walletAddress !== auth.walletAddress) continue;
      const built = recordEntry(record, allowlist);
      if (built === null) continue;
      if (built.kind === 'unsupported') {
        excluded.count += 1;
        continue;
      }
      const existing = map.get(built.entry.id);
      if (existing !== undefined) {
        map.set(existing.id, applyStoredRecord(existing, record, allowlist));
      } else {
        map.set(built.entry.id, built.entry);
      }
    }

    for (const intent of intents) {
      if (intent.userId !== auth.userId || intent.sourceAddress !== auth.walletAddress) continue;
      const key = `${intent.txHash}:0`;
      const existing = map.get(key);
      if (existing !== undefined) {
        map.set(key, applyIntent(existing, intent));
        continue;
      }
      const built = intentEntry(intent, auth.walletAddress, allowlist);
      if (built === null) continue;
      if (built.kind === 'unsupported') {
        excluded.count += 1;
        continue;
      }
      map.set(built.entry.id, built.entry);
    }

    return [...map.values()];
  }

  return {
    async listTransactions(auth, filters): Promise<TransactionListResponse> {
      assertTestnet(auth);
      if (filters.network !== undefined && filters.network !== 'testnet') {
        throw apiError('WRONG_NETWORK', 'Only Stellar Testnet is supported.');
      }
      let assetFilter: string | undefined;
      if (filters.asset !== undefined) {
        const code = filters.asset.toUpperCase();
        const asset = findAllowedAsset(allowlist, code);
        if (asset === null) {
          throw apiError('UNSUPPORTED_ASSET', 'This asset is not supported.');
        }
        assetFilter = asset.code;
      }
      let fromTime: number | undefined;
      let toTime: number | undefined;
      if (filters.from !== undefined) {
        const parsed = parseDateBoundary(filters.from, false);
        if (parsed === null) {
          throw apiError('VALIDATION_ERROR', 'The start date is invalid.');
        }
        fromTime = parsed;
      }
      if (filters.to !== undefined) {
        const parsed = parseDateBoundary(filters.to, true);
        if (parsed === null) {
          throw apiError('VALIDATION_ERROR', 'The end date is invalid.');
        }
        toTime = parsed;
      }
      if (fromTime !== undefined && toTime !== undefined && fromTime > toTime) {
        throw apiError('VALIDATION_ERROR', 'The date range is invalid.');
      }
      const query = typeof filters.q === 'string' ? filters.q.trim().toLowerCase() : '';
      const page = Number.isInteger(filters.page) && filters.page >= 1 ? filters.page : 1;
      const limit = Number.isInteger(filters.limit)
        ? Math.min(Math.max(filters.limit, 1), MAX_PAGE_LIMIT)
        : DEFAULT_PAGE_LIMIT;

      const horizonFetchedAt = now();
      const [records, intents, horizonTransactions, latestLedger] = await Promise.all([
        repository.listRecords(auth.userId, auth.walletAddress, 'TESTNET'),
        repository.listPaymentIntents(auth.userId, auth.walletAddress, 'TESTNET'),
        horizonCall(() =>
          horizon.listAccountTransactions(auth.walletAddress, HISTORY_WINDOW_LIMIT),
        ),
        horizonCall(() => horizon.getLatestLedger()),
      ]);
      if (!Number.isInteger(latestLedger) || latestLedger <= 0) {
        throw apiError('NETWORK_UNAVAILABLE', 'Stellar Testnet is temporarily unavailable.');
      }

      const excluded = { count: 0 };
      const entries = await buildWalletEntries(
        auth,
        records,
        intents,
        horizonTransactions,
        latestLedger,
        excluded,
      );

      const filtered = entries.filter((entry) => {
        if (filters.direction !== undefined && entry.direction !== filters.direction) return false;
        if (assetFilter !== undefined && entry.assetCode !== assetFilter) return false;
        if (filters.status !== undefined && entry.status !== filters.status) return false;
        if (filters.source !== undefined && entry.source !== filters.source) return false;
        const createdTime = Date.parse(entry.createdAt);
        if (fromTime !== undefined && createdTime < fromTime) return false;
        if (toTime !== undefined && createdTime > toTime) return false;
        if (query !== '') {
          const haystack = [
            entry.txHash,
            entry.sender,
            entry.recipient,
            entry.counterparty,
            entry.memo ?? '',
          ]
            .join('\n')
            .toLowerCase();
          if (!haystack.includes(query)) return false;
        }
        return true;
      });
      filtered.sort(compareEntries);

      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const start = (page - 1) * limit;
      const items = filtered.slice(start, start + limit);
      const summary = summarize(filtered);

      return {
        items,
        total,
        page,
        limit,
        totalPages,
        hasMore: page < totalPages && items.length > 0,
        summary,
        supportedAssets: allowlist.assets,
        excludedUnsupportedCount: excluded.count,
        meta: {
          horizonFetchedAt: horizonFetchedAt.toISOString(),
          windowLimit: HISTORY_WINDOW_LIMIT,
          windowFilled: horizonTransactions.length >= HISTORY_WINDOW_LIMIT,
        },
      };
    },

    async getTransaction(auth, id): Promise<TransactionEntryView> {
      assertTestnet(auth);
      const parsed = parseTransactionId(id);
      if (parsed === null) {
        throw apiError('VALIDATION_ERROR', 'A valid transaction identifier is required.');
      }
      const [record, intent, horizonRecord] = await Promise.all([
        repository.findRecordByOperation(
          auth.userId,
          auth.walletAddress,
          'TESTNET',
          parsed.txHash,
          parsed.operationIndex,
        ),
        repository.findPaymentIntentByTxHash(
          auth.userId,
          auth.walletAddress,
          'TESTNET',
          parsed.txHash,
        ),
        horizonCall(() => horizon.getTransactionRecord(parsed.txHash)),
      ]);

      if (horizonRecord !== null) {
        if (horizonRecord.hash !== parsed.txHash) {
          throw apiError('VERIFICATION_FAILED', 'Horizon returned a different transaction.');
        }
        const decoded = decodeHistoryTransaction(horizonRecord.envelopeXdr, parsed.txHash);
        if (decoded === null) {
          throw apiError('NOT_FOUND', 'Transaction was not found.');
        }
        const op = decoded.operations[parsed.operationIndex];
        if (op === undefined || op.type !== 'payment') {
          throw apiError('NOT_FOUND', 'Transaction was not found.');
        }
        const latestLedger = await horizonCall(() => horizon.getLatestLedger());
        if (!Number.isInteger(latestLedger) || latestLedger <= 0) {
          throw apiError('NETWORK_UNAVAILABLE', 'Stellar Testnet is temporarily unavailable.');
        }
        const built = horizonOpEntry(
          horizonRecord,
          decoded,
          op,
          auth.walletAddress,
          allowlist,
          latestLedger,
        );
        if (built === null) {
          throw apiError('NOT_FOUND', 'Transaction was not found.');
        }
        if (built.kind === 'unsupported') {
          throw apiError('UNSUPPORTED_ASSET', 'This asset is not supported.');
        }
        let entry = built.entry;
        if (record !== null || intent !== null) {
          if (record !== null) entry = applyStoredRecord(entry, record, allowlist);
          if (intent !== null) entry = applyIntent(entry, intent);
        }
        return entry;
      }

      // Horizon has no record for this hash. Owned stored records and intents
      // are still returned, but an unconfirmed success is demoted to UNVERIFIED.
      if (record !== null) {
        const built = recordEntry(record, allowlist);
        if (built === null) throw apiError('NOT_FOUND', 'Transaction was not found.');
        if (built.kind === 'unsupported') {
          throw apiError('UNSUPPORTED_ASSET', 'This asset is not supported.');
        }
        if (built.entry.status === 'SUCCESSFUL') {
          return {
            ...built.entry,
            status: 'UNVERIFIED',
            confirmation: 'UNVERIFIED',
            orbitPayVerified: false,
          };
        }
        return built.entry;
      }
      if (intent !== null) {
        const built = intentEntry(intent, auth.walletAddress, allowlist);
        if (built === null) throw apiError('NOT_FOUND', 'Transaction was not found.');
        if (built.kind === 'unsupported') {
          throw apiError('UNSUPPORTED_ASSET', 'This asset is not supported.');
        }
        return built.entry;
      }
      throw apiError('NOT_FOUND', 'Transaction was not found.');
    },
  };
}
