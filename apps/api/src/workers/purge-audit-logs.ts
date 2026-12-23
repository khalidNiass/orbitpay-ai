import { pathToFileURL } from 'node:url';
import { Client } from 'pg';
import { parseConfig, formatConfigErrors } from '../config/env.ts';
import { buildPoolConfig, createDatabaseService } from '../lib/database.ts';
import type { DatabaseService } from '../lib/database.ts';
import { createLogger } from '../lib/logger.ts';
import type { Logger } from 'pino';
import { createPrismaRetentionRepository } from '../modules/retention/repository.ts';
import type { RetentionRepository } from '../modules/retention/repository.ts';
import { purgeExpiredAuditRecords } from '../modules/retention/service.ts';

// Production advisory-lock key. Tests can override it, but the default never
// changes so a verification run cannot accidentally share the production lock.
export const DEFAULT_RETENTION_LOCK_ID = 42424243;

export interface RetentionWorkerArgs {
  readonly execute: boolean;
  readonly dryRun: boolean;
}

export interface RetentionWorkerDependencies {
  readonly argv?: readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly now?: () => Date;
  readonly batchSize?: number;
  readonly lockId?: number;
  readonly logger?: Logger;
  readonly createDatabase?: (databaseUrl: string) => RetentionDatabase;
  readonly createLockClient?: (databaseUrl: string) => RetentionLockClient;
  readonly createRepository?: (client: DatabaseService['client']) => RetentionRepository;
}

// The worker only needs a client and a close method. The API's DatabaseService
// satisfies this wider contract, and a schema-bound test client can too.
export interface RetentionDatabase {
  readonly client: DatabaseService['client'];
  close(): Promise<void>;
}

export interface RetentionLockClient {
  connect(): Promise<unknown>;
  query(
    text: string,
    values?: readonly unknown[],
  ): Promise<{ rows: readonly { locked?: boolean }[] }>;
  end(): Promise<void>;
}

export function parseRetentionArgs(argv: readonly string[]): RetentionWorkerArgs | null {
  let execute = false;
  let dryRun = false;

  for (const arg of argv) {
    if (arg === '--execute') {
      execute = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else {
      return null;
    }
  }

  if (execute && dryRun) return null;
  return { execute, dryRun };
}

export async function runRetentionWorker(
  dependencies: RetentionWorkerDependencies = {},
): Promise<number> {
  const args = parseRetentionArgs(dependencies.argv ?? process.argv.slice(2));
  if (args === null) {
    process.stderr.write('Invalid audit retention worker arguments. Use --dry-run or --execute.\n');
    return 1;
  }

  const parsed = parseConfig(dependencies.env ?? process.env);
  if (!parsed.ok) {
    process.stderr.write(
      `OrbitPay audit retention worker configuration is invalid: ${formatConfigErrors(parsed.errors)}\n`,
    );
    return 1;
  }

  const lockId = dependencies.lockId ?? DEFAULT_RETENTION_LOCK_ID;
  if (!Number.isSafeInteger(lockId) || lockId < 1) {
    process.stderr.write('Invalid audit retention worker advisory-lock id.\n');
    return 1;
  }

  const { config } = parsed;
  const logger =
    dependencies.logger ?? createLogger({ level: config.logLevel, nodeEnv: config.nodeEnv });
  const createDatabase = dependencies.createDatabase ?? createDatabaseService;
  const createLockClient =
    dependencies.createLockClient ??
    ((databaseUrl: string) => new Client(buildPoolConfig(databaseUrl)));
  const createRepository = dependencies.createRepository ?? createPrismaRetentionRepository;

  const database = createDatabase(config.databaseUrl);
  const lockClient = createLockClient(config.databaseUrl);
  let locked = false;
  let exitCode = 0;

  try {
    await lockClient.connect();
    const lockResult = await lockClient.query('SELECT pg_try_advisory_lock($1) AS locked', [
      lockId,
    ]);
    locked = lockResult.rows[0]?.locked === true;

    if (!locked) {
      logger.warn('Another audit retention worker instance is already running');
      exitCode = 1;
    } else {
      const repository = createRepository(database.client);
      const summary = await purgeExpiredAuditRecords({
        repository,
        now: dependencies.now ?? (() => new Date()),
        execute: args.execute,
        ...(dependencies.batchSize === undefined ? {} : { batchSize: dependencies.batchSize }),
        logger,
      });

      if (summary.failed > 0) {
        exitCode = 1;
      }
    }
  } catch (error) {
    logger.error(
      { errorType: error instanceof Error ? error.name : 'Error' },
      'Audit retention purge failed',
    );
    exitCode = 1;
  } finally {
    if (locked) {
      await lockClient.query('SELECT pg_advisory_unlock($1)', [lockId]).catch(() => undefined);
    }
    await lockClient.end().catch(() => undefined);
    try {
      await database.close();
    } catch (error) {
      logger.error(
        { errorType: error instanceof Error ? error.name : 'Error' },
        'Audit retention database close failed',
      );
      if (exitCode === 0) {
        exitCode = 1;
      }
    }
  }

  return exitCode;
}

async function main(): Promise<void> {
  const exitCode = await runRetentionWorker();
  process.exitCode = exitCode;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
