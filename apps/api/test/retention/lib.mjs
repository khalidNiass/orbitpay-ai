// Shared helpers for the isolated retention verification scripts.
//
// These scripts are test-only. They never import production runtime modules that
// open a connection at import time, and they refuse every schema that is not an
// approved test schema.
//
// They import compiled output, so run `npm run build` in apps/api first.

import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import { buildPoolConfig, resolveCaCertificatePath } from '../../dist/lib/database.js';
import { calculateRetentionCutoff } from '../../dist/modules/retention/service.js';
import { resolveRetentionTestNow } from '../../dist/test-support/retention-test-clock.js';
import {
  assertPrismaTargetsSchema,
  createRetentionTestDatabase,
} from '../../dist/test-support/retention-test-database.js';
import { resolveRetentionTestDatasource } from '../../dist/test-support/retention-test-datasource.js';
import {
  RETENTION_TEST_SCHEMA_PATTERN,
  assertRetentionTestSchemaName,
  isRetentionTestSchemaName,
  quoteSchemaIdentifier,
} from '../../dist/test-support/retention-test-schema.js';

export {
  Client,
  assertPrismaTargetsSchema,
  buildPoolConfig,
  calculateRetentionCutoff,
  createRetentionTestDatabase,
  isRetentionTestSchemaName,
  quoteSchemaIdentifier,
  resolveCaCertificatePath,
  resolveRetentionTestDatasource,
  resolveRetentionTestNow,
  RETENTION_TEST_SCHEMA_PATTERN,
  assertRetentionTestSchemaName,
};

// Tables measured in the public schema. Read-only counts only.
export const PUBLIC_COUNT_TABLES = [
  'audit_logs',
  'security_events',
  'payment_events',
  'payment_intents',
  'transaction_records',
  'transaction_verifications',
];

// Tables that the migrations must create inside the test schema.
export const TEST_SCHEMA_TABLES = [...PUBLIC_COUNT_TABLES, 'users'];

export const STATE_PATH = fileURLToPath(new URL('.state.json', import.meta.url));

export function fail(message) {
  throw new Error(message);
}

export function readDatasource(env = process.env) {
  return resolveRetentionTestDatasource(env);
}

export async function connect(datasource, env = process.env) {
  const ca = resolveCaCertificatePath(env);
  const client = new Client(buildPoolConfig(datasource.databaseUrl, ca.path, ca.required));
  await client.connect();
  return client;
}

export async function readPublicCounts(client) {
  const counts = {};
  for (const table of PUBLIC_COUNT_TABLES) {
    try {
      const result = await client.query(`SELECT count(*)::text AS count FROM public."${table}"`);
      counts[table] = result.rows[0].count;
    } catch (error) {
      // 42P01 undefined_table: the table does not exist in this database.
      if (error?.code === '42P01') {
        counts[table] = 'missing';
        continue;
      }
      throw error;
    }
  }
  return counts;
}

export function readState() {
  if (!existsSync(STATE_PATH)) {
    fail('Missing verification state file. Run the seed script first.');
  }
  const state = JSON.parse(readFileSync(STATE_PATH, 'utf8'));
  if (typeof state.schema !== 'string' || !isRetentionTestSchemaName(state.schema)) {
    fail('Verification state file does not describe an approved test schema.');
  }
  return state;
}

export function writeState(state) {
  writeFileSync(STATE_PATH, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

export function removeState() {
  rmSync(STATE_PATH, { force: true });
}

export function cutoffFromState(state) {
  const cutoff = new Date(state.cutoff);
  if (Number.isNaN(cutoff.getTime())) fail('Verification state file has an invalid cutoff.');
  return cutoff;
}

export function parseStage(argv = process.argv.slice(2)) {
  let stage = 'purged';
  for (const arg of argv) {
    if (arg === '--stage=seeded') stage = 'seeded';
    else if (arg === '--stage=purged') stage = 'purged';
    else fail(`Unknown verification argument: ${arg}`);
  }
  return stage;
}

// Prints a compact JSON line without credentials, hosts or SQL.
export function printReport(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}
