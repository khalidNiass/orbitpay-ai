import { randomUUID } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client.ts';
import type { PrismaClient } from '../../generated/prisma/client.ts';
import { apiError } from '../../lib/errors.ts';
import { AiResultSchema } from './schemas.ts';
import type { AiResult } from './schemas.ts';
import {
  AI_MESSAGE_LIMIT_DEFAULT,
  AI_MESSAGE_LIMIT_MAX,
  AI_MESSAGE_PAGE_DEFAULT,
  type AiAssistantMessageInput,
  type AiConversationListQuery,
  type AiConversationListResult,
  type AiConversationMessageRole,
  type AiConversationRecord,
  type AiConversationRepository,
  type AiMessageListQuery,
  type AiMessageListResult,
  type AiMessagePairRecord,
  type AiMessageRecord,
  type AiUserMessageInput,
  type CreateAiConversationInput,
  type PersistAiMessagePairInput,
} from './conversation-types.ts';

const STAGE2_MESSAGE_ROLES: ('USER' | 'ASSISTANT')[] = ['USER', 'ASSISTANT'];

interface StoredConversation {
  readonly id: string;
  readonly userId: string;
  readonly title: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

interface StoredMessage {
  readonly id: string;
  readonly conversationId: string;
  readonly role: string;
  readonly content: string;
  readonly structured: unknown;
  readonly createdAt: Date;
  readonly tokenCount: number | null;
}

function toConversation(record: StoredConversation): AiConversationRecord {
  return {
    id: record.id,
    userId: record.userId,
    title: record.title,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function toMessageRole(role: string): AiConversationMessageRole | null {
  if (role === 'USER' || role === 'ASSISTANT') return role;
  return null;
}

function toStructuredResult(value: unknown): AiResult | null {
  if (value === null || value === undefined) return null;
  const parsed = AiResultSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function toMessage(record: StoredMessage): AiMessageRecord | null {
  const role = toMessageRole(record.role);
  if (role === null) return null;
  return {
    id: record.id,
    conversationId: record.conversationId,
    role,
    content: record.content,
    structured: toStructuredResult(record.structured),
    toolCalls: null,
    createdAt: record.createdAt,
    tokenCount: record.tokenCount,
  };
}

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

function messageCreateData(
  conversationId: string,
  message: AiUserMessageInput | AiAssistantMessageInput,
  structured: AiResult | null,
): Prisma.AiMessageUncheckedCreateInput {
  return {
    id: randomUUID(),
    conversationId,
    role: message.role,
    content: message.content,
    structured:
      structured === null ? Prisma.DbNull : (structured as unknown as Prisma.InputJsonValue),
    toolCalls: Prisma.DbNull,
    createdAt: message.createdAt,
    tokenCount: null,
  };
}

export function createPrismaAiConversationRepository(
  client: PrismaClient,
): AiConversationRepository {
  return {
    async createConversation(input: CreateAiConversationInput): Promise<AiConversationRecord> {
      const record = await client.aiConversation.create({
        data: {
          id: randomUUID(),
          userId: input.userId,
          title: input.title,
          createdAt: input.now,
          updatedAt: input.now,
        },
      });
      return toConversation(record);
    },

    async findConversation(
      userId: string,
      conversationId: string,
    ): Promise<AiConversationRecord | null> {
      const record = await client.aiConversation.findFirst({
        where: { id: conversationId, userId },
      });
      return record === null ? null : toConversation(record);
    },

    async listConversations(
      userId: string,
      query: AiConversationListQuery,
    ): Promise<AiConversationListResult> {
      assertValidPagination(query);
      const where = { userId };
      const [records, total] = await Promise.all([
        client.aiConversation.findMany({
          where,
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.limit,
          take: query.limit,
        }),
        client.aiConversation.count({ where }),
      ]);
      const totalPages = Math.max(1, Math.ceil(total / query.limit));
      const items = records.map(toConversation);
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
      const where = {
        conversationId,
        role: { in: STAGE2_MESSAGE_ROLES },
        conversation: { userId },
      };
      const [records, total] = await Promise.all([
        client.aiMessage.findMany({
          where,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          skip: (page - 1) * limit,
          take: limit,
        }),
        client.aiMessage.count({ where }),
      ]);
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const items = records
        .map(toMessage)
        .filter((message): message is AiMessageRecord => message !== null);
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
      return client.$transaction(async (tx) => {
        let conversation: StoredConversation;
        if (input.conversationId === null) {
          conversation = await tx.aiConversation.create({
            data: {
              id: randomUUID(),
              userId: input.userId,
              title: input.title,
              createdAt: input.userMessage.createdAt,
              updatedAt: input.updatedAt,
            },
          });
        } else {
          const updated = await tx.aiConversation.updateMany({
            where: { id: input.conversationId, userId: input.userId },
            data: { updatedAt: input.updatedAt },
          });
          if (updated.count !== 1) return null;
          const existing = await tx.aiConversation.findFirst({
            where: { id: input.conversationId, userId: input.userId },
          });
          if (existing === null) return null;
          conversation = existing;
        }

        const userRecord = await tx.aiMessage.create({
          data: messageCreateData(conversation.id, input.userMessage, null),
        });
        const assistantRecord = await tx.aiMessage.create({
          data: messageCreateData(conversation.id, input.assistantMessage, assistantStructured),
        });
        const persistedUser = toMessage(userRecord);
        const persistedAssistant = toMessage(assistantRecord);
        if (persistedUser === null || persistedAssistant === null) {
          throw apiError(
            'VALIDATION_ERROR',
            'Conversation messages must use USER and ASSISTANT roles.',
          );
        }

        return {
          conversation: toConversation(conversation),
          userMessage: persistedUser,
          assistantMessage: persistedAssistant,
        };
      });
    },

    async deleteConversation(userId: string, conversationId: string): Promise<boolean> {
      // Ownership is part of the delete condition. Database foreign keys
      // cascade to messages and set payment_intents.conversation_id to null.
      const result = await client.aiConversation.deleteMany({
        where: { id: conversationId, userId },
      });
      return result.count === 1;
    },

    async clearConversations(userId: string): Promise<number> {
      // Only the owner's conversations are deleted. Cascades preserve payment
      // records with their conversation reference set to null.
      const result = await client.aiConversation.deleteMany({ where: { userId } });
      return result.count;
    },
  };
}
