import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { apiError } from '../../lib/errors.ts';
import { AI_MAX_HISTORY_MESSAGES, AI_MAX_MESSAGE_LENGTH, AiResultSchema } from './schemas.ts';
import type { AiResult } from './schemas.ts';
import {
  AI_MESSAGE_LIMIT_DEFAULT,
  AI_MESSAGE_LIMIT_MAX,
  AI_MESSAGE_PAGE_DEFAULT,
  type AiConversationListQuery,
  type AiConversationListResult,
  type AiConversationRecord,
  type AiConversationRepository,
  type AiEphemeralHistoryMessage,
  type AiMessageListQuery,
  type AiMessageListResult,
  type AiMessagePairRecord,
  type AiMessageRecord,
  type CreateAiConversationInput,
  type PersistAiMessagePairInput,
} from './conversation-types.ts';

const ephemeralHistoryEntrySchema = z
  .object({
    role: z.enum(['USER', 'ASSISTANT']),
    content: z.string().min(1).max(AI_MAX_MESSAGE_LENGTH),
  })
  .strict();

function assertValidPagination(query: AiConversationListQuery): void {
  if (
    !Number.isInteger(query.page) ||
    query.page < 1 ||
    !Number.isInteger(query.limit) ||
    query.limit < 1
  ) {
    throw apiError('VALIDATION_ERROR', 'Invalid pagination values.');
  }
}

function assertStage2MessageRoles(input: PersistAiMessagePairInput): void {
  if (
    (input.userMessage as { readonly role: string }).role !== 'USER' ||
    (input.assistantMessage as { readonly role: string }).role !== 'ASSISTANT'
  ) {
    throw apiError('VALIDATION_ERROR', 'Conversation messages must use USER and ASSISTANT roles.');
  }
}

function assertPairTimes(input: PersistAiMessagePairInput): void {
  const userTime = input.userMessage.createdAt.getTime();
  const assistantTime = input.assistantMessage.createdAt.getTime();
  const updatedTime = input.updatedAt.getTime();
  if (Number.isNaN(userTime) || Number.isNaN(assistantTime) || Number.isNaN(updatedTime)) {
    throw apiError('VALIDATION_ERROR', 'Message times must be valid dates.');
  }
  if (assistantTime < userTime) {
    throw apiError(
      'VALIDATION_ERROR',
      'Assistant message time must not be earlier than the user message time.',
    );
  }
  if (updatedTime < assistantTime) {
    throw apiError(
      'VALIDATION_ERROR',
      'Conversation update time must not be earlier than the assistant message time.',
    );
  }
}

function normalizeMessagePagination(query: AiMessageListQuery | undefined): {
  readonly page: number;
  readonly limit: number;
} {
  const page = query?.page ?? AI_MESSAGE_PAGE_DEFAULT;
  const limit = query?.limit ?? AI_MESSAGE_LIMIT_DEFAULT;
  if (
    !Number.isInteger(page) ||
    page < 1 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > AI_MESSAGE_LIMIT_MAX
  ) {
    throw apiError('VALIDATION_ERROR', 'Invalid pagination values.');
  }
  return { page, limit };
}

function validateStructuredResult(value: unknown): AiResult {
  const parsed = AiResultSchema.safeParse(value);
  if (!parsed.success) {
    throw apiError('VALIDATION_ERROR', 'Assistant structured data is invalid.');
  }
  return parsed.data;
}

function compareMessages(left: AiMessageRecord, right: AiMessageRecord): number {
  const time = left.createdAt.getTime() - right.createdAt.getTime();
  if (time !== 0) return time;
  if (left.id < right.id) return -1;
  if (left.id > right.id) return 1;
  return 0;
}

/**
 * In-memory conversation repository for deterministic API tests. It applies
 * the same ownership, ordering, atomic-pair and cascade rules as the Prisma
 * repository without a database connection.
 */
export function createInMemoryAiConversationRepository(): AiConversationRepository & {
  readonly conversations: () => readonly AiConversationRecord[];
  readonly messages: () => readonly AiMessageRecord[];
} {
  const conversations = new Map<string, AiConversationRecord>();
  const messages: AiMessageRecord[] = [];

  function ownedConversation(userId: string, conversationId: string): AiConversationRecord | null {
    const conversation = conversations.get(conversationId);
    if (conversation === undefined || conversation.userId !== userId) return null;
    return conversation;
  }

  function deleteMessagesFor(conversationId: string): void {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index]?.conversationId === conversationId) messages.splice(index, 1);
    }
  }

  return {
    conversations: () => [...conversations.values()],
    messages: () => [...messages],

    async createConversation(input: CreateAiConversationInput): Promise<AiConversationRecord> {
      const record: AiConversationRecord = {
        id: randomUUID(),
        userId: input.userId,
        title: input.title,
        createdAt: input.now,
        updatedAt: input.now,
      };
      conversations.set(record.id, record);
      return record;
    },

    async findConversation(
      userId: string,
      conversationId: string,
    ): Promise<AiConversationRecord | null> {
      return ownedConversation(userId, conversationId);
    },

    async listConversations(
      userId: string,
      query: AiConversationListQuery,
    ): Promise<AiConversationListResult> {
      assertValidPagination(query);
      const owned = [...conversations.values()]
        .filter((conversation) => conversation.userId === userId)
        .sort((left, right) => {
          const time = right.updatedAt.getTime() - left.updatedAt.getTime();
          if (time !== 0) return time;
          if (left.id < right.id) return 1;
          if (left.id > right.id) return -1;
          return 0;
        });
      const total = owned.length;
      const totalPages = Math.max(1, Math.ceil(total / query.limit));
      const start = (query.page - 1) * query.limit;
      const items = owned.slice(start, start + query.limit);
      return {
        items,
        total,
        page: query.page,
        limit: query.limit,
        totalPages,
        hasMore: query.page < totalPages && items.length > 0,
      };
    },

    async listMessages(
      userId: string,
      conversationId: string,
      query?: AiMessageListQuery,
    ): Promise<AiMessageListResult> {
      const { page, limit } = normalizeMessagePagination(query);
      if (ownedConversation(userId, conversationId) === null) {
        return {
          items: [],
          total: 0,
          page,
          limit,
          totalPages: 1,
          hasMore: false,
        };
      }
      const owned = messages
        .filter(
          (message) =>
            message.conversationId === conversationId &&
            (message.role === 'USER' || message.role === 'ASSISTANT'),
        )
        .sort(compareMessages);
      const total = owned.length;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const start = (page - 1) * limit;
      const items = owned.slice(start, start + limit);
      return {
        items,
        total,
        page,
        limit,
        totalPages,
        hasMore: page < totalPages && items.length > 0,
      };
    },

    async persistMessagePair(
      input: PersistAiMessagePairInput,
    ): Promise<AiMessagePairRecord | null> {
      assertStage2MessageRoles(input);
      assertPairTimes(input);
      const assistantStructured = validateStructuredResult(input.assistantMessage.structured);
      let conversation: AiConversationRecord;
      if (input.conversationId === null) {
        conversation = {
          id: randomUUID(),
          userId: input.userId,
          title: input.title,
          createdAt: input.userMessage.createdAt,
          updatedAt: input.updatedAt,
        };
        conversations.set(conversation.id, conversation);
      } else {
        const existing = ownedConversation(input.userId, input.conversationId);
        if (existing === null) return null;
        conversation = { ...existing, updatedAt: input.updatedAt };
        conversations.set(conversation.id, conversation);
      }

      const userMessage: AiMessageRecord = {
        id: randomUUID(),
        conversationId: conversation.id,
        role: 'USER',
        content: input.userMessage.content,
        structured: null,
        toolCalls: null,
        createdAt: input.userMessage.createdAt,
        tokenCount: null,
      };
      const assistantMessage: AiMessageRecord = {
        id: randomUUID(),
        conversationId: conversation.id,
        role: 'ASSISTANT',
        content: input.assistantMessage.content,
        structured: assistantStructured,
        toolCalls: null,
        createdAt: input.assistantMessage.createdAt,
        tokenCount: null,
      };
      messages.push(userMessage, assistantMessage);
      return { conversation, userMessage, assistantMessage };
    },

    async deleteConversation(userId: string, conversationId: string): Promise<boolean> {
      const existing = ownedConversation(userId, conversationId);
      if (existing === null) return false;
      conversations.delete(existing.id);
      deleteMessagesFor(existing.id);
      return true;
    },

    async clearConversations(userId: string): Promise<number> {
      const ownedIds = [...conversations.values()]
        .filter((conversation) => conversation.userId === userId)
        .map((conversation) => conversation.id);
      for (const id of ownedIds) {
        conversations.delete(id);
        deleteMessagesFor(id);
      }
      return ownedIds.length;
    },
  };
}

/**
 * Returns at most the newest valid client-supplied messages for an ephemeral
 * (saving disabled) request. The hard limit is 20 entries and each content is
 * at most 2,000 characters. Invalid entries are removed, not passed onward,
 * and nothing is stored on the server. Caller-owned input is not modified.
 */
export function boundEphemeralHistory(
  history: readonly unknown[] | undefined,
  limit = AI_MAX_HISTORY_MESSAGES,
): readonly AiEphemeralHistoryMessage[] {
  if (!Array.isArray(history) || history.length === 0) return [];
  const requested = Number.isFinite(limit) ? Math.trunc(limit) : 0;
  const maximum = Math.min(AI_MAX_HISTORY_MESSAGES, requested);
  if (maximum <= 0) return [];
  const valid: AiEphemeralHistoryMessage[] = [];
  for (const entry of history) {
    const parsed = ephemeralHistoryEntrySchema.safeParse(entry);
    if (parsed.success) valid.push(parsed.data);
  }
  return valid.slice(-maximum);
}
