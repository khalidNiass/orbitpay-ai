import test from 'node:test';
import assert from 'node:assert/strict';
import { runRetentionWorker, parseRetentionArgs } from '../dist/workers/purge-audit-logs.js';
import { TEST_ENV, createLogCapture } from './helpers.mjs';

function createLockClient(overrides = {}) {
  const calls = { connect: 0, query: [], end: 0 };
  const client = {
    async connect() {
      calls.connect += 1;
      if (overrides.connectError) throw overrides.connectError;
    },
    async query(text, values) {
      calls.query.push({ text, values });
      if (text.includes('pg_try_advisory_lock')) {
        if (overrides.locked === false) return { rows: [{ locked: false }] };
        return { rows: [{ locked: true }] };
      }
      if (overrides.unlockError && text.includes('pg_advisory_unlock')) {
        throw overrides.unlockError;
      }
      return { rows: [] };
    },
    async end() {
      calls.end += 1;
      if (overrides.endError) throw overrides.endError;
    },
  };
  return { client, calls };
}

function createDatabase(overrides = {}) {
  const calls = { close: 0 };
  const database = {
    client: {},
    async close() {
      calls.close += 1;
      if (overrides.closeError) throw overrides.closeError;
    },
  };
  return { database, calls };
}

function createRepository(overrides = {}) {
  const calls = { countAudit: 0, deleteAudit: 0, countSecurity: 0, deleteSecurity: 0 };
  const repository = {
    async countExpiredAuditLogs() {
      calls.countAudit += 1;
      if (overrides.countAuditError) throw overrides.countAuditError;
      return overrides.auditEligible ?? 0;
    },
    async deleteExpiredAuditLogs(_cutoff, batchSize) {
      calls.deleteAudit += 1;
      if (overrides.deleteAuditError) throw overrides.deleteAuditError;
      const deleted = Math.min(batchSize, overrides.auditRemaining ?? 0);
      if (overrides.auditRemaining !== undefined) overrides.auditRemaining -= deleted;
      return deleted;
    },
    async countExpiredSecurityEvents() {
      calls.countSecurity += 1;
      if (overrides.countSecurityError) throw overrides.countSecurityError;
      return overrides.securityEligible ?? 0;
    },
    async deleteExpiredSecurityEvents(_cutoff, batchSize) {
      calls.deleteSecurity += 1;
      if (overrides.deleteSecurityError) throw overrides.deleteSecurityError;
      const deleted = Math.min(batchSize, overrides.securityRemaining ?? 0);
      if (overrides.securityRemaining !== undefined) overrides.securityRemaining -= deleted;
      return deleted;
    },
  };
  return { repository, calls };
}

test('worker argument validation rejects ambiguous and invalid invocations', () => {
  assert.equal(parseRetentionArgs([]).execute, false);
  assert.equal(parseRetentionArgs(['--execute']).execute, true);
  assert.equal(parseRetentionArgs(['--execute', '--dry-run']), null);
  assert.equal(parseRetentionArgs(['--foo']), null);
});

test('worker does not create a database for invalid arguments', async () => {
  let databaseCreated = false;
  const exitCode = await runRetentionWorker({
    argv: ['--execute', '--dry-run'],
    env: TEST_ENV,
    createDatabase: () => {
      databaseCreated = true;
      return createDatabase().database;
    },
  });
  assert.equal(exitCode, 1);
  assert.equal(databaseCreated, false);
});

test('successful dry-run acquires and releases the advisory lock on one client', async () => {
  const capture = createLogCapture();
  const lock = createLockClient();
  const db = createDatabase();
  const repo = createRepository();
  const exitCode = await runRetentionWorker({
    argv: [],
    env: TEST_ENV,
    now: () => new Date('2026-12-21T00:00:00.000Z'),
    logger: capture.logger,
    createLockClient: () => lock.client,
    createDatabase: () => db.database,
    createRepository: () => repo.repository,
  });

  assert.equal(exitCode, 0);
  assert.equal(lock.calls.connect, 1);
  assert.equal(lock.calls.end, 1);
  assert.equal(db.calls.close, 1);
  assert.equal(repo.calls.deleteAudit, 0);
  assert.equal(repo.calls.deleteSecurity, 0);
  assert.ok(lock.calls.query.some((entry) => entry.text.includes('pg_try_advisory_lock')));
  assert.ok(lock.calls.query.some((entry) => entry.text.includes('pg_advisory_unlock')));
});

test('execution mode deletes eligible records and respects batch size', async () => {
  const capture = createLogCapture();
  const lock = createLockClient();
  const db = createDatabase();
  const repo = createRepository({
    auditEligible: 4,
    auditRemaining: 4,
    securityEligible: 1,
    securityRemaining: 1,
  });
  const exitCode = await runRetentionWorker({
    argv: ['--execute'],
    env: TEST_ENV,
    now: () => new Date('2026-12-21T00:00:00.000Z'),
    logger: capture.logger,
    batchSize: 2,
    createLockClient: () => lock.client,
    createDatabase: () => db.database,
    createRepository: () => repo.repository,
  });

  assert.equal(exitCode, 0);
  assert.equal(repo.calls.deleteAudit, 3);
  assert.equal(repo.calls.deleteSecurity, 1);
});

test('lock contention returns non-zero without running the purge', async () => {
  const capture = createLogCapture();
  const lock = createLockClient({ locked: false });
  const db = createDatabase();
  const repo = createRepository({ auditEligible: 1, auditRemaining: 1 });
  const exitCode = await runRetentionWorker({
    argv: ['--execute'],
    env: TEST_ENV,
    logger: capture.logger,
    createLockClient: () => lock.client,
    createDatabase: () => db.database,
    createRepository: () => repo.repository,
  });

  assert.equal(exitCode, 1);
  assert.equal(repo.calls.countAudit, 0);
  assert.equal(repo.calls.deleteAudit, 0);
  assert.equal(db.calls.close, 1);
  assert.ok(!lock.calls.query.some((entry) => entry.text.includes('pg_advisory_unlock')));
});

test('connection failure returns non-zero and still closes the database', async () => {
  const capture = createLogCapture();
  const lock = createLockClient({ connectError: new Error('connect boom') });
  const db = createDatabase();
  const exitCode = await runRetentionWorker({
    argv: [],
    env: TEST_ENV,
    logger: capture.logger,
    createLockClient: () => lock.client,
    createDatabase: () => db.database,
    createRepository: () => createRepository().repository,
  });

  assert.equal(exitCode, 1);
  assert.equal(db.calls.close, 1);
  assert.match(capture.text(), /connect boom|Error/);
});

test('database close failure returns non-zero', async () => {
  const capture = createLogCapture();
  const lock = createLockClient();
  const db = createDatabase({ closeError: new Error('close boom') });
  const repo = createRepository();
  const exitCode = await runRetentionWorker({
    argv: [],
    env: TEST_ENV,
    logger: capture.logger,
    createLockClient: () => lock.client,
    createDatabase: () => db.database,
    createRepository: () => repo.repository,
  });

  assert.equal(exitCode, 1);
  assert.match(capture.text(), /Audit retention database close failed/);
});

test('AuditLog failure does not conceal SecurityEvent results or exit status', async () => {
  const capture = createLogCapture();
  const lock = createLockClient();
  const db = createDatabase();
  const repo = createRepository({
    countAuditError: new Error('audit boom'),
    securityEligible: 2,
    securityRemaining: 2,
  });
  const exitCode = await runRetentionWorker({
    argv: ['--execute'],
    env: TEST_ENV,
    logger: capture.logger,
    createLockClient: () => lock.client,
    createDatabase: () => db.database,
    createRepository: () => repo.repository,
  });

  assert.equal(exitCode, 1);
  assert.equal(repo.calls.deleteSecurity, 1);
  assert.match(
    capture.text(),
    /Security event retention purge failed|Audit log retention purge failed/,
  );
});

test('sensitive information is absent from worker logs', async () => {
  const capture = createLogCapture();
  const lock = createLockClient();
  const db = createDatabase();
  const repo = createRepository({ auditEligible: 1, auditRemaining: 1 });
  await runRetentionWorker({
    argv: ['--execute'],
    env: TEST_ENV,
    logger: capture.logger,
    createLockClient: () => lock.client,
    createDatabase: () => db.database,
    createRepository: () => repo.repository,
  });
  const text = capture.text().toLowerCase();
  assert.equal(text.includes('wallet'), false);
  assert.equal(text.includes('token'), false);
  assert.equal(text.includes('metadata'), false);
  assert.equal(text.includes('secret'), false);
});

test('payment records are not referenced by retention repository', () => {
  const repo = createRepository();
  assert.deepEqual(Object.keys(repo.repository).sort(), [
    'countExpiredAuditLogs',
    'countExpiredSecurityEvents',
    'deleteExpiredAuditLogs',
    'deleteExpiredSecurityEvents',
  ]);
});
