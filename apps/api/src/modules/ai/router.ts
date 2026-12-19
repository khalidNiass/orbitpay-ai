import { Router } from 'express';
import { z } from 'zod';
import { createRateLimitMiddleware } from '../../lib/rate-limit.ts';
import type { RateLimitStore } from '../../lib/rate-limit.ts';
import {
  validateRequestBody,
  validateRequestParams,
  validateRequestQuery,
} from '../../lib/validation.ts';
import { createRequireAuth } from '../auth/middleware.ts';
import type { AuthService, AuthenticatedSession } from '../auth/service.ts';
import { utcDateKey } from '../payments/money.ts';
import type { AiConversationService } from './conversation-service.ts';
import { AiMessageRequestSchema } from './schemas.ts';
import type { AiService } from './service.ts';

export interface AiRouterOptions {
  readonly service: AiService;
  readonly authService: AuthService;
  readonly rateLimitStore: RateLimitStore | null;
  readonly dailyMessageCap: number;
  readonly now?: () => Date;
  readonly conversationService?: AiConversationService;
}

const conversationPaginationQuerySchema = z
  .object({
    page: z
      .string()
      .regex(/^[1-9]\d{0,4}$/u)
      .optional(),
    limit: z
      .string()
      .regex(/^[1-9]\d{0,2}$/u)
      .optional(),
  })
  .strict();

const conversationIdParamsSchema = z.object({ id: z.string().uuid() }).strict();
const emptyQuerySchema = z.object({}).strict();

function paginationOf(query: {
  readonly page?: string | undefined;
  readonly limit?: string | undefined;
}): {
  readonly page?: number;
  readonly limit?: number;
} {
  return {
    ...(query.page === undefined ? {} : { page: Number(query.page) }),
    ...(query.limit === undefined ? {} : { limit: Number(query.limit) }),
  };
}

function sessionOf(req: { authenticated?: AuthenticatedSession }): AuthenticatedSession {
  // requireAuth middleware guarantees this value exists.
  return req.authenticated as AuthenticatedSession;
}

export function createAiRouter(options: AiRouterOptions): Router {
  const { service, authService, rateLimitStore, dailyMessageCap } = options;
  const now = options.now ?? (() => new Date());
  const router = Router();
  const requireAuth = createRequireAuth(authService);
  const userIdentifier = (req: { authenticated?: { userId: string } }) =>
    req.authenticated?.userId ?? 'anonymous';
  const dailyIdentifier = (req: { authenticated?: { userId: string } }) =>
    `${req.authenticated?.userId ?? 'anonymous'}:${utcDateKey(now())}`;
  const secondsUntilUtcMidnight = (): number => {
    const at = now();
    const nextMidnight = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + 1);
    return Math.max(1, Math.ceil((nextMidnight - at.getTime()) / 1000));
  };

  const messageLimit = createRateLimitMiddleware({
    max: 20,
    windowSeconds: 60,
    prefix: 'orbitpay:ai:messages:user:',
    store: rateLimitStore,
    code: 'AI_RATE_LIMITED',
    identifier: userIdentifier,
  });
  const dailyCap = createRateLimitMiddleware({
    max: dailyMessageCap,
    windowSeconds: 24 * 60 * 60,
    prefix: 'orbitpay:ai:daily:user:',
    store: rateLimitStore,
    code: 'AI_RATE_LIMITED',
    identifier: dailyIdentifier,
    message: 'Daily AI message limit reached. The limit resets at 00:00 UTC.',
    retryAfterSeconds: secondsUntilUtcMidnight,
  });

  router.post('/messages', requireAuth, messageLimit, dailyCap, async (req, res) => {
    const session = sessionOf(req);
    const body = validateRequestBody(AiMessageRequestSchema, req);
    const result = await service.handleMessage(session, body, { requestId: req.requestId });
    res.status(200).json(result);
  });

  if (options.conversationService !== undefined) {
    const conversations = options.conversationService;

    router.get('/conversations', requireAuth, async (req, res) => {
      const session = sessionOf(req);
      const query = validateRequestQuery(conversationPaginationQuerySchema, req);
      const result = await conversations.listConversations(session, paginationOf(query));
      res.status(200).json(result);
    });

    router.delete('/conversations', requireAuth, async (req, res) => {
      const session = sessionOf(req);
      validateRequestQuery(emptyQuerySchema, req);
      const result = await conversations.clearConversations(session);
      res.status(200).json(result);
    });

    router.get('/conversations/:id', requireAuth, async (req, res) => {
      const session = sessionOf(req);
      const params = validateRequestParams(conversationIdParamsSchema, req);
      const query = validateRequestQuery(conversationPaginationQuerySchema, req);
      const result = await conversations.getConversation(session, params.id, paginationOf(query));
      res.status(200).json(result);
    });

    router.delete('/conversations/:id', requireAuth, async (req, res) => {
      const session = sessionOf(req);
      const params = validateRequestParams(conversationIdParamsSchema, req);
      validateRequestQuery(emptyQuerySchema, req);
      await conversations.deleteConversation(session, params.id);
      res.status(204).send();
    });
  }

  return router;
}
