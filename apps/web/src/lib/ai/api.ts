import { apiRequest } from '../api/client';
import type { ApiResult } from '../api/client';

export const AI_MAX_MESSAGE_LENGTH = 2000;
export const AI_MAX_EPHEMERAL_HISTORY = 20;
export const AI_CONVERSATION_PAGE_SIZE = 20;
export const AI_CONVERSATION_PAGE_MAX = 50;
export const AI_MESSAGE_PAGE_SIZE = 100;
export const AI_MESSAGE_PAGE_MAX = 100;

export type MissingField = 'RECIPIENT' | 'AMOUNT' | 'ASSET' | 'CONTACT_DISAMBIGUATION';

export interface AiWarning {
  readonly code: string;
  readonly severity: 'INFO' | 'WARNING' | 'DANGER';
  readonly message: string;
}

export interface PaymentCard {
  readonly recipientType: 'ADDRESS' | null;
  readonly recipientAddress: string | null;
  readonly contactId: null;
  readonly recipientName: null;
  readonly assetCode: 'XLM' | 'USDC' | null;
  readonly assetIssuer: string | null;
  readonly amount: string | null;
  readonly memo: string | null;
  readonly missingFields: readonly MissingField[];
  readonly warnings: readonly AiWarning[];
}

export type AiResult =
  | { readonly type: 'TEXT'; readonly text: string }
  | { readonly type: 'PAYMENT_DRAFT'; readonly status: 'DRAFT'; readonly draft: PaymentCard }
  | {
      readonly type: 'CLARIFICATION';
      readonly status: 'AWAITING_CLARIFICATION';
      readonly clarificationQuestion: string;
      readonly draft: PaymentCard | null;
      readonly missingFields: readonly MissingField[];
    }
  | {
      readonly type: 'REFUSAL';
      readonly status: 'REFUSED';
      readonly reasonCode: 'OUT_OF_SCOPE' | 'POLICY_CONFLICT' | 'SECRET_INPUT' | 'SECURITY';
      readonly safetyNotice: string | null;
    };

export interface AiAssistantMessage {
  readonly id: string | null;
  readonly role: 'ASSISTANT';
  readonly content: string;
  readonly createdAt: string;
}

export interface AiMessageResponse {
  readonly conversationId: string | null;
  readonly message: AiAssistantMessage;
  readonly result: AiResult;
}

export interface AiConversationMetadata {
  readonly id: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AiConversationMessage {
  readonly id: string;
  readonly role: 'USER' | 'ASSISTANT';
  readonly content: string;
  readonly structured: AiResult | null;
  readonly createdAt: string;
}

export interface AiConversationListResponse {
  readonly items: readonly AiConversationMetadata[];
  readonly total: number;
  readonly page: number;
  readonly limit: number;
  readonly totalPages: number;
  readonly hasMore: boolean;
}

export interface AiConversationDetailResponse {
  readonly conversation: AiConversationMetadata;
  readonly messages: readonly AiConversationMessage[];
  readonly total: number;
  readonly page: number;
  readonly limit: number;
  readonly totalPages: number;
  readonly hasMore: boolean;
}

export interface AiEphemeralHistoryMessage {
  readonly role: 'USER' | 'ASSISTANT';
  readonly content: string;
}

export interface SendAiMessageInput {
  readonly message: string;
  readonly conversationId?: string | null | undefined;
  readonly ephemeralHistory?: readonly AiEphemeralHistoryMessage[] | undefined;
}

export interface AiPaginationQuery {
  readonly page?: number | undefined;
  readonly limit?: number | undefined;
}

export type AiActionResult<T> = ApiResult<T>;
export type AiDeleteResult =
  | { readonly ok: true; readonly status: number }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code: string;
      readonly message: string;
    };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const AMOUNT_PATTERN = /^\d+(?:\.\d{1,7})?$/u;
const DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u;
const MISSING_FIELDS: readonly string[] = [
  'RECIPIENT',
  'AMOUNT',
  'ASSET',
  'CONTACT_DISAMBIGUATION',
];
const REASON_CODES: readonly string[] = [
  'OUT_OF_SCOPE',
  'POLICY_CONFLICT',
  'SECRET_INPUT',
  'SECURITY',
];
const WARNING_SEVERITIES: readonly string[] = ['INFO', 'WARNING', 'DANGER'];

const INVALID_AI_RESPONSE_MESSAGE = 'The AI service returned an unexpected response.';
const INVALID_CONVERSATION_RESPONSE_MESSAGE =
  'The conversation service returned an unexpected response.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasExactKeys(record: Record<string, unknown>, keys: readonly string[]): boolean {
  const recordKeys = Object.keys(record);
  return recordKeys.length === keys.length && keys.every((key) => recordKeys.includes(key));
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

function isIsoDateTime(value: unknown): value is string {
  return (
    typeof value === 'string' && DATETIME_PATTERN.test(value) && !Number.isNaN(Date.parse(value))
  );
}

function isBoundedString(value: unknown, min: number, max: number): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max;
}

function isMissingField(value: unknown): value is MissingField {
  return typeof value === 'string' && MISSING_FIELDS.includes(value);
}

function isMissingFieldArray(value: unknown): value is readonly MissingField[] {
  return Array.isArray(value) && value.every(isMissingField);
}

function isAiWarning(value: unknown): value is AiWarning {
  if (!isRecord(value) || !hasExactKeys(value, ['code', 'severity', 'message'])) {
    return false;
  }
  return (
    isBoundedString(value.code, 1, 64) &&
    typeof value.severity === 'string' &&
    WARNING_SEVERITIES.includes(value.severity) &&
    isBoundedString(value.message, 1, 200)
  );
}

export function isPaymentCard(value: unknown): value is PaymentCard {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      'recipientType',
      'recipientAddress',
      'contactId',
      'recipientName',
      'assetCode',
      'assetIssuer',
      'amount',
      'memo',
      'missingFields',
      'warnings',
    ])
  ) {
    return false;
  }
  return (
    (value.recipientType === 'ADDRESS' || value.recipientType === null) &&
    isNullableString(value.recipientAddress) &&
    value.contactId === null &&
    value.recipientName === null &&
    (value.assetCode === 'XLM' || value.assetCode === 'USDC' || value.assetCode === null) &&
    isNullableString(value.assetIssuer) &&
    (value.amount === null ||
      (typeof value.amount === 'string' && AMOUNT_PATTERN.test(value.amount))) &&
    (value.memo === null || (typeof value.memo === 'string' && value.memo.length <= 28)) &&
    isMissingFieldArray(value.missingFields) &&
    Array.isArray(value.warnings) &&
    value.warnings.every(isAiWarning)
  );
}

export function isAiResult(value: unknown): value is AiResult {
  if (!isRecord(value) || typeof value.type !== 'string') return false;
  if (value.type === 'TEXT') {
    return hasExactKeys(value, ['type', 'text']) && isBoundedString(value.text, 1, 4000);
  }
  if (value.type === 'PAYMENT_DRAFT') {
    return (
      hasExactKeys(value, ['type', 'status', 'draft']) &&
      value.status === 'DRAFT' &&
      isPaymentCard(value.draft)
    );
  }
  if (value.type === 'CLARIFICATION') {
    return (
      hasExactKeys(value, ['type', 'status', 'clarificationQuestion', 'draft', 'missingFields']) &&
      value.status === 'AWAITING_CLARIFICATION' &&
      isBoundedString(value.clarificationQuestion, 1, 500) &&
      (value.draft === null || isPaymentCard(value.draft)) &&
      isMissingFieldArray(value.missingFields) &&
      value.missingFields.length >= 1
    );
  }
  if (value.type === 'REFUSAL') {
    return (
      hasExactKeys(value, ['type', 'status', 'reasonCode', 'safetyNotice']) &&
      value.status === 'REFUSED' &&
      typeof value.reasonCode === 'string' &&
      REASON_CODES.includes(value.reasonCode) &&
      (value.safetyNotice === null ||
        (typeof value.safetyNotice === 'string' && value.safetyNotice.length <= 300))
    );
  }
  return false;
}

function isAssistantMessage(value: unknown): value is AiAssistantMessage {
  if (!isRecord(value) || !hasExactKeys(value, ['id', 'role', 'content', 'createdAt'])) {
    return false;
  }
  return (
    (value.id === null || isUuid(value.id)) &&
    value.role === 'ASSISTANT' &&
    isBoundedString(value.content, 1, 4000) &&
    isIsoDateTime(value.createdAt)
  );
}

export function isAiMessageResponse(value: unknown): value is AiMessageResponse {
  if (!isRecord(value) || !hasExactKeys(value, ['conversationId', 'message', 'result'])) {
    return false;
  }
  return (
    (value.conversationId === null || isUuid(value.conversationId)) &&
    isAssistantMessage(value.message) &&
    isAiResult(value.result)
  );
}

export function isAiConversationMetadata(value: unknown): value is AiConversationMetadata {
  if (!isRecord(value) || !hasExactKeys(value, ['id', 'title', 'createdAt', 'updatedAt'])) {
    return false;
  }
  return (
    isUuid(value.id) &&
    typeof value.title === 'string' &&
    isIsoDateTime(value.createdAt) &&
    isIsoDateTime(value.updatedAt)
  );
}

export function isAiConversationMessage(value: unknown): value is AiConversationMessage {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['id', 'role', 'content', 'structured', 'createdAt'])
  ) {
    return false;
  }
  return (
    isUuid(value.id) &&
    (value.role === 'USER' || value.role === 'ASSISTANT') &&
    isBoundedString(value.content, 1, 4000) &&
    (value.structured === null || isAiResult(value.structured)) &&
    isIsoDateTime(value.createdAt)
  );
}

function hasValidPagination(value: Record<string, unknown>): boolean {
  return (
    isNonNegativeInteger(value.total) &&
    isPositiveInteger(value.page) &&
    isPositiveInteger(value.limit) &&
    isPositiveInteger(value.totalPages) &&
    typeof value.hasMore === 'boolean'
  );
}

export function isAiConversationListResponse(value: unknown): value is AiConversationListResponse {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['items', 'total', 'page', 'limit', 'totalPages', 'hasMore'])
  ) {
    return false;
  }
  return (
    Array.isArray(value.items) &&
    value.items.every(isAiConversationMetadata) &&
    hasValidPagination(value)
  );
}

export function isAiConversationDetailResponse(
  value: unknown,
): value is AiConversationDetailResponse {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      'conversation',
      'messages',
      'total',
      'page',
      'limit',
      'totalPages',
      'hasMore',
    ])
  ) {
    return false;
  }
  return (
    isAiConversationMetadata(value.conversation) &&
    Array.isArray(value.messages) &&
    value.messages.every(isAiConversationMessage) &&
    hasValidPagination(value)
  );
}

function isDeletedCountResponse(value: unknown): value is { readonly deleted: number } {
  return isRecord(value) && hasExactKeys(value, ['deleted']) && isNonNegativeInteger(value.deleted);
}

function invalidResponse<T>(status: number, message: string): ApiResult<T> {
  return { ok: false, status, code: 'INVALID_RESPONSE', message };
}

function withQuery(path: string, query: AiPaginationQuery): string {
  const params = new URLSearchParams();
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const search = params.toString();
  return search === '' ? path : `${path}?${search}`;
}

export async function sendAiMessage(
  accessToken: string,
  input: SendAiMessageInput,
): Promise<ApiResult<AiMessageResponse>> {
  const body: Record<string, unknown> = { message: input.message };
  if (input.conversationId !== undefined) {
    body.conversationId = input.conversationId;
  }
  if (input.ephemeralHistory !== undefined && input.ephemeralHistory.length > 0) {
    body.ephemeralHistory = input.ephemeralHistory.map((entry) => ({
      role: entry.role,
      content: entry.content,
    }));
  }

  const result = await apiRequest<unknown>('/api/v1/ai/messages', {
    method: 'POST',
    accessToken,
    credentials: 'omit',
    body,
  });
  if (!result.ok) return result;
  if (!isAiMessageResponse(result.data)) {
    return invalidResponse(result.status, INVALID_AI_RESPONSE_MESSAGE);
  }
  return { ok: true, status: result.status, data: result.data };
}

export async function listAiConversations(
  accessToken: string,
  query: AiPaginationQuery = {},
): Promise<ApiResult<AiConversationListResponse>> {
  const result = await apiRequest<unknown>(withQuery('/api/v1/ai/conversations', query), {
    accessToken,
    credentials: 'omit',
  });
  if (!result.ok) return result;
  if (!isAiConversationListResponse(result.data)) {
    return invalidResponse(result.status, INVALID_CONVERSATION_RESPONSE_MESSAGE);
  }
  return { ok: true, status: result.status, data: result.data };
}

export async function getAiConversation(
  accessToken: string,
  conversationId: string,
  query: AiPaginationQuery = {},
): Promise<ApiResult<AiConversationDetailResponse>> {
  const result = await apiRequest<unknown>(
    withQuery(`/api/v1/ai/conversations/${encodeURIComponent(conversationId)}`, query),
    {
      accessToken,
      credentials: 'omit',
    },
  );
  if (!result.ok) return result;
  if (!isAiConversationDetailResponse(result.data)) {
    return invalidResponse(result.status, INVALID_CONVERSATION_RESPONSE_MESSAGE);
  }
  return { ok: true, status: result.status, data: result.data };
}

export async function deleteAiConversation(
  accessToken: string,
  conversationId: string,
): Promise<AiDeleteResult> {
  const result = await apiRequest<unknown>(
    `/api/v1/ai/conversations/${encodeURIComponent(conversationId)}`,
    {
      method: 'DELETE',
      accessToken,
      credentials: 'omit',
    },
  );
  if (!result.ok) return result;
  return { ok: true, status: result.status };
}

export async function clearAiConversations(
  accessToken: string,
): Promise<ApiResult<{ readonly deleted: number }>> {
  const result = await apiRequest<unknown>('/api/v1/ai/conversations', {
    method: 'DELETE',
    accessToken,
    credentials: 'omit',
  });
  if (!result.ok) return result;
  if (!isDeletedCountResponse(result.data)) {
    return invalidResponse(result.status, INVALID_CONVERSATION_RESPONSE_MESSAGE);
  }
  return { ok: true, status: result.status, data: result.data };
}
