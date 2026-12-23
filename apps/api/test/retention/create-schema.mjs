// Creates the dedicated retention test schema.
//
// Mutating step. Run only after the owner authorises database changes:
//   npm run retention:test:create-schema
//
// The schema name must pass the approved test pattern, so this script cannot
// create or replace `public` or any production schema.

import {
  assertRetentionTestSchemaName,
  connect,
  printReport,
  quoteSchemaIdentifier,
  readDatasource,
} from './lib.mjs';

async function main() {
  const datasource = readDatasource();
  const schema = assertRetentionTestSchemaName(datasource.schema);
  const client = await connect(datasource);

  try {
    const existing = await client.query('SELECT to_regnamespace($1) IS NOT NULL AS exists', [
      schema,
    ]);
    if (existing.rows[0].exists) {
      throw new Error(`Schema ${schema} already exists. Run cleanup or choose a new schema name.`);
    }
    await client.query(`CREATE SCHEMA ${quoteSchemaIdentifier(schema)}`);
    printReport({ createdSchema: schema });
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  process.stderr.write(
    `Retention schema creation failed: ${error instanceof Error ? error.message : 'Error'}\n`,
  );
  process.exitCode = 1;
});
