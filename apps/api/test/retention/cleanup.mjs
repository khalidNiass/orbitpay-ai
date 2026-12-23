// Drops the dedicated retention test schema and everything in it.
//
// Destructive step, limited to the approved test schema name. Run only after
// the owner authorises cleanup:
//   npm run retention:test:cleanup
//
// Guards, in order:
//   1. RETENTION_TEST_SCHEMA must be present.
//   2. The name must match orbitpay_retention_test_[a-z0-9_].
//   3. `public`, production names and PostgreSQL system schemas are refused.
//   4. The name is quoted before use, and only that exact schema is dropped.

import {
  assertRetentionTestSchemaName,
  connect,
  fail,
  isRetentionTestSchemaName,
  printReport,
  quoteSchemaIdentifier,
  readDatasource,
  readState,
  removeState,
} from './lib.mjs';

async function main() {
  const datasource = readDatasource();
  const schema = assertRetentionTestSchemaName(datasource.schema);
  if (!isRetentionTestSchemaName(schema) || schema === 'public') {
    fail('Refusing to drop a schema outside the approved test naming pattern.');
  }

  const client = await connect(datasource);

  try {
    const existing = await client.query('SELECT to_regnamespace($1) IS NOT NULL AS exists', [
      schema,
    ]);
    if (!existing.rows[0].exists) {
      printReport({ schema, dropped: false, reason: 'schema does not exist' });
      return;
    }
    await client.query(`DROP SCHEMA ${quoteSchemaIdentifier(schema)} CASCADE`);
    const after = await client.query('SELECT to_regnamespace($1) IS NOT NULL AS exists', [schema]);
    if (after.rows[0].exists) fail('Schema still exists after the drop statement.');
    printReport({ schema, dropped: true });
  } finally {
    await client.end();
  }

  // Remove the local state file only when it belongs to the dropped schema.
  try {
    if (readState().schema === schema) removeState();
  } catch {
    // No readable state file: nothing to remove.
  }
}

main().catch((error) => {
  process.stderr.write(
    `Retention cleanup failed: ${error instanceof Error ? error.message : 'Error'}\n`,
  );
  process.exitCode = 1;
});
