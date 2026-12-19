import { AI_MAX_EPHEMERAL_HISTORY, AI_MAX_MESSAGE_LENGTH } from './api';
import type { AiConversationMessage, AiEphemeralHistoryMessage, AiResult } from './api';

export interface AssistantDisplayMessage {
  readonly key: string;
  readonly role: 'USER' | 'ASSISTANT';
  readonly content: string;
  readonly result: AiResult | null;
  readonly createdAt: string;
  readonly secretBlocked: boolean;
}

export function isSessionFailure(status: number, code: string): boolean {
  return (
    status === 401 ||
    code === 'UNAUTHENTICATED' ||
    code === 'SESSION_REVOKED' ||
    code === 'INVALID_TOKEN'
  );
}

export function isSecretRefusal(result: AiResult | null): boolean {
  return result?.type === 'REFUSAL' && result.reasonCode === 'SECRET_INPUT';
}

export function displayMessageFromSaved(record: AiConversationMessage): AssistantDisplayMessage {
  const secretBlocked = isSecretRefusal(record.structured);
  return {
    key: record.id,
    role: record.role,
    content: record.content,
    result: record.structured,
    createdAt: record.createdAt,
    secretBlocked,
  };
}

export function displayMessageFromLocal(
  key: string,
  role: 'USER' | 'ASSISTANT',
  content: string,
  result: AiResult | null,
  createdAt: string,
  secretBlocked = false,
): AssistantDisplayMessage {
  return { key, role, content, result, createdAt, secretBlocked };
}

export function buildEphemeralHistory(
  messages: readonly AssistantDisplayMessage[],
): AiEphemeralHistoryMessage[] {
  const history: AiEphemeralHistoryMessage[] = [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message === undefined) continue;
    if (message.secretBlocked) continue;
    if (message.content.length === 0 || message.content.length > AI_MAX_MESSAGE_LENGTH) continue;
    history.unshift({ role: message.role, content: message.content });
    if (history.length === AI_MAX_EPHEMERAL_HISTORY) break;
  }
  return history;
}

export function prependOlderMessages(
  current: readonly AssistantDisplayMessage[],
  older: readonly AssistantDisplayMessage[],
): AssistantDisplayMessage[] {
  const existingKeys = new Set(current.map((message) => message.key));
  const uniqueOlder = older.filter((message) => !existingKeys.has(message.key));
  return [...uniqueOlder, ...current];
}

export function latestMessagePage(total: number, limit: number): number {
  if (total <= 0 || limit <= 0) return 1;
  return Math.max(1, Math.ceil(total / limit));
}
