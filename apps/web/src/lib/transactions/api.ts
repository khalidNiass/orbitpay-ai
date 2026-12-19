import { apiRequest } from '../api/client';

export type TransactionDirection = 'SENT' | 'RECEIVED';
export type TransactionStatus = 'SUCCESSFUL' | 'FAILED' | 'PENDING' | 'UNVERIFIED';
export type TransactionConfirmation = 'LEDGER' | 'PENDING' | 'UNVERIFIED';
export type TransactionSource = 'ORBITPAY_AI' | 'EXTERNAL';

export interface TransactionEntry {
  readonly id: string;
  readonly network: 'testnet';
  readonly txHash: string;
  readonly ledger: number | null;
  readonly operationIndex: number;
  readonly direction: TransactionDirection;
  readonly source: TransactionSource;
  readonly isOrbitPayAi: boolean;
  readonly orbitPayVerified: boolean;
  readonly status: TransactionStatus;
  readonly confirmation: TransactionConfirmation;
  readonly sender: string;
  readonly recipient: string;
  readonly counterparty: string;
  readonly assetCode: string;
  readonly assetIssuer: string | null;
  readonly amount: string;
  readonly feeStroops: number | null;
  readonly feeXlm: string | null;
  readonly memo: string | null;
  readonly createdAt: string;
  readonly explorerUrl: string | null;
}

export interface TransactionSummary {
  readonly total: number;
  readonly sent: number;
  readonly received: number;
  readonly successful: number;
  readonly failed: number;
  readonly pending: number;
  readonly unverified: number;
  readonly confirmed: number;
  readonly orbitPay: number;
  readonly external: number;
}

export interface SupportedAsset {
  readonly code: 'XLM' | 'USDC';
  readonly issuer: string | null;
  readonly assetKey: string;
}

export interface TransactionListMeta {
  readonly horizonFetchedAt: string;
  readonly windowLimit: number;
  readonly windowFilled: boolean;
}

export interface TransactionListResponse {
  readonly items: readonly TransactionEntry[];
  readonly total: number;
  readonly page: number;
  readonly limit: number;
  readonly totalPages: number;
  readonly hasMore: boolean;
  readonly summary: TransactionSummary;
  readonly supportedAssets: readonly SupportedAsset[];
  readonly excludedUnsupportedCount: number;
  readonly meta: TransactionListMeta;
}

export interface TransactionListQuery {
  readonly direction?: TransactionDirection | undefined;
  readonly asset?: string | undefined;
  readonly status?: TransactionStatus | undefined;
  readonly source?: TransactionSource | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly q?: string | undefined;
  readonly page?: number | undefined;
  readonly limit?: number | undefined;
}

export type TransactionsApiResult<T> =
  | { readonly ok: true; readonly status: number; readonly data: T }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code: string;
      readonly message: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value));
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return isInteger(value) && value >= 0;
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

export function isTransactionEntry(value: unknown): value is TransactionEntry {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    value.network === 'testnet' &&
    typeof value.txHash === 'string' &&
    isNullableNumber(value.ledger) &&
    isNonNegativeInteger(value.operationIndex) &&
    (value.direction === 'SENT' || value.direction === 'RECEIVED') &&
    (value.source === 'ORBITPAY_AI' || value.source === 'EXTERNAL') &&
    isBoolean(value.isOrbitPayAi) &&
    isBoolean(value.orbitPayVerified) &&
    (value.status === 'SUCCESSFUL' ||
      value.status === 'FAILED' ||
      value.status === 'PENDING' ||
      value.status === 'UNVERIFIED') &&
    (value.confirmation === 'LEDGER' ||
      value.confirmation === 'PENDING' ||
      value.confirmation === 'UNVERIFIED') &&
    typeof value.sender === 'string' &&
    typeof value.recipient === 'string' &&
    typeof value.counterparty === 'string' &&
    typeof value.assetCode === 'string' &&
    isNullableString(value.assetIssuer) &&
    typeof value.amount === 'string' &&
    isNullableNumber(value.feeStroops) &&
    isNullableString(value.feeXlm) &&
    isNullableString(value.memo) &&
    typeof value.createdAt === 'string' &&
    isNullableString(value.explorerUrl)
  );
}

function isSummary(value: unknown): value is TransactionSummary {
  if (!isRecord(value)) return false;
  return [
    'total',
    'sent',
    'received',
    'successful',
    'failed',
    'pending',
    'unverified',
    'confirmed',
    'orbitPay',
    'external',
  ].every((key) => isNonNegativeInteger(value[key]));
}

function isSupportedAsset(value: unknown): value is SupportedAsset {
  if (!isRecord(value)) return false;
  return (
    (value.code === 'XLM' || value.code === 'USDC') &&
    isNullableString(value.issuer) &&
    typeof value.assetKey === 'string'
  );
}

function isListResponse(value: unknown): value is TransactionListResponse {
  if (!isRecord(value)) return false;
  if (!isRecord(value.meta)) return false;
  return (
    Array.isArray(value.items) &&
    value.items.every(isTransactionEntry) &&
    isNonNegativeInteger(value.total) &&
    isInteger(value.page) &&
    value.page >= 1 &&
    isInteger(value.limit) &&
    value.limit >= 1 &&
    isInteger(value.totalPages) &&
    value.totalPages >= 1 &&
    isBoolean(value.hasMore) &&
    isSummary(value.summary) &&
    Array.isArray(value.supportedAssets) &&
    value.supportedAssets.every(isSupportedAsset) &&
    isNonNegativeInteger(value.excludedUnsupportedCount) &&
    typeof value.meta.horizonFetchedAt === 'string' &&
    isInteger(value.meta.windowLimit) &&
    isBoolean(value.meta.windowFilled)
  );
}

function isDetailResponse(value: unknown): value is { readonly transaction: TransactionEntry } {
  return isRecord(value) && isTransactionEntry(value.transaction);
}

function invalidResponse<T>(status: number): TransactionsApiResult<T> {
  return {
    ok: false,
    status,
    code: 'INVALID_RESPONSE',
    message: 'The transaction service returned an unexpected response.',
  };
}

function asApiResult<T>(
  result:
    | { ok: true; status: number; data: unknown }
    | { ok: false; status: number; code: string; message: string },
  validate: (data: unknown) => data is T,
): TransactionsApiResult<T> {
  if (!result.ok) return result;
  if (!validate(result.data)) return invalidResponse<T>(result.status);
  return { ok: true, status: result.status, data: result.data };
}

function buildQueryString(query: TransactionListQuery): string {
  const params = new URLSearchParams();
  if (query.direction !== undefined) params.set('direction', query.direction);
  if (query.asset !== undefined) params.set('asset', query.asset);
  if (query.status !== undefined) params.set('status', query.status);
  if (query.source !== undefined) params.set('source', query.source);
  if (query.from !== undefined && query.from !== '') params.set('from', query.from);
  if (query.to !== undefined && query.to !== '') params.set('to', query.to);
  if (query.q !== undefined && query.q.trim() !== '') params.set('q', query.q.trim());
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}

export async function fetchTransactions(
  accessToken: string,
  query: TransactionListQuery = {},
): Promise<TransactionsApiResult<TransactionListResponse>> {
  const result = await apiRequest<unknown>(`/api/v1/transactions${buildQueryString(query)}`, {
    accessToken,
    credentials: 'omit',
  });
  return asApiResult(result, isListResponse);
}

export async function fetchTransactionDetail(
  accessToken: string,
  id: string,
): Promise<TransactionsApiResult<TransactionEntry>> {
  const result = await apiRequest<unknown>(`/api/v1/transactions/${encodeURIComponent(id)}`, {
    accessToken,
    credentials: 'omit',
  });
  const checked = asApiResult(result, isDetailResponse);
  if (!checked.ok) return checked;
  return { ok: true, status: checked.status, data: checked.data.transaction };
}
