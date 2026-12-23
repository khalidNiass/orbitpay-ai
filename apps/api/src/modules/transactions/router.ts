import { Router } from 'express';
import { z } from 'zod';
import { createRateLimitMiddleware } from '../../lib/rate-limit.ts';
import type { RateLimitStore } from '../../lib/rate-limit.ts';
import { validateRequestQuery } from '../../lib/validation.ts';
import { createRequireAuth } from '../auth/middleware.ts';
import type { AuthService, AuthenticatedSession } from '../auth/service.ts';
import { DEFAULT_PAGE_LIMIT } from './service.ts';
import type { TransactionsService } from './service.ts';

export interface TransactionsRouterOptions {
  readonly service: TransactionsService;
  readonly authService: AuthService;
  readonly rateLimitStore?: RateLimitStore | null;
}

const querySchema = z
  .object({
    network: z.literal('testnet').optional(),
    direction: z.enum(['SENT', 'RECEIVED']).optional(),
    asset: z.string().min(1).max(10).optional(),
    status: z.enum(['SUCCESSFUL', 'FAILED', 'PENDING', 'UNVERIFIED']).optional(),
    source: z.enum(['ORBITPAY_AI', 'EXTERNAL']).optional(),
    from: z.string().min(1).max(10).optional(),
    to: z.string().min(1).max(10).optional(),
    q: z.string().max(120).optional(),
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

function sessionOf(req: { authenticated?: AuthenticatedSession }): AuthenticatedSession {
  // requireAuth middleware guarantees this value exists.
  return req.authenticated as AuthenticatedSession;
}

export function createTransactionsRouter(options: TransactionsRouterOptions): Router {
  const { service, authService, rateLimitStore = null } = options;
  const router = Router();
  const requireAuth = createRequireAuth(authService);
  const userIdentifier = (req: { authenticated?: { userId: string } }) =>
    req.authenticated?.userId ?? 'anonymous';

  const listLimit = createRateLimitMiddleware({
    max: 60,
    windowSeconds: 60,
    prefix: 'orbitpay:transactions:list:user:',
    store: rateLimitStore,
    identifier: userIdentifier,
  });
  const detailLimit = createRateLimitMiddleware({
    max: 60,
    windowSeconds: 60,
    prefix: 'orbitpay:transactions:detail:user:',
    store: rateLimitStore,
    identifier: userIdentifier,
  });

  router.get('/', requireAuth, listLimit, async (req, res) => {
    const session = sessionOf(req);
    const query = validateRequestQuery(querySchema, req);
    const result = await service.listTransactions(session, {
      network: query.network,
      direction: query.direction,
      asset: query.asset,
      status: query.status,
      source: query.source,
      from: query.from,
      to: query.to,
      q: query.q,
      page: query.page === undefined ? 1 : Number(query.page),
      limit: query.limit === undefined ? DEFAULT_PAGE_LIMIT : Number(query.limit),
    });
    res.status(200).json(result);
  });

  router.get('/:id', requireAuth, detailLimit, async (req, res) => {
    const session = sessionOf(req);
    const transaction = await service.getTransaction(session, String(req.params.id));
    res.status(200).json({ transaction });
  });

  return router;
}
