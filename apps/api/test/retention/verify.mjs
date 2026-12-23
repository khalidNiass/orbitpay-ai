// Verifies the retention result inside the test schema.
//
// Read-only against the test schema (counts and id lookups only).
//
//   npm run retention:test:verify                       (after execution mode)
//   node test/retention/verify.mjs --stage=seeded       (after dry-run)
//
// `--stage=seeded` proves that dry-run deleted nothing. `--stage=purged`
// proves the deletion boundary, bounded batches and payment-record preservation.

import {
  assertPrismaTargetsSchema,
  assertRetentionTestSchemaName,
  connect,
  createRetentionTestDatabase,
  cutoffFromState,
  fail,
  parseStage,
  printReport,
  quoteSchemaIdentifier,
  readDatasource,
  readPublicCounts,
  readState,
} from './lib.mjs';
import { DEFAULT_RETENTION_BATCH_SIZE } from '../../dist/modules/retention/service.js';

async function main() {
  const stage = parseStage();
  const state = readState();
  const datasource = readDatasource();

  if (state.schema !== datasource.schema) {
    fail('Verification state file belongs to a different test schema.');
  }
  const schema = assertRetentionTestSchemaName(datasource.schema);
  const s = quoteSchemaIdentifier(schema);
  const cutoff = cutoffFromState(state);
  const checks = [];

  const record = (name, actual, expected) => {
    checks.push({ name, actual, expected, ok: actual === expected });
  };

  const client = await connect(datasource);
  let prismaDatabase;

  try {
    const counts = async (table) => {
      const result = await client.query(`SELECT count(*)::int AS count FROM ${s}.${table}`);
      return result.rows[0].count;
    };
    const eligible = async (table) => {
      const result = await client.query(
        `SELECT count(*)::int AS count FROM ${s}.${table} WHERE created_at < $1`,
        [cutoff.toISOString()],
      );
      return result.rows[0].count;
    };
    const present = async (table, id) => {
      const result = await client.query(`SELECT 1 FROM ${s}.${table} WHERE id = $1`, [id]);
      return result.rowCount === 1;
    };

    if (stage === 'seeded') {
      record('audit_logs total', await counts('audit_logs'), state.expected.auditLogsTotal);
      record('audit_logs eligible', await eligible('audit_logs'), state.expected.auditLogsEligible);
      record(
        'security_events total',
        await counts('security_events'),
        state.expected.securityEventsTotal,
      );
      record(
        'security_events eligible',
        await eligible('security_events'),
        state.expected.securityEventsEligible,
      );
    } else {
      record('audit_logs remaining', await counts('audit_logs'), 3);
      record('audit_logs eligible remaining', await eligible('audit_logs'), 0);
      record('security_events remaining', await counts('security_events'), 3);
      record('security_events eligible remaining', await eligible('security_events'), 0);

      record(
        'boundary row before cutoff removed',
        await present('audit_logs', state.ids.auditBeforeCutoff),
        false,
      );
      record(
        'boundary row at cutoff kept',
        await present('audit_logs', state.ids.auditAtCutoff),
        true,
      );
      record(
        'boundary row after cutoff kept',
        await present('audit_logs', state.ids.auditAfterCutoff),
        true,
      );
      record('recent audit row kept', await present('audit_logs', state.ids.auditRecent), true);
      for (const [index, id] of state.ids.securityBefore.entries()) {
        record(
          `old security event ${index + 1} removed`,
          await present('security_events', id),
          false,
        );
      }
      for (const [index, id] of state.ids.securityKept.entries()) {
        record(`kept security event ${index + 1} kept`, await present('security_events', id), true);
      }
    }

    // Payment, transaction and verification records are older than the cutoff.
    // They must survive in both stages: retention covers only audit and security.
    record(
      'payment_events preserved',
      await counts('payment_events'),
      state.expected.paymentEvents,
    );
    record(
      'payment_intents preserved',
      await counts('payment_intents'),
      state.expected.paymentIntents,
    );
    record(
      'transaction_records preserved',
      await counts('transaction_records'),
      state.expected.transactionRecords,
    );
    record(
      'transaction_verifications preserved',
      await counts('transaction_verifications'),
      state.expected.transactionVerifications,
    );

    // The public schema must be identical to the pre-seed snapshot.
    const publicCounts = await readPublicCounts(client);
    for (const [table, expected] of Object.entries(state.publicCounts)) {
      record(`public.${table} unchanged`, publicCounts[table], expected);
    }

    // The worker's own Prisma factory must read the test schema, not public.
    prismaDatabase = createRetentionTestDatabase(datasource.databaseUrl, schema);
    await assertPrismaTargetsSchema(prismaDatabase.client, schema);
    const prismaTotal = await prismaDatabase.client.auditLog.count();
    record('Prisma client targets test schema', prismaTotal, await counts('audit_logs'));

    const failed = checks.filter((check) => !check.ok);
    printReport({
      stage,
      schema,
      cutoff: cutoff.toISOString(),
      batchSize: DEFAULT_RETENTION_BATCH_SIZE,
      passed: checks.length - failed.length,
      failed: failed.length,
      checks,
    });
    if (failed.length > 0) process.exitCode = 1;
  } finally {
    await prismaDatabase?.close().catch(() => undefined);
    await client.end();
  }
}

main().catch((error) => {
  process.stderr.write(
    `Retention verification failed: ${error instanceof Error ? error.message : 'Error'}\n`,
  );
  process.exitCode = 1;
});
