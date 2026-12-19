import type { AiResult } from './schemas.ts';

// Stage 2 creates and returns USER/ASSISTANT messages only. TOOL exists in the
// database enum but is not written or returned in this stage.
export type AiConversationMessageRole = 'USER' | 'ASSISTANT';

export interface AiConversationRecord {
  readonly id: string;
  readonly userId: string;
  readonly title: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface AiMessageRecord {
  readonly id: string;
  readonly conversationId: string;
  readonly role: AiConversationMessageRole;
  readonly content: string;
  readonly structured: AiResult | null;
  readonly toolCalls: null;
  readonly createdAt: Date;
  readonly tokenCount: number | null;
}

export interface CreateAiConversationInput {
  readonly userId: string;
  readonly title: string;
  readonly now: Date;
}

export interface AiConversationListQuery {
  readonly page: number;
  readonly limit: number;
}

export interface AiConversationListResult {
  readonly items: readonly AiConversationRecord[];
  readonly total: number;
  readonly page: number;
  readonly limit: number;
  readonly totalPages: number;
  readonly hasMore: boolean;
}

export const AI_MESSAGE_PAGE_DEFAULT = 1;
export const AI_MESSAGE_LIMIT_DEFAULT = 50;
export const AI_MESSAGE_LIMIT_MAX = 100;

export interface AiMessageListQuery {
  readonly page?: number;
  readonly limit?: number;
}

export interface AiMessageListResult {
  readonly items: readonly AiMessageRecord[];
  readonly total: number;
  readonly page: number;
  readonly limit: number;
  readonly totalPages: number;
  readonly hasMore: boolean;
}

export interface AiUserMessageInput {
  readonly role: 'USER';
  readonly content: string;
  readonly createdAt: Date;
}

export interface AiAssistantMessageInput {
  readonly role: 'ASSISTANT';
  readonly content: string;
  readonly structured: AiResult;
  readonly createdAt: Date;
}

interface PersistMessagePairBase {
  readonly userId: string;
  readonly userMessage: AiUserMessageInput;
  readonly assistantMessage: AiAssistantMessageInput;
  readonly updatedAt: Date;
}

export type PersistAiMessagePairInput =
  | (PersistMessagePairBase & {
      readonly conversationId: null;
      readonly title: string;
    })
  | (PersistMessagePairBase & {
      readonly conversationId: string;
      readonly title?: never;
    });

export interface AiMessagePairRecord {
  readonly conversation: AiConversationRecord;
  readonly userMessage: AiMessageRecord;
  readonly assistantMessage: AiMessageRecord;
}

export interface AiConversationRepository {
  createConversation(input: CreateAiConversationInput): Promise<AiConversationRecord>;
  findConversation(userId: string, conversationId: string): Promise<AiConversationRecord | null>;
  listConversations(
    userId: string,
    query: AiConversationListQuery,
  ): Promise<AiConversationListResult>;
  listMessages(
    userId: string,
    conversationId: string,
    query?: AiMessageListQuery,
  ): Promise<AiMessageListResult>;
  persistMessagePair(input: PersistAiMessagePairInput): Promise<AiMessagePairRecord | null>;
  deleteConversation(userId: string, conversationId: string): Promise<boolean>;
  clearConversations(userId: string): Promise<number>;
}

export interface AiEphemeralHistoryMessage {
  readonly role: 'USER' | 'ASSISTANT';
  readonly content: string;
}
