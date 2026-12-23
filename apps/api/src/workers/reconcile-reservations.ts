import { Client } from 'pg';
import { parseConfig, formatConfigErrors } from '../config/env.ts';
import { buildPoolConfig, createDatabaseService } from '../lib/database.ts';
import { createLogger } from '../lib/logger.ts';
import { createPrismaPaymentRepository } from '../modules/payments/repository.ts';
import { reconcileExpiredAuthorizations } from '../modules/payments/reconciliation.ts';

const LOCK_ID = 42424242;

async function main(): Promise<void> {
  const parsed = parseConfig(process.env);
  if (!parsed.ok) {
    process.stderr.write(
      `OrbitPay reconciliation worker configuration is invalid: ${formatConfigErrors(parsed.errors)}\n`,
    );
    process.exitCode = 1;
    return;
  }

  const { config } = parsed;
  const logger = createLogger({ level: config.logLevel, nodeEnv: config.nodeEnv });
  const database = createDatabaseService(config.databaseUrl);

  const lockClient = new Client(buildPoolConfig(config.databaseUrl));
  let locked = false;

  try {
    await lockClient.connect();
    const lockResult = await lockClient.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock($1) AS locked',
      [LOCK_ID],
    );
    locked = lockResult.rows[0]?.locked === true;

    if (!locked) {
      logger.warn('Another reconciliation worker instance is already running');
      process.exitCode = 1;
      return;
    }

    const repository = createPrismaPaymentRepository(database.client);
    const summary = await reconcileExpiredAuthorizations({
      repository,
      now: () => new Date(),
      logger,
    });

    logger.info(
      {
        examined: summary.examined,
        expired: summary.expired,
        released: summary.released,
        failed: summary.failed,
      },
      'Reservation reconciliation completed',
    );

    if (summary.failed > 0) process.exitCode = 1;
  } catch (error) {
    logger.error(
      { errorType: error instanceof Error ? error.name : 'Error' },
      'Reservation reconciliation failed',
    );
    process.exitCode = 1;
  } finally {
    if (locked) {
      await lockClient.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => undefined);
    }
    await lockClient.end().catch(() => undefined);
    await database.close();
  }
}

void main();
