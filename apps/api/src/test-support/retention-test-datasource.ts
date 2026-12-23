import { buildCliDatabaseUrl } from '../lib/prisma-cli-tls.ts';
import {
  assertRetentionTestDatabaseUrl,
  assertRetentionTestSchemaName,
} from './retention-test-schema.ts';

export interface RetentionTestDatasource {
  /** Validated test schema name. Never `public`, never a production name. */
  readonly schema: string;
  /** URL used by the test-only Prisma client and the pg lock client. */
  readonly databaseUrl: string;
  /** URL used by `prisma migrate deploy --config prisma.retention-test.config.ts`. */
  readonly cliUrl: string;
}

// Builds the test-only datasource from the environment.
//
// `?schema=` moves the Prisma migration CLI into the test schema. The runtime
// query path ignores URL parameters, so the test client passes the schema to
// the driver adapter explicitly (see ./retention-test-database.ts).
export function resolveRetentionTestDatasource(
  env: Record<string, string | undefined> = process.env,
): RetentionTestDatasource {
  const schema = assertRetentionTestSchemaName(env['RETENTION_TEST_SCHEMA']);
  const databaseUrl = assertRetentionTestDatabaseUrl(env['RETENTION_TEST_DATABASE_URL']);

  const url = new URL(databaseUrl);
  const urlSchema = url.searchParams.get('schema');
  if (urlSchema !== null && urlSchema !== '' && urlSchema !== schema) {
    throw new Error(
      'RETENTION_TEST_DATABASE_URL schema parameter does not match RETENTION_TEST_SCHEMA.',
    );
  }
  url.searchParams.set('schema', schema);

  // Reuses the same strict TLS parameters as the production Prisma config.
  const cliUrl = buildCliDatabaseUrl(url.toString(), env);
  if (cliUrl === undefined) {
    throw new Error('Could not build the retention test datasource URL.');
  }

  return Object.freeze({ schema, databaseUrl, cliUrl });
}
