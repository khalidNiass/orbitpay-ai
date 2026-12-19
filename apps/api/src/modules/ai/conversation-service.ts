import { z } from 'zod';
import { AppError, apiError } from '../../lib/errors.ts';
import type { AuthenticatedSession } from '../auth/service.ts';
import { AiResultSchema } from './schemas.ts';
import type { AiResult } from './schemas.ts';
import {
  AI_MESSAGE_LIMIT_DEFAULT,
  AI_MESSAGE_LIMIT_MAX,
  AI_MESSAGE_PAGE_DEFAULT,
  type AiConversationRecord,
  type AiConversationRepository,
  type AiMessageRecord,
} from './conversation-types.ts';

export const AI_CONVERSATION_PAGE_DEFAULT = 1;
export const AI_CONVERSATION_LIMIT_DEFAULT = 20;
export const AI_CONVERSATION_LIMIT_MAX = 50;

const DATABASE_UNAVAILABLE_MESSAGE =
  'Conversation history is temporarily unavailable. Please try again later.';
const NOT_FOUND_MESSAGE = 'Conversation was not found.';

export interface AiConversationPaginationQuery {
  readonly page?: number;
  readonly limit?: number;
}

export interface AiConversationMetadataView {
  readonly id: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AiConversationMessageView {
  readonly id: string;
  readonly role: 'USER' | 'ASSISTANT';
  readonly content: string;
  readonly structured: AiResult | null;
  readonly createdAt: string;
}

export interface AiConversationListResponse {
  readonly items: readonly AiConversationMetadataView[];
  readonly total: number;
  readonly page: number;
  readonly limit: number;
  readonly totalPages: number;
  readonly hasMore: boolean;
}

export interface AiConversationDetailResponse {
  readonly conversation: AiConversationMetadataView;
  readonly messages: readonly AiConversationMessageView[];
  readonly total: number;
  readonly page: number;
  readonly limit: number;
  readonly totalPages: number;
  readonly hasMore: boolean;
}

export interface AiConversationService {
  listConversations(
    auth: AuthenticatedSession,
    query: AiConversationPaginationQuery,
  ): Promise<AiConversationListResponse>;
  getConversation(
    auth: AuthenticatedSession,
    conversationId: string,
    query: AiConversationPaginationQuery,
  ): Promise<AiConversationDetailResponse>;
  deleteConversation(auth: AuthenticatedSession, conversationId: string): Promise<void>;
  clearConversations(auth: AuthenticatedSession): Promise<{ readonly deleted: number }>;
}

export interface AiConversationServiceOptions {
  readonly repository: AiConversationRepository;
}

const uuidSchema = z.string().uuid();

function assertConversationId(conversationId: string): void {
  if (!uuidSchema.safeParse(conversationId).success) {
    throw apiError('VALIDATION_ERROR', 'Invalid conversation identifier.');
  }
}

function normalizeConversationPagination(query: AiConversationPaginationQuery): {
  readonly page: number;
  readonly limit: number;
} {
  const page = query.page ?? AI_CONVERSATION_PAGE_DEFAULT;
  const limit = query.limit ?? AI_CONVERSATION_LIMIT_DEFAULT;
  if (
    !Number.isInteger(page) ||
    page < 1 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > AI_CONVERSATION_LIMIT_MAX
  ) {
    throw apiError('VALIDATION_ERROR', 'Invalid pagination values.');
  }
  return { page, limit };
}

function normalizeMessagePagination(query: AiConversationPaginationQuery): {
  readonly page: number;
  readonly limit: number;
} {
  const page = query.page ?? AI_MESSAGE_PAGE_DEFAULT;
  const limit = query.limit ?? AI_MESSAGE_LIMIT_DEFAULT;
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

function toMetadataView(record: AiConversationRecord): AiConversationMetadataView {
  return {
    id: record.id,
    title: record.title,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

function toStructuredResult(record: AiMessageRecord): AiResult | null {
  if (record.role !== 'ASSISTANT') return null;
  if (record.structured === null || record.structured === undefined) return null;
  const parsed = AiResultSchema.safeParse(record.structured);
  return parsed.success ? parsed.data : null;
}

function toMessageView(record: AiMessageRecord): AiConversationMessageView | null {
  // TOOL and any unknown role are never exposed through this API.
  if (record.role !== 'USER' && record.role !== 'ASSISTANT') return null;
  return {
    id: record.id,
    role: record.role,
    content: record.content,
    structured: toStructuredResult(record),
    createdAt: record.createdAt.toISOString(),
  };
}

export function createAiConversationService(
  options: AiConversationServiceOptions,
): AiConversationService {
  const { repository } = options;

  // Database failures never expose raw errors. App validation and not-found
  // errors keep their own status codes.
  async function databaseCall<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw apiError('DATABASE_UNAVAILABLE', DATABASE_UNAVAILABLE_MESSAGE);
    }
  }

  return {
    async listConversations(auth, query): Promise<AiConversationListResponse> {
      const pagination = normalizeConversationPagination(query);
      const result = await databaseCall(() =>
        repository.listConversations(auth.userId, pagination),
      );
      return {
        items: result.items.map(toMetadataView),
        total: result.total,
        page: result.page,
        limit: result.limit,
        totalPages: result.totalPages,
        hasMore: result.hasMore,
      };
    },

    async getConversation(auth, conversationId, query): Promise<AiConversationDetailResponse> {
      assertConversationId(conversationId);
      const pagination = normalizeMessagePagination(query);
      const conversation = await databaseCall(() =>
        repository.findConversation(auth.userId, conversationId),
      );
      if (conversation === null) {
        throw apiError('NOT_FOUND', NOT_FOUND_MESSAGE);
      }
      const messages = await databaseCall(() =>
        repository.listMessages(auth.userId, conversationId, pagination),
      );
      return {
        conversation: toMetadataView(conversation),
        messages: messages.items
          .map(toMessageView)
          .filter((message): message is AiConversationMessageView => message !== null),
        total: messages.total,
        page: messages.page,
        limit: messages.limit,
        totalPages: messages.totalPages,
        hasMore: messages.hasMore,
      };
    },

    async deleteConversation(auth, conversationId): Promise<void> {
      assertConversationId(conversationId);
      const deleted = await databaseCall(() =>
        repository.deleteConversation(auth.userId, conversationId),
      );
      if (!deleted) {
        throw apiError('NOT_FOUND', NOT_FOUND_MESSAGE);
      }
    },

    async clearConversations(auth): Promise<{ readonly deleted: number }> {
      const deleted = await databaseCall(() => repository.clearConversations(auth.userId));
      return { deleted };
    },
  };
}
