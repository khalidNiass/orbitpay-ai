import { Router } from 'express';
import { createRateLimitMiddleware } from '../../lib/rate-limit.ts';
import type { RateLimitStore } from '../../lib/rate-limit.ts';
import { validateRequestBody } from '../../lib/validation.ts';
import { createRequireAuth } from '../auth/middleware.ts';
import type { AuthService, AuthenticatedSession } from '../auth/service.ts';
import { UpdateUserPreferencesSchema } from './schemas.ts';
import type { UserPreferencesService } from './preferences-service.ts';
import type { UpdateUserPreferencesInput } from './preferences-types.ts';

export interface UsersRouterOptions {
  readonly service: UserPreferencesService;
  readonly authService: AuthService;
  readonly rateLimitStore?: RateLimitStore | null;
}

function sessionOf(req: { authenticated?: AuthenticatedSession }): AuthenticatedSession {
  // requireAuth middleware guarantees this value exists.
  return req.authenticated as AuthenticatedSession;
}

export function createUsersRouter(options: UsersRouterOptions): Router {
  const { service, authService, rateLimitStore = null } = options;
  const router = Router();
  const requireAuth = createRequireAuth(authService);
  const userIdentifier = (req: { authenticated?: { userId: string } }) =>
    req.authenticated?.userId ?? 'anonymous';

  const readLimit = createRateLimitMiddleware({
    max: 60,
    windowSeconds: 60,
    prefix: 'orbitpay:users:preferences:read:user:',
    store: rateLimitStore,
    identifier: userIdentifier,
  });
  const writeLimit = createRateLimitMiddleware({
    max: 30,
    windowSeconds: 60,
    prefix: 'orbitpay:users:preferences:write:user:',
    store: rateLimitStore,
    identifier: userIdentifier,
  });

  router.get('/me/preferences', requireAuth, readLimit, async (req, res) => {
    const session = sessionOf(req);
    const preferences = await service.getPreferences(session);
    res.status(200).json(preferences);
  });

  router.patch('/me/preferences', requireAuth, writeLimit, async (req, res) => {
    const session = sessionOf(req);
    const body = validateRequestBody(UpdateUserPreferencesSchema, req);
    const updates: UpdateUserPreferencesInput = {
      ...(body.theme === undefined ? {} : { theme: body.theme }),
      ...(body.language === undefined ? {} : { language: body.language }),
      ...(body.fiatCurrency === undefined ? {} : { fiatCurrency: body.fiatCurrency }),
      ...(body.saveConversations === undefined
        ? {}
        : { saveConversations: body.saveConversations }),
      ...(body.analyticsOptIn === undefined ? {} : { analyticsOptIn: body.analyticsOptIn }),
      ...(body.notifications === undefined ? {} : { notifications: body.notifications }),
    };
    const preferences = await service.updatePreferences(session, updates);
    res.status(200).json(preferences);
  });

  return router;
}
