import { createApp } from './app.ts';
import { formatConfigErrors, parseConfig } from './config/env.ts';
import { createDatabaseService } from './lib/database.ts';
import { createLogger } from './lib/logger.ts';
import { createRedisRateLimitStore } from './lib/rate-limit.ts';
import { createRedisService } from './lib/redis.ts';
import { createPrismaAiConversationRepository } from './modules/ai/conversation-repository.ts';
import { createAiConversationService } from './modules/ai/conversation-service.ts';
import { createAiService } from './modules/ai/service.ts';
import { createAuthService } from './modules/auth/service.ts';
import { createPrismaAuthRepository } from './modules/auth/repository.ts';
import { createPrismaPaymentRepository } from './modules/payments/repository.ts';
import { createPaymentsService } from './modules/payments/service.ts';
import { createPrismaTransactionRepository } from './modules/transactions/repository.ts';
import { createTransactionsService } from './modules/transactions/service.ts';
import { createHorizonClient } from './modules/stellar/horizon.ts';
import { createPrismaUserPreferencesRepository } from './modules/users/preferences-repository.ts';
import { createUserPreferencesService } from './modules/users/preferences-service.ts';

function main(): void {
  const parsed = parseConfig(process.env);
  if (!parsed.ok) {
    process.stderr.write(
      `OrbitPay API configuration is invalid: ${formatConfigErrors(parsed.errors)}\n`,
    );
    process.exitCode = 1;
    return;
  }

  const { config } = parsed;
  const logger = createLogger({ level: config.logLevel, nodeEnv: config.nodeEnv });
  const database = createDatabaseService(config.databaseUrl);
  const redis = createRedisService(config.redis);
  const authService = createAuthService({
    config,
    repository: createPrismaAuthRepository(database.client),
    logger,
  });
  const horizon = createHorizonClient();
  const paymentRepository = createPrismaPaymentRepository(database.client);
  const paymentsService = createPaymentsService({
    config,
    repository: paymentRepository,
    horizon,
  });
  const transactionsService = createTransactionsService({
    config,
    repository: createPrismaTransactionRepository(database.client),
    horizon,
  });
  const aiConversationRepository = createPrismaAiConversationRepository(database.client);
  const userPreferencesRepository = createPrismaUserPreferencesRepository(database.client);
  const aiService = createAiService({
    config,
    repository: paymentRepository,
    horizon,
    logger,
    conversationRepository: aiConversationRepository,
    preferencesRepository: userPreferencesRepository,
  });
  const aiConversationService = createAiConversationService({
    repository: aiConversationRepository,
  });
  const userPreferencesService = createUserPreferencesService({
    repository: userPreferencesRepository,
  });
  const rateLimitStore = createRedisRateLimitStore(redis.client);
  const app = createApp({
    config,
    logger,
    trustProxy: config.trustProxy,
    readiness: {
      checkDatabase: () => database.check(),
      checkRedis: () => redis.check(),
    },
    auth: {
      service: authService,
      rateLimitStore,
    },
    payments: {
      service: paymentsService,
      authService,
      rateLimitStore,
    },
    transactions: {
      service: transactionsService,
      authService,
      rateLimitStore,
    },
    ai: {
      service: aiService,
      authService,
      rateLimitStore,
      conversationService: aiConversationService,
    },
    users: {
      service: userPreferencesService,
      authService,
      rateLimitStore,
    },
  });

  const server = app.listen(config.port, () => {
    logger.info({ port: config.port, network: config.stellarNetwork }, 'OrbitPay API started');
  });

  server.on('error', (error: NodeJS.ErrnoException) => {
    logger.error(
      { errorCode: error.code ?? 'SERVER_ERROR', errorType: error.name },
      'OrbitPay API failed to start',
    );
    process.exitCode = 1;
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'OrbitPay API shutting down');
    server.close(() => {
      void Promise.allSettled([database.close(), redis.close()]).then(() => {
        logger.info('OrbitPay API stopped');
      });
    });
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

main();
