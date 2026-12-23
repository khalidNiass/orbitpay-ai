import { apiRequest } from '../api/client';

export interface PaymentAssetOption {
  readonly code: 'XLM' | 'USDC';
  readonly issuer: string | null;
  readonly assetKey: string;
}

export interface PaymentOptions {
  readonly network: 'testnet';
  readonly networkPassphrase: string;
  readonly paymentsEnabled: boolean;
  readonly assets: readonly PaymentAssetOption[];
  readonly usdcProblem: 'not_approved' | 'invalid_issuer' | null;
}

export interface PaymentWarning {
  readonly code: string;
  readonly severity: string;
  readonly message: string;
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

export interface PaymentLimits {
  readonly maxPerTransaction: string;
  readonly dailyLimit: string;
  readonly remainingToday: string;
}

export interface PreparePaymentResponse {
  readonly intent: PaymentIntentView;
  readonly limits: PaymentLimits;
  readonly expiresAt: string;
}

export interface AuthorizePaymentResponse {
  readonly authorizationExpiresAt: string;
  readonly txMaxTime: string;
  readonly networkPassphrase: string;
  readonly baseFeeStroops: number;
  readonly sequence: string;
  readonly intent: PaymentIntentView;
}

export interface VerifyPaymentResponse {
  readonly status: string;
  readonly txHash: string | null;
  readonly ledger: number | null;
  readonly explorerUrl: string | null;
  readonly intent: PaymentIntentView;
}

export type PaymentApiResult<T> =
  | { readonly ok: true; readonly status: number; readonly data: T }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code: string;
      readonly message: string;
    };

export interface BroadcastResult {
  readonly ok: boolean;
  readonly status: number;
  readonly code?: string;
  readonly hash?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isNullableNumber(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value));
}

function isAssetOption(value: unknown): value is PaymentAssetOption {
  if (!isRecord(value)) return false;
  return (
    (value.code === 'XLM' || value.code === 'USDC') &&
    isNullableString(value.issuer) &&
    typeof value.assetKey === 'string'
  );
}

function isPaymentWarning(value: unknown): value is PaymentWarning {
  if (!isRecord(value)) return false;
  return (
    typeof value.code === 'string' &&
    typeof value.severity === 'string' &&
    typeof value.message === 'string'
  );
}

function isPaymentIntent(value: unknown): value is PaymentIntentView {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.status === 'string' &&
    value.network === 'testnet' &&
    typeof value.sourceAddress === 'string' &&
    typeof value.recipientAddress === 'string' &&
    typeof value.assetCode === 'string' &&
    isNullableString(value.assetIssuer) &&
    typeof value.amount === 'string' &&
    isNullableNumber(value.feeStroops) &&
    isNullableString(value.feeXlm) &&
    isNullableString(value.totalDebit) &&
    isNullableString(value.sequence) &&
    typeof value.createdAt === 'string' &&
    isNullableString(value.expiresAt) &&
    isNullableString(value.authorizationExpiresAt) &&
    isNullableString(value.txMaxTime) &&
    isNullableString(value.txHash) &&
    isNullableString(value.failureReason) &&
    Array.isArray(value.warnings) &&
    value.warnings.every(isPaymentWarning) &&
    isNullableString(value.explorerUrl) &&
    isNullableNumber(value.verifiedLedger)
  );
}

function isLimits(value: unknown): value is PaymentLimits {
  if (!isRecord(value)) return false;
  return (
    typeof value.maxPerTransaction === 'string' &&
    typeof value.dailyLimit === 'string' &&
    typeof value.remainingToday === 'string'
  );
}

function invalidResponse<T>(status: number): PaymentApiResult<T> {
  return {
    ok: false,
    status,
    code: 'INVALID_RESPONSE',
    message: 'The payment service returned an incomplete response.',
  };
}

function asApiResult<T>(
  result:
    | { ok: true; status: number; data: unknown }
    | { ok: false; status: number; code: string; message: string },
  validate: (data: unknown) => data is T,
): PaymentApiResult<T> {
  if (!result.ok) return result;
  if (!validate(result.data)) return invalidResponse<T>(result.status);
  return { ok: true, status: result.status, data: result.data };
}

export function isPaymentOptions(value: unknown): value is PaymentOptions {
  if (!isRecord(value)) return false;
  return (
    value.network === 'testnet' &&
    typeof value.networkPassphrase === 'string' &&
    typeof value.paymentsEnabled === 'boolean' &&
    Array.isArray(value.assets) &&
    value.assets.every(isAssetOption) &&
    (value.usdcProblem === null ||
      value.usdcProblem === 'not_approved' ||
      value.usdcProblem === 'invalid_issuer')
  );
}

function isPrepareResponse(value: unknown): value is PreparePaymentResponse {
  return (
    isRecord(value) &&
    isPaymentIntent(value.intent) &&
    isLimits(value.limits) &&
    typeof value.expiresAt === 'string'
  );
}

function isAuthorizeResponse(value: unknown): value is AuthorizePaymentResponse {
  return (
    isRecord(value) &&
    typeof value.authorizationExpiresAt === 'string' &&
    typeof value.txMaxTime === 'string' &&
    typeof value.networkPassphrase === 'string' &&
    typeof value.baseFeeStroops === 'number' &&
    Number.isInteger(value.baseFeeStroops) &&
    typeof value.sequence === 'string' &&
    isPaymentIntent(value.intent)
  );
}

function isVerifyResponse(value: unknown): value is VerifyPaymentResponse {
  return (
    isRecord(value) &&
    typeof value.status === 'string' &&
    isNullableString(value.txHash) &&
    isNullableNumber(value.ledger) &&
    isNullableString(value.explorerUrl) &&
    isPaymentIntent(value.intent)
  );
}

export async function getPaymentOptions(
  accessToken: string,
): Promise<PaymentApiResult<PaymentOptions>> {
  const result = await apiRequest<unknown>('/api/v1/payments/options', {
    accessToken,
    credentials: 'omit',
  });
  return asApiResult(result, isPaymentOptions);
}

export async function preparePayment(
  accessToken: string,
  input: {
    recipient: string;
    assetCode: string;
    amount: string;
    source?: 'MANUAL' | 'AI' | 'PREFILLED';
  },
  idempotencyKey: string,
): Promise<PaymentApiResult<PreparePaymentResponse>> {
  const result = await apiRequest<unknown>('/api/v1/payments/intents', {
    method: 'POST',
    accessToken,
    credentials: 'omit',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: { ...input, source: input.source ?? 'MANUAL' },
  });
  return asApiResult(result, isPrepareResponse);
}

export async function authorizePayment(
  accessToken: string,
  intentId: string,
): Promise<PaymentApiResult<AuthorizePaymentResponse>> {
  const result = await apiRequest<unknown>(
    `/api/v1/payments/intents/${encodeURIComponent(intentId)}/authorize`,
    { method: 'POST', accessToken, credentials: 'omit' },
  );
  return asApiResult(result, isAuthorizeResponse);
}

export async function rejectPayment(
  accessToken: string,
  intentId: string,
): Promise<{ readonly ok: boolean; readonly status: number }> {
  const result = await apiRequest<unknown>(
    `/api/v1/payments/intents/${encodeURIComponent(intentId)}/reject`,
    { method: 'POST', accessToken, credentials: 'omit' },
  );
  return { ok: result.ok, status: result.status };
}

export async function registerSignedPayment(
  accessToken: string,
  intentId: string,
  signedXdr: string,
): Promise<PaymentApiResult<{ intent: PaymentIntentView }>> {
  const result = await apiRequest<unknown>(
    `/api/v1/payments/intents/${encodeURIComponent(intentId)}/signed`,
    { method: 'POST', accessToken, credentials: 'omit', body: { signedXdr } },
  );
  return asApiResult(
    result,
    (data): data is { intent: PaymentIntentView } => isRecord(data) && isPaymentIntent(data.intent),
  );
}

export async function markPaymentSubmitted(
  accessToken: string,
  intentId: string,
  input: { txHash: string; outcomeHint: 'ACCEPTED' | 'SUBMITTED' | 'ERROR'; errorCode?: string },
): Promise<PaymentApiResult<VerifyPaymentResponse>> {
  const result = await apiRequest<unknown>(
    `/api/v1/payments/intents/${encodeURIComponent(intentId)}/submitted`,
    {
      method: 'POST',
      accessToken,
      credentials: 'omit',
      body: {
        txHash: input.txHash,
        outcomeHint: input.outcomeHint,
        ...(input.errorCode ? { errorCode: input.errorCode } : {}),
      },
    },
  );
  return asApiResult(result, isVerifyResponse);
}

export async function verifyPayment(
  accessToken: string,
  intentId: string,
): Promise<PaymentApiResult<VerifyPaymentResponse>> {
  const result = await apiRequest<unknown>(
    `/api/v1/payments/intents/${encodeURIComponent(intentId)}/verify`,
    { method: 'POST', accessToken, credentials: 'omit' },
  );
  return asApiResult(result, isVerifyResponse);
}

export async function broadcastSignedTransaction(
  horizonUrl: string,
  signedXdr: string,
  timeoutMs = 15_000,
): Promise<BroadcastResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${horizonUrl.replace(/\/$/u, '')}/transactions`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ tx: signedXdr }).toString(),
      signal: controller.signal,
    });
    const text = await response.text();
    let payload: unknown = null;
    if (text !== '') {
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        payload = null;
      }
    }
    if (!response.ok) {
      let resultCode = `HTTP_${response.status}`;
      if (isRecord(payload) && isRecord(payload.extras) && isRecord(payload.extras.result_codes)) {
        const transactionCode = payload.extras.result_codes.transaction;
        const operationCodes = payload.extras.result_codes.operations;
        if (typeof transactionCode === 'string' && transactionCode !== '') {
          resultCode = transactionCode;
        } else if (
          Array.isArray(operationCodes) &&
          typeof operationCodes[0] === 'string' &&
          operationCodes[0] !== ''
        ) {
          resultCode = operationCodes[0];
        }
      }
      return { ok: false, status: response.status, code: resultCode.slice(0, 64) };
    }
    if (
      isRecord(payload) &&
      typeof payload.hash === 'string' &&
      /^[a-f0-9]{64}$/u.test(payload.hash)
    ) {
      return { ok: true, status: response.status, hash: payload.hash };
    }
    return { ok: false, status: response.status, code: 'INVALID_RESPONSE' };
  } catch {
    return { ok: false, status: 0, code: 'NETWORK_ERROR' };
  } finally {
    clearTimeout(timeout);
  }
}
