import { Router } from 'express';
import { z } from 'zod';
import { createRateLimitMiddleware } from '../../lib/rate-limit.ts';
import type { RateLimitStore } from '../../lib/rate-limit.ts';
import { validateRequestBody } from '../../lib/validation.ts';
import { createRequireAuth } from '../auth/middleware.ts';
import type { AuthService, AuthenticatedSession } from '../auth/service.ts';
import type { PaymentsService } from './service.ts';

export interface PaymentsRouterOptions {
  readonly service: PaymentsService;
  readonly authService: AuthService;
  readonly rateLimitStore: RateLimitStore | null;
}

const prepareSchema = z
  .object({
    recipient: z.string().min(1).max(128),
    assetCode: z.string().min(1).max(10),
    amount: z.string().max(32),
    source: z.enum(['MANUAL', 'AI', 'PREFILLED']).optional(),
    idempotencyKey: z.string().min(1).max(64).optional(),
  })
  .strict();

const signedSchema = z.object({ signedXdr: z.string().min(1).max(20000) }).strict();
const submittedSchema = z
  .object({
    txHash: z.string().min(1).max(128),
    outcomeHint: z.enum(['ACCEPTED', 'SUBMITTED', 'ERROR']),
    errorCode: z.string().min(1).max(64).optional(),
  })
  .strict();

function sessionOf(req: { authenticated?: AuthenticatedSession }): AuthenticatedSession {
  // requireAuth middleware guarantees this value exists.
  return req.authenticated as AuthenticatedSession;
}

export function createPaymentsRouter(options: PaymentsRouterOptions): Router {
  const { service, authService, rateLimitStore } = options;
  const router = Router();
  const requireAuth = createRequireAuth(authService);
  const userIdentifier = (req: { authenticated?: { userId: string } }) =>
    req.authenticated?.userId ?? 'anonymous';

  const prepareLimit = createRateLimitMiddleware({
    max: 15,
    windowSeconds: 60,
    prefix: 'orbitpay:payments:prepare:user:',
    store: rateLimitStore,
    identifier: userIdentifier,
  });
  const authorizeLimit = createRateLimitMiddleware({
    max: 10,
    windowSeconds: 60,
    prefix: 'orbitpay:payments:authorize:user:',
    store: rateLimitStore,
    identifier: userIdentifier,
  });
  const verifyLimit = createRateLimitMiddleware({
    max: 30,
    windowSeconds: 60,
    prefix: 'orbitpay:payments:verify:user:',
    store: rateLimitStore,
    identifier: userIdentifier,
  });
  const context = (req: { requestId: string }) => ({ requestId: req.requestId });

  router.get('/options', requireAuth, (req, res) => {
    sessionOf(req);
    res.status(200).json(service.getOptions());
  });

  router.post('/intents', requireAuth, prepareLimit, async (req, res) => {
    const session = sessionOf(req);
    const body = validateRequestBody(prepareSchema, req);
    const headerKey = req.get('idempotency-key');
    const idempotencyKey = headerKey ?? body.idempotencyKey;
    const result = await service.prepareIntent(
      session,
      {
        recipient: body.recipient,
        assetCode: body.assetCode,
        amount: body.amount,
        source: body.source,
      },
      idempotencyKey,
      context(req),
    );
    if (result.replay) res.setHeader('Idempotent-Replay', 'true');
    res.status(result.statusCode).json(result.body);
  });

  router.get('/intents/:id', requireAuth, async (req, res) => {
    const session = sessionOf(req);
    const intent = await service.getIntent(session, String(req.params.id));
    res.status(200).json({ intent });
  });

  router.post('/intents/:id/authorize', requireAuth, authorizeLimit, async (req, res) => {
    const session = sessionOf(req);
    const result = await service.authorize(session, String(req.params.id), context(req));
    res.status(200).json(result);
  });

  router.post('/intents/:id/reject', requireAuth, authorizeLimit, async (req, res) => {
    const session = sessionOf(req);
    const intent = await service.reject(session, String(req.params.id), context(req));
    res.status(200).json({ intent });
  });

  router.post('/intents/:id/signed', requireAuth, authorizeLimit, async (req, res) => {
    const session = sessionOf(req);
    const body = validateRequestBody(signedSchema, req);
    const intent = await service.registerSigned(
      session,
      String(req.params.id),
      body.signedXdr,
      context(req),
    );
    res.status(200).json({ intent });
  });

  router.post('/intents/:id/submitted', requireAuth, authorizeLimit, async (req, res) => {
    const session = sessionOf(req);
    const body = validateRequestBody(submittedSchema, req);
    const result = await service.markSubmitted(
      session,
      String(req.params.id),
      {
        txHash: body.txHash,
        outcomeHint: body.outcomeHint,
        errorCode: body.errorCode,
      },
      context(req),
    );
    res.status(200).json(result);
  });

  router.post('/intents/:id/verify', requireAuth, verifyLimit, async (req, res) => {
    const session = sessionOf(req);
    const result = await service.verify(session, String(req.params.id), context(req));
    res.status(200).json(result);
  });

  return router;
}
