import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  RETENTION_TEST_SCHEMA_PATTERN,
  assertRetentionTestDatabaseUrl,
  assertRetentionTestSchemaName,
  isRetentionTestSchemaName,
  quoteSchemaIdentifier,
} from '../dist/test-support/retention-test-schema.js';
import { resolveRetentionTestDatasource } from '../dist/test-support/retention-test-datasource.js';
import { createRetentionTestDatabase } from '../dist/test-support/retention-test-database.js';
import {
  DEFAULT_RETENTION_TEST_LOCK_ID,
  resolveRetentionTestLockId,
} from '../dist/test-support/run-retention-verification.js';
import { DEFAULT_RETENTION_LOCK_ID, runRetentionWorker } from '../dist/workers/purge-audit-logs.js';
import { TEST_ENV, createLogCapture } from './helpers.mjs';

const TEST_URL =
  'postgresql://test_user:test_password@127.0.0.1:5432/orbitpay_test?sslmode=require';
const TEST_SCHEMA = 'orbitpay_retention_test_20261222';

function lockClient(recorded) {
  return {
    async connect() {},
    async query(text, values) {
      recorded.push({ text, values });
      if (text.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
      return { rows: [] };
    },
    async end() {},
  };
}

function database() {
  return { client: {}, async close() {} };
}

function repository() {
  return {
    async countExpiredAuditLogs() {
      return 0;
    },
    async deleteExpiredAuditLogs() {
      return 0;
    },
    async countExpiredSecurityEvents() {
      return 0;
    },
    async deleteExpiredSecurityEvents() {
      return 0;
    },
  };
}

test('test schema pattern accepts only dedicated retention test names', () => {
  assert.equal(RETENTION_TEST_SCHEMA_PATTERN.test(TEST_SCHEMA), true);
  assert.equal(isRetentionTestSchemaName(TEST_SCHEMA), true);
  assert.equal(isRetentionTestSchemaName('orbitpay_retention_test_local'), true);

  for (const rejected of [
    'public',
    'orbitpay_retention_test_',
    'orbitpay_retention_test_UPPER',
    'orbitpay_retention_test_a;drop table users',
    'orbitpay_retention_test_a-b',
    'orbitpay',
    'orbitpay_production',
    'production',
    'postgres',
    'pg_catalog',
    'pg_temp',
    '',
  ]) {
    assert.equal(isRetentionTestSchemaName(rejected), false, rejected);
    assert.throws(() => assertRetentionTestSchemaName(rejected), rejected);
  }

  assert.equal(assertRetentionTestSchemaName(TEST_SCHEMA), TEST_SCHEMA);
  assert.throws(
    () => assertRetentionTestSchemaName(undefined),
    /RETENTION_TEST_SCHEMA is required/u,
  );
  assert.equal(quoteSchemaIdentifier(TEST_SCHEMA), `"${TEST_SCHEMA}"`);
  assert.throws(() => quoteSchemaIdentifier('public'), /Refusing to operate on the public schema/u);
});

test('test datasource URL requires credentials, a database name and TLS', () => {
  assert.equal(assertRetentionTestDatabaseUrl(TEST_URL), TEST_URL);
  for (const rejected of [
    'postgresql://user:pass@localhost:5432/orbitpay_test',
    'postgresql://user@localhost:5432/orbitpay_test?sslmode=require',
    'postgresql://user:pass@localhost:5432?sslmode=require',
    'mysql://user:pass@localhost:5432/orbitpay_test?sslmode=require',
    'not a url',
    '',
  ]) {
    assert.throws(() => assertRetentionTestDatabaseUrl(rejected), rejected);
  }
  assert.throws(() => assertRetentionTestDatabaseUrl(undefined), /required/u);
});

test('datasource resolver binds the CLI URL to the approved test schema', () => {
  const resolved = resolveRetentionTestDatasource({
    RETENTION_TEST_DATABASE_URL: TEST_URL,
    RETENTION_TEST_SCHEMA: TEST_SCHEMA,
  });
  const url = new URL(resolved.cliUrl);
  assert.equal(resolved.schema, TEST_SCHEMA);
  assert.equal(resolved.databaseUrl, TEST_URL);
  assert.equal(url.searchParams.get('schema'), TEST_SCHEMA);
  assert.equal(url.searchParams.get('sslmode'), 'require');
  assert.equal(url.searchParams.get('sslaccept'), 'strict');

  assert.throws(
    () =>
      resolveRetentionTestDatasource({
        RETENTION_TEST_DATABASE_URL: `${TEST_URL}&schema=public`,
        RETENTION_TEST_SCHEMA: TEST_SCHEMA,
      }),
    /does not match RETENTION_TEST_SCHEMA/u,
  );
  assert.throws(
    () => resolveRetentionTestDatasource({ RETENTION_TEST_DATABASE_URL: TEST_URL }),
    /RETENTION_TEST_SCHEMA is required/u,
  );
  assert.throws(
    () => resolveRetentionTestDatasource({ RETENTION_TEST_SCHEMA: 'public' }),
    /RETENTION_TEST_DATABASE_URL is required|public/u,
  );
});

test('test database factory refuses the public schema before connecting', async () => {
  assert.throws(
    () => createRetentionTestDatabase(TEST_URL, 'public'),
    /Refusing to operate on the public schema/u,
  );
  assert.throws(() => createRetentionTestDatabase(TEST_URL, 'orbitpay'), /reserved schema name/u);
  const database = createRetentionTestDatabase(TEST_URL, TEST_SCHEMA);
  assert.equal(database.schema, TEST_SCHEMA);
  assert.equal(database.client.auditLog === undefined, false);
  await database.close();
});

test('worker keeps its production advisory-lock id unless a test overrides it', async () => {
  const recorded = [];
  const exitCode = await runRetentionWorker({
    argv: [],
    env: TEST_ENV,
    logger: createLogCapture().logger,
    createLockClient: () => lockClient(recorded),
    createDatabase: () => database(),
    createRepository: () => repository(),
  });
  assert.equal(exitCode, 0);
  const lockCall = recorded.find((entry) => entry.text.includes('pg_try_advisory_lock'));
  assert.deepEqual(lockCall.values, [DEFAULT_RETENTION_LOCK_ID]);
  assert.equal(DEFAULT_RETENTION_LOCK_ID, 42424243);
  assert.notEqual(DEFAULT_RETENTION_TEST_LOCK_ID, DEFAULT_RETENTION_LOCK_ID);

  const overridden = [];
  const overrideExit = await runRetentionWorker({
    argv: [],
    env: TEST_ENV,
    lockId: 90210,
    logger: createLogCapture().logger,
    createLockClient: () => lockClient(overridden),
    createDatabase: () => database(),
    createRepository: () => repository(),
  });
  assert.equal(overrideExit, 0);
  assert.deepEqual(
    overridden.find((entry) => entry.text.includes('pg_try_advisory_lock')).values,
    [90210],
  );
  assert.deepEqual(
    overridden.find((entry) => entry.text.includes('pg_advisory_unlock')).values,
    [90210],
  );
});

test('worker rejects an invalid advisory-lock id before touching the database', async () => {
  let databaseCreated = false;
  for (const lockId of [0, -1, 1.5, Number.NaN]) {
    const exitCode = await runRetentionWorker({
      argv: [],
      env: TEST_ENV,
      lockId,
      createDatabase: () => {
        databaseCreated = true;
        return database();
      },
    });
    assert.equal(exitCode, 1);
  }
  assert.equal(databaseCreated, false);
});

test('verification lock id is validated and defaults away from production', () => {
  assert.equal(resolveRetentionTestLockId({}), DEFAULT_RETENTION_TEST_LOCK_ID);
  assert.equal(resolveRetentionTestLockId({ RETENTION_TEST_LOCK_ID: '123456' }), 123456);
  for (const rejected of ['0', '-5', 'abc', '1.5', ' ']) {
    assert.throws(() => resolveRetentionTestLockId({ RETENTION_TEST_LOCK_ID: rejected }), rejected);
  }
});

test('test-only modules are not imported by the production runtime', () => {
  for (const file of [
    '../src/index.ts',
    '../src/app.ts',
    '../src/workers/purge-audit-logs.ts',
    '../src/lib/database.ts',
  ]) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.equal(source.includes('test-support'), false, file);
  }
});
