// Read-only preflight for the isolated retention verification.
//
// This script only runs SELECT statements. It never creates, alters or drops
// anything, and it never prints credentials, hosts or connection strings.
//
// Run only after the owner authorises a database connection:
//   npm run retention:test:preflight

import {
  assertRetentionTestSchemaName,
  connect,
  printReport,
  readDatasource,
  readPublicCounts,
} from './lib.mjs';

async function main() {
  const datasource = readDatasource();
  const schema = assertRetentionTestSchemaName(datasource.schema);
  const client = await connect(datasource);

  try {
    const identity = await client.query(
      'SELECT current_database() AS database, current_user AS role_name',
    );
    const privilege = await client.query(
      "SELECT has_database_privilege(current_user, current_database(), 'CREATE') AS can_create_schema",
    );
    const testSchemas = await client.query(
      `SELECT nspname AS schema, pg_get_userbyid(nspowner) AS owner
         FROM pg_namespace
        WHERE nspname LIKE 'orbitpay_retention_test%'
        ORDER BY nspname`,
    );
    const target = await client.query('SELECT to_regnamespace($1) IS NOT NULL AS exists', [schema]);
    const publicCounts = await readPublicCounts(client);

    printReport({
      database: identity.rows[0].database,
      role: identity.rows[0].role_name,
      canCreateSchema: privilege.rows[0].can_create_schema,
      targetSchema: schema,
      targetSchemaExists: target.rows[0].exists,
      existingTestSchemas: testSchemas.rows,
      publicRowCounts: publicCounts,
    });
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  process.stderr.write(
    `Retention preflight failed: ${error instanceof Error ? error.message : 'Error'}\n`,
  );
  process.exitCode = 1;
});
