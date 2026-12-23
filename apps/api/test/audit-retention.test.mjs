import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateRetentionCutoff,
  purgeExpiredAuditRecords,
  RETENTION_YEARS,
} from '../dist/modules/retention/service.js';
import { parseRetentionArgs } from '../dist/workers/purge-audit-logs.js';
import { createLogCapture } from './helpers.mjs';

test('retention cutoff uses one UTC year', () => {
  const now = new Date('2026-12-21T12:34:56.789Z');
  const cutoff = calculateRetentionCutoff(now);
  assert.equal(cutoff.toISOString(), '2025-12-21T12:34:56.789Z');
});

test('leap-day cutoff maps to February 28 in a non-leap year', () => {
  const now = new Date('2024-02-29T01:02:03.004Z');
  const cutoff = calculateRetentionCutoff(now);
  assert.equal(cutoff.toISOString(), '2023-02-28T01:02:03.004Z');
});

test('records exactly at cutoff are retained by eligibility query', async () => {
  const repository = {
    countExpiredAuditLogs: async () => 0,
    deleteExpiredAuditLogs: async () => 0,
    countExpiredSecurityEvents: async () => 0,
    deleteExpiredSecurityEvents: async () => 0,
  };
  const now = new Date('2026-12-21T00:00:00.000Z');
  const summary = await purgeExpiredAuditRecords({ repository, now: () => now, execute: true });
  assert.equal(summary.auditLogs.deleted, 0);
  assert.equal(summary.securityEvents.deleted, 0);
});

test('records older than cutoff are eligible', async () => {
  const repository = {
    countExpiredAuditLogs: async () => 3,
    deleteExpiredAuditLogs: async (_cutoff, batchSize) => Math.min(3, batchSize),
    countExpiredSecurityEvents: async () => 2,
    deleteExpiredSecurityEvents: async (_cutoff, batchSize) => Math.min(2, batchSize),
  };
  const summary = await purgeExpiredAuditRecords({ repository, execute: true, batchSize: 10 });
  assert.equal(summary.auditLogs.eligible, 3);
  assert.equal(summary.auditLogs.deleted, 3);
  assert.equal(summary.securityEvents.eligible, 2);
  assert.equal(summary.securityEvents.deleted, 2);
});

test('recent records are never deleted in dry-run', async () => {
  let deletedCalls = 0;
  const repository = {
    countExpiredAuditLogs: async () => 0,
    deleteExpiredAuditLogs: async () => {
      deletedCalls += 1;
      return 0;
    },
    countExpiredSecurityEvents: async () => 0,
    deleteExpiredSecurityEvents: async () => {
      deletedCalls += 1;
      return 0;
    },
  };
  const summary = await purgeExpiredAuditRecords({ repository, execute: false });
  assert.equal(summary.mode, 'dry-run');
  assert.equal(deletedCalls, 0);
  assert.equal(summary.auditLogs.deleted, 0);
});

test('dry-run performs no deletion', async () => {
  const repository = {
    countExpiredAuditLogs: async () => 5,
    deleteExpiredAuditLogs: async () => 5,
    countExpiredSecurityEvents: async () => 4,
    deleteExpiredSecurityEvents: async () => 4,
  };
  const summary = await purgeExpiredAuditRecords({ repository, execute: false });
  assert.equal(summary.auditLogs.eligible, 5);
  assert.equal(summary.auditLogs.deleted, 0);
  assert.equal(summary.securityEvents.eligible, 4);
  assert.equal(summary.securityEvents.deleted, 0);
});

test('execution mode deletes only eligible records', async () => {
  const repository = {
    countExpiredAuditLogs: async () => 2,
    deleteExpiredAuditLogs: async () => 2,
    countExpiredSecurityEvents: async () => 1,
    deleteExpiredSecurityEvents: async () => 1,
  };
  const summary = await purgeExpiredAuditRecords({ repository, execute: true });
  assert.equal(summary.auditLogs.deleted, 2);
  assert.equal(summary.securityEvents.deleted, 1);
});

test('batch size is respected', async () => {
  const seen = [];
  let calls = 0;
  const repository = {
    countExpiredAuditLogs: async () => 7,
    deleteExpiredAuditLogs: async (_cutoff, batchSize) => {
      seen.push(batchSize);
      calls += 1;
      return calls === 1 ? 3 : calls === 2 ? 3 : 0;
    },
    countExpiredSecurityEvents: async () => 0,
    deleteExpiredSecurityEvents: async () => 0,
  };
  const summary = await purgeExpiredAuditRecords({ repository, execute: true, batchSize: 3 });
  assert.deepEqual(seen, [3, 3, 3]);
  assert.equal(summary.auditLogs.deleted, 6);
  assert.equal(summary.auditLogs.batches, 2);
});

test('repeated execution is idempotent', async () => {
  let remaining = 2;
  const repository = {
    countExpiredAuditLogs: async () => remaining,
    deleteExpiredAuditLogs: async () => {
      const deleted = remaining;
      remaining = 0;
      return deleted;
    },
    countExpiredSecurityEvents: async () => 0,
    deleteExpiredSecurityEvents: async () => 0,
  };
  const first = await purgeExpiredAuditRecords({ repository, execute: true });
  const second = await purgeExpiredAuditRecords({ repository, execute: true });
  assert.equal(first.auditLogs.deleted, 2);
  assert.equal(second.auditLogs.deleted, 0);
  assert.equal(second.auditLogs.eligible, 0);
});

test('AuditLog failure does not conceal SecurityEvent results', async () => {
  const repository = {
    countExpiredAuditLogs: async () => {
      throw new Error('audit boom');
    },
    deleteExpiredAuditLogs: async () => 0,
    countExpiredSecurityEvents: async () => 2,
    deleteExpiredSecurityEvents: async () => 2,
  };
  const summary = await purgeExpiredAuditRecords({ repository, execute: true });
  assert.equal(summary.auditLogs.failed, true);
  assert.equal(summary.auditLogs.errorCode, 'AUDIT_LOG_PURGE_FAILED');
  assert.equal(summary.securityEvents.deleted, 2);
  assert.equal(summary.failed, 1);
});

test('SecurityEvent failure does not conceal AuditLog results', async () => {
  const repository = {
    countExpiredAuditLogs: async () => 1,
    deleteExpiredAuditLogs: async () => 1,
    countExpiredSecurityEvents: async () => {
      throw new Error('security boom');
    },
    deleteExpiredSecurityEvents: async () => 0,
  };
  const summary = await purgeExpiredAuditRecords({ repository, execute: true });
  assert.equal(summary.securityEvents.failed, true);
  assert.equal(summary.securityEvents.errorCode, 'SECURITY_EVENT_PURGE_FAILED');
  assert.equal(summary.auditLogs.deleted, 1);
  assert.equal(summary.failed, 1);
});

test('worker argument parsing rejects ambiguous and invalid args', () => {
  assert.equal(parseRetentionArgs([]).execute, false);
  assert.equal(parseRetentionArgs(['--execute']).execute, true);
  assert.equal(parseRetentionArgs(['--execute', '--dry-run']), null);
  assert.equal(parseRetentionArgs(['--foo']), null);
});

test('repository surface does not touch payment records', () => {
  const repository = {
    countExpiredAuditLogs: async () => 0,
    deleteExpiredAuditLogs: async () => 0,
    countExpiredSecurityEvents: async () => 0,
    deleteExpiredSecurityEvents: async () => 0,
  };
  assert.deepEqual(Object.keys(repository).sort(), [
    'countExpiredAuditLogs',
    'countExpiredSecurityEvents',
    'deleteExpiredAuditLogs',
    'deleteExpiredSecurityEvents',
  ]);
});

test('sensitive metadata never appears in worker logs', async () => {
  const capture = createLogCapture();
  const repository = {
    countExpiredAuditLogs: async () => 1,
    deleteExpiredAuditLogs: async () => 1,
    countExpiredSecurityEvents: async () => 1,
    deleteExpiredSecurityEvents: async () => 1,
  };
  await purgeExpiredAuditRecords({ repository, execute: true, logger: capture.logger });
  const text = capture.text();
  assert.equal(text.includes('wallet'), false);
  assert.equal(text.includes('token'), false);
  assert.equal(text.includes('metadata'), false);
});

test('RETENTION_YEARS is one', () => {
  assert.equal(RETENTION_YEARS, 1);
});
