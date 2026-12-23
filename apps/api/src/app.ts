import express from 'express';
import type { Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import type { AppConfig } from './config/env.ts';
import { createLogger, createHttpLogger } from './lib/logger.ts';
import { failClosedReadiness } from './lib/readiness.ts';
import type { ReadinessChecks } from './lib/readiness.ts';
import { createCorsMiddleware } from './middleware/cors.ts';
import { createErrorHandler } from './middleware/error-handler.ts';
import { notFoundHandler } from './middleware/not-found.ts';
import { requestIdMiddleware } from './middleware/request-id.ts';
import { createAiRouter } from './modules/ai/router.ts';
import type { AiConversationService } from './modules/ai/conversation-service.ts';
import type { AiService } from './modules/ai/service.ts';
import { createAuthRouter } from './modules/auth/router.ts';
import type { AuthService } from './modules/auth/service.ts';
import { createPaymentsRouter } from './modules/payments/router.ts';
import type { PaymentsService } from './modules/payments/service.ts';
import { createTransactionsRouter } from './modules/transactions/router.ts';
import type { TransactionsService } from './modules/transactions/service.ts';
import { createUsersRouter } from './modules/users/preferences-router.ts';
import type { UserPreferencesService } from './modules/users/preferences-service.ts';
import type { RateLimitStore } from './lib/rate-limit.ts';
import { createDocsRouter } from './routes/docs.ts';
import { createHealthRouter } from './routes/health.ts';

export interface CreateAppOptions {
  readonly config: AppConfig;
  readonly logger?: Logger;
  readonly trustProxy?: boolean | number | string | string[];
  readonly readiness?: ReadinessChecks;
  readonly auth?: {
    readonly service: AuthService;
    readonly rateLimitStore: RateLimitStore | null;
  };
  readonly payments?: {
    readonly service: PaymentsService;
    readonly authService: AuthService;
    readonly rateLimitStore: RateLimitStore | null;
  };
  readonly transactions?: {
    readonly service: TransactionsService;
    readonly authService: AuthService;
    readonly rateLimitStore: RateLimitStore | null;
  };
  readonly ai?: {
    readonly service: AiService;
    readonly authService: AuthService;
    readonly rateLimitStore: RateLimitStore | null;
    readonly dailyMessageCap?: number;
    readonly now?: () => Date;
    readonly conversationService?: AiConversationService;
  };
  readonly users?: {
    readonly service: UserPreferencesService;
    readonly authService: AuthService;
    readonly rateLimitStore: RateLimitStore | null;
  };
  readonly configureRoutes?: (app: Express) => void;
}

export function createApp({
  config,
  logger = createLogger({ level: config.logLevel, nodeEnv: config.nodeEnv }),
  trustProxy: trustProxyOverride,
  readiness = failClosedReadiness,
  auth,
  payments,
  transactions,
  ai,
  users,
  configureRoutes,
}: CreateAppOptions): Express {
  const app = express();

  const trustProxy = trustProxyOverride === undefined ? config.trustProxy : trustProxyOverride;

  app.disable('x-powered-by');
  // Proxy trust is always explicit: a validated hop count (or false). Express is
  // never allowed to trust all proxies, because a client could then spoof
  // X-Forwarded-For and bypass per-IP rate limits.
  app.set('trust proxy', trustProxy);

  app.use(requestIdMiddleware);
  app.use(createHttpLogger(logger, config.nodeEnv));
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'no-referrer' },
      hsts:
        config.nodeEnv === 'production' ? { maxAge: 31536000, includeSubDomains: false } : false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(createCorsMiddleware(config.appOrigin));
  app.use(express.json({ limit: '100kb', strict: true, type: 'application/json' }));

  app.use('/api/v1', createHealthRouter(readiness));
  if (auth !== undefined) {
    app.use(
      '/api/v1/auth',
      createAuthRouter({
        config,
        service: auth.service,
        rateLimitStore: auth.rateLimitStore,
      }),
    );
  }
  if (payments !== undefined) {
    app.use(
      '/api/v1/payments',
      createPaymentsRouter({
        service: payments.service,
        authService: payments.authService,
        rateLimitStore: payments.rateLimitStore,
      }),
    );
  }
  if (transactions !== undefined) {
    app.use(
      '/api/v1/transactions',
      createTransactionsRouter({
        service: transactions.service,
        authService: transactions.authService,
        rateLimitStore: transactions.rateLimitStore,
      }),
    );
  }
  if (ai !== undefined) {
    app.use(
      '/api/v1/ai',
      createAiRouter({
        service: ai.service,
        authService: ai.authService,
        rateLimitStore: ai.rateLimitStore,
        dailyMessageCap: ai.dailyMessageCap ?? config.ai?.dailyMessageCap ?? 100,
        ...(ai.now === undefined ? {} : { now: ai.now }),
        ...(ai.conversationService === undefined
          ? {}
          : { conversationService: ai.conversationService }),
      }),
    );
  }
  if (users !== undefined) {
    app.use(
      '/api/v1/users',
      createUsersRouter({
        service: users.service,
        authService: users.authService,
        rateLimitStore: users.rateLimitStore,
      }),
    );
  }
  // OpenAPI is restricted to non-production environments.
  if (config.nodeEnv !== 'production') app.use('/api', createDocsRouter());
  if (configureRoutes !== undefined) configureRoutes(app);

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));

  return app;
}
