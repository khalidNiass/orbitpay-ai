import { pathToFileURL } from 'node:url';
import { Client } from 'pg';
import { buildPoolConfig, resolveCaCertificatePath } from '../lib/database.ts';
import { runRetentionWorker } from '../workers/purge-audit-logs.ts';
import { resolveRetentionTestNow } from './retention-test-clock.ts';
import {
  createRetentionTestDatabase,
  assertPrismaTargetsSchema,
} from './retention-test-database.ts';
import { resolveRetentionTestDatasource } from './retention-test-datasource.ts';

// Test-only entrypoint for the retention worker.
//
// It reuses the production worker and the production repository unchanged, and
// injects only three things through the worker's existing dependencies:
//   - a schema-aware Prisma database factory (never used by the API runtime),
//   - a pg lock client that connects only to RETENTION_TEST_DATABASE_URL,
//   - a dedicated advisory-lock id, so the test cannot collide with a production
//     worker instance on the same database.
//
// Usage (after approval):
//   node --env-file-if-exists=.env dist/test-support/run-retention-verification.js --dry-run
//   node --env-file-if-exists=.env dist/test-support/run-retention-verification.js --execute

// Different from DEFAULT_RETENTION_LOCK_ID (42424243) on purpose. Advisory locks
// are database-wide, not schema-scoped.
export const DEFAULT_RETENTION_TEST_LOCK_ID = 42424244;

export function resolveRetentionTestLockId(
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env['RETENTION_TEST_LOCK_ID'];
  if (raw === undefined || raw === '') return DEFAULT_RETENTION_TEST_LOCK_ID;
  if (!/^[1-9]\d{0,14}$/u.test(raw)) {
    throw new Error('RETENTION_TEST_LOCK_ID must be a positive integer.');
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new Error('RETENTION_TEST_LOCK_ID must be a safe positive integer.');
  }
  return value;
}

async function main(): Promise<number> {
  const env = process.env;

  try {
    if (env['NODE_ENV'] === 'production') {
      process.stderr.write('Refusing to run retention verification with NODE_ENV=production.\n');
      return 1;
    }

    const datasource = resolveRetentionTestDatasource(env);
    const lockId = resolveRetentionTestLockId(env);
    const now = resolveRetentionTestNow(env);

    // Fail closed before the worker starts if Prisma is not pointing at the test
    // schema. An empty, freshly migrated schema passes this check trivially; a
    // seeded schema proves the schema binding with real rows.
    const probe = createRetentionTestDatabase(datasource.databaseUrl, datasource.schema);
    try {
      await assertPrismaTargetsSchema(probe.client, datasource.schema);
    } finally {
      await probe.close();
    }

    const ca = resolveCaCertificatePath();
    const exitCode = await runRetentionWorker({
      argv: process.argv.slice(2),
      env: { ...env, DATABASE_URL: datasource.databaseUrl },
      lockId,
      now: () => now,
      createDatabase: (databaseUrl) => createRetentionTestDatabase(databaseUrl, datasource.schema),
      createLockClient: (databaseUrl) =>
        new Client(buildPoolConfig(databaseUrl, ca.path, ca.required)),
    });
    return exitCode;
  } catch (error) {
    process.stderr.write(
      `Retention verification configuration is invalid: ${
        error instanceof Error ? error.name : 'Error'
      }\n`,
    );
    return 1;
  }
}

async function entry(): Promise<void> {
  process.exitCode = await main();
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void entry();
}
