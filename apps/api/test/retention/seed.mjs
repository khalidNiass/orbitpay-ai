// Seeds controlled fixtures into the retention test schema.
//
// Mutating step. Run only after the owner authorises database changes, after
// migrations and before any worker run:
//   npm run retention:test:seed
//
// Every timestamp is derived from the frozen test clock
// (RETENTION_TEST_NOW, default DEFAULT_RETENTION_TEST_NOW), so the retention
// cutoff is identical in the seed, the worker run and the verification.
//
// Fixture layout, relative to the cutoff (one UTC year before "now"):
//   audit_logs          1200 rows at cutoff - 1 day   (must be deleted)
//                          1 row  at cutoff - 1 ms    (must be deleted)
//                          3 rows at cutoff, +1 ms, +1 day (must be kept)
//   security_events        2 rows older than cutoff   (must be deleted)
//                          3 rows at cutoff and later (must be kept)
//   payment_events         2 rows older than cutoff   (must be kept)
//   payment_intents        1 row  older than cutoff   (must be kept)
//   transaction_records    1 row  older than cutoff   (must be kept)
//   transaction_verifications 1 row older than cutoff (must be kept)

import {
  assertRetentionTestSchemaName,
  calculateRetentionCutoff,
  connect,
  fail,
  printReport,
  quoteSchemaIdentifier,
  readDatasource,
  readPublicCounts,
  resolveRetentionTestNow,
  TEST_SCHEMA_TABLES,
  writeState,
} from './lib.mjs';

const IDS = {
  user: '11111111-1111-4111-8111-111111111111',
  paymentIntent: '22222222-2222-4222-8222-222222222222',
  paymentEvents: ['33333333-3333-4333-8333-333333333331', '33333333-3333-4333-8333-333333333332'],
  transactionRecord: '44444444-4444-4444-8444-444444444444',
  transactionVerification: '55555555-5555-4555-8555-555555555555',
  auditBeforeCutoff: '66666666-6666-4666-8666-666666666661',
  auditAtCutoff: '66666666-6666-4666-8666-666666666662',
  auditAfterCutoff: '66666666-6666-4666-8666-666666666663',
  auditRecent: '66666666-6666-4666-8666-666666666664',
  securityBefore: ['77777777-7777-4777-8777-777777777771', '77777777-7777-4777-8777-777777777772'],
  securityKept: [
    '77777777-7777-4777-8777-777777777773',
    '77777777-7777-4777-8777-777777777774',
    '77777777-7777-4777-8777-777777777775',
  ],
};

const ADDRESS = `G${'A'.repeat(55)}`;
const TX_HASH = 'f'.repeat(64);
const PAYLOAD_HASH = 'a'.repeat(64);
const IDEMPOTENCY_KEY = '88888888-8888-4888-8888-888888888888';

export const EXPECTED_SEED = {
  auditLogsTotal: 1204,
  auditLogsEligible: 1201,
  securityEventsTotal: 5,
  securityEventsEligible: 2,
  paymentEvents: 2,
  paymentIntents: 1,
  transactionRecords: 1,
  transactionVerifications: 1,
};

const MS = 1;

async function main() {
  const datasource = readDatasource();
  const schema = assertRetentionTestSchemaName(datasource.schema);
  const s = quoteSchemaIdentifier(schema);
  const now = resolveRetentionTestNow();
  const cutoff = calculateRetentionCutoff(now);
  const old = new Date(cutoff.getTime() - 24 * 60 * 60 * 1000);
  const oldIso = old.toISOString();
  const cutoffIso = cutoff.toISOString();
  const beforeIso = new Date(cutoff.getTime() - MS).toISOString();
  const afterIso = new Date(cutoff.getTime() + MS).toISOString();
  const recentIso = new Date(cutoff.getTime() + 24 * 60 * 60 * 1000).toISOString();

  const client = await connect(datasource);

  try {
    const tables = await client.query(
      'SELECT table_name FROM information_schema.tables WHERE table_schema = $1 AND table_name = ANY($2::text[])',
      [schema, TEST_SCHEMA_TABLES],
    );
    if (tables.rows.length !== TEST_SCHEMA_TABLES.length) {
      fail('Test schema is not fully migrated. Run the migrate step first.');
    }

    const existing = await client.query(`SELECT count(*)::int AS count FROM ${s}.audit_logs`);
    if (existing.rows[0].count !== 0) {
      fail('Test schema already contains fixtures. Run cleanup and create the schema again.');
    }

    const publicCounts = await readPublicCounts(client);

    await client.query('BEGIN');
    try {
      await client.query(
        `INSERT INTO ${s}.users (id, display_name, created_at, updated_at, status)
         VALUES ($1, $2, $3, $3, 'ACTIVE')`,
        [IDS.user, 'Retention Verification User', oldIso],
      );

      await client.query(
        `INSERT INTO ${s}.payment_intents
           (id, user_id, network, source_address, recipient_address, asset_code, amount,
            idempotency_key, payload_hash, status, source, created_at, updated_at)
         VALUES ($1, $2, 'TESTNET', $3, $4, 'XLM', '25.0000000', $5, $6, 'SUCCESSFUL', 'AI', $7, $7)`,
        [IDS.paymentIntent, IDS.user, ADDRESS, ADDRESS, IDEMPOTENCY_KEY, PAYLOAD_HASH, oldIso],
      );

      await client.query(
        `INSERT INTO ${s}.payment_events
           (id, payment_intent_id, from_status, to_status, actor, metadata, created_at)
         VALUES ($1, $2, NULL, 'PREPARED', 'SYSTEM', '{}', $3),
                ($4, $2, 'PREPARED', 'SUCCESSFUL', 'NETWORK', '{}', $3)`,
        [IDS.paymentEvents[0], IDS.paymentIntent, oldIso, IDS.paymentEvents[1]],
      );

      await client.query(
        `INSERT INTO ${s}.transaction_records
           (id, user_id, wallet_address, network, tx_hash, ledger, direction, asset_code, amount,
            status, source, is_orbitpay_ai, payment_intent_id, operation_index, occurred_at, created_at)
         VALUES ($1, $2, $3, 'TESTNET', $4, 123456, 'SENT', 'XLM', '25.0000000',
                 'SUCCESSFUL', 'ORBITPAY_AI', true, $5, 0, $6, $6)`,
        [IDS.transactionRecord, IDS.user, ADDRESS, TX_HASH, IDS.paymentIntent, oldIso],
      );

      await client.query(
        `INSERT INTO ${s}.transaction_verifications
           (id, transaction_record_id, payment_intent_id, verified_at, ledger, horizon_result,
            checks_passed, outcome)
         VALUES ($1, $2, $3, $4, 123456, '{}', '{}', 'VERIFIED_SUCCESS')`,
        [IDS.transactionVerification, IDS.transactionRecord, IDS.paymentIntent, oldIso],
      );

      await client.query(
        `INSERT INTO ${s}.audit_logs (id, actor, action, entity_type, created_at)
         SELECT gen_random_uuid(), 'SYSTEM', 'retention.test', 'retention', $1::timestamptz
           FROM generate_series(1, 1200)`,
        [oldIso],
      );

      await client.query(
        `INSERT INTO ${s}.audit_logs (id, actor, action, entity_type, created_at)
         VALUES ($1, 'SYSTEM', 'retention.test', 'retention', $2),
                ($3, 'SYSTEM', 'retention.test', 'retention', $4),
                ($5, 'SYSTEM', 'retention.test', 'retention', $6),
                ($7, 'SYSTEM', 'retention.test', 'retention', $8)`,
        [
          IDS.auditBeforeCutoff,
          beforeIso,
          IDS.auditAtCutoff,
          cutoffIso,
          IDS.auditAfterCutoff,
          afterIso,
          IDS.auditRecent,
          recentIso,
        ],
      );

      await client.query(
        `INSERT INTO ${s}.security_events (id, type, severity, message, metadata, created_at)
         VALUES ($1, 'retention.test', 'INFO', 'Retention fixture', '{}', $3),
                ($2, 'retention.test', 'INFO', 'Retention fixture', '{}', $3),
                ($4, 'retention.test', 'INFO', 'Retention fixture', '{}', $6),
                ($5, 'retention.test', 'INFO', 'Retention fixture', '{}', $7),
                ($8, 'retention.test', 'INFO', 'Retention fixture', '{}', $9)`,
        [
          IDS.securityBefore[0],
          IDS.securityBefore[1],
          oldIso,
          IDS.securityKept[0],
          IDS.securityKept[1],
          cutoffIso,
          afterIso,
          IDS.securityKept[2],
          recentIso,
        ],
      );

      const auditCount = await client.query(`SELECT count(*)::int AS count FROM ${s}.audit_logs`);
      const securityCount = await client.query(
        `SELECT count(*)::int AS count FROM ${s}.security_events`,
      );
      if (
        auditCount.rows[0].count !== EXPECTED_SEED.auditLogsTotal ||
        securityCount.rows[0].count !== EXPECTED_SEED.securityEventsTotal
      ) {
        fail('Seeded row counts do not match the expected fixture layout.');
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }

    const state = {
      schema,
      now: now.toISOString(),
      cutoff: cutoffIso,
      seededAt: new Date().toISOString(),
      expected: EXPECTED_SEED,
      ids: IDS,
      publicCounts,
    };
    writeState(state);

    printReport({
      seededSchema: schema,
      cutoff: cutoffIso,
      auditLogs: EXPECTED_SEED.auditLogsTotal,
      auditLogsEligible: EXPECTED_SEED.auditLogsEligible,
      securityEvents: EXPECTED_SEED.securityEventsTotal,
      securityEventsEligible: EXPECTED_SEED.securityEventsEligible,
      preservedRecords: {
        paymentEvents: EXPECTED_SEED.paymentEvents,
        paymentIntents: EXPECTED_SEED.paymentIntents,
        transactionRecords: EXPECTED_SEED.transactionRecords,
        transactionVerifications: EXPECTED_SEED.transactionVerifications,
      },
      publicRowCounts: publicCounts,
    });
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  process.stderr.write(
    `Retention seed failed: ${error instanceof Error ? error.message : 'Error'}\n`,
  );
  process.exitCode = 1;
});
