// Guards for the isolated retention verification schema.
//
// Retention verification runs inside the existing shared development database,
// so every step (migrations, seeding, worker runs, cleanup) must refuse to
// touch any schema other than a dedicated, clearly named test schema.
//
// The pattern is deliberately narrow: the schema name must start with
// `orbitpay_retention_test_` and continue with lowercase letters, digits or
// underscores only. This keeps quoted identifiers safe and makes an accidental
// `public` or production schema name impossible.

export const RETENTION_TEST_SCHEMA_PATTERN = /^orbitpay_retention_test_[a-z0-9_]{1,40}$/u;

const RESERVED_SCHEMA_NAMES: ReadonlySet<string> = new Set([
  'public',
  'production',
  'prod',
  'orbitpay',
  'orbitpay_production',
  'postgres',
  'information_schema',
  'pg_catalog',
  'pg_toast',
]);

export function isRetentionTestSchemaName(value: string): boolean {
  if (!RETENTION_TEST_SCHEMA_PATTERN.test(value)) return false;
  if (value.startsWith('pg_')) return false;
  return !RESERVED_SCHEMA_NAMES.has(value);
}

export function assertRetentionTestSchemaName(value: string | undefined): string {
  if (value === undefined || value === '') {
    throw new Error('RETENTION_TEST_SCHEMA is required.');
  }
  if (value === 'public') {
    throw new Error('Refusing to operate on the public schema.');
  }
  if (RESERVED_SCHEMA_NAMES.has(value)) {
    throw new Error('Refusing to operate on a reserved schema name.');
  }
  if (value.startsWith('pg_')) {
    throw new Error('Refusing to operate on a PostgreSQL system schema.');
  }
  if (!RETENTION_TEST_SCHEMA_PATTERN.test(value)) {
    throw new Error(
      'Schema name does not match the approved test pattern orbitpay_retention_test_[a-z0-9_].',
    );
  }
  return value;
}

// PostgreSQL connection URL policy for the test datasource: explicit
// credentials, a database name and required TLS. The same policy as the API
// runtime, so a plaintext test URL fails closed. Values are never echoed in
// error messages.
export function assertRetentionTestDatabaseUrl(value: string | undefined): string {
  if (value === undefined || value === '') {
    throw new Error('RETENTION_TEST_DATABASE_URL is required.');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('RETENTION_TEST_DATABASE_URL is not a valid URL.');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('RETENTION_TEST_DATABASE_URL must be a PostgreSQL URL.');
  }
  if (url.hostname === '' || url.username === '' || url.password === '') {
    throw new Error('RETENTION_TEST_DATABASE_URL must include a host and credentials.');
  }
  if (url.pathname.length <= 1) {
    throw new Error('RETENTION_TEST_DATABASE_URL must include a database name.');
  }
  if (url.searchParams.get('sslmode') !== 'require') {
    throw new Error('RETENTION_TEST_DATABASE_URL must set sslmode=require.');
  }
  return value;
}

// The name has already passed assertRetentionTestSchemaName, so it contains only
// [a-z0-9_]. Quote it anyway so every statement is explicit about its schema.
export function quoteSchemaIdentifier(value: string): string {
  assertRetentionTestSchemaName(value);
  return `"${value.replace(/"/gu, '""')}"`;
}
