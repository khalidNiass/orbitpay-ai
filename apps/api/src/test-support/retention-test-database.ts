import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.ts';
import { buildPoolConfig, resolveCaCertificatePath } from '../lib/database.ts';
import { assertRetentionTestSchemaName, quoteSchemaIdentifier } from './retention-test-schema.ts';

export interface RetentionTestDatabase {
  readonly schema: string;
  readonly client: PrismaClient;
  close(): Promise<void>;
}

// Test-only Prisma client factory.
//
// The production factory in ../lib/database.ts never passes a schema, so it
// always targets `public` (the schema on the connection's search_path). This
// factory is the only place that binds a client to another schema, through the
// driver adapter's `schema` option. It refuses any name that is not an approved
// test schema, and it is never imported by the API runtime or the worker.
export function createRetentionTestDatabase(
  databaseUrl: string,
  schema: string,
): RetentionTestDatabase {
  const name = assertRetentionTestSchemaName(schema);
  const ca = resolveCaCertificatePath();
  const adapter = new PrismaPg(buildPoolConfig(databaseUrl, ca.path, ca.required), {
    schema: name,
  });
  const client = new PrismaClient({ adapter });
  let closed = false;

  return {
    schema: name,
    client,
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      await client.$disconnect();
    },
  };
}

// Evidence that the client really reads and writes the test schema.
//
// The driver adapter does not change `search_path`; it reports the schema to the
// query engine, which then qualifies identifiers. A silent fallback to `public`
// would therefore be invisible until data was deleted from the wrong place. This
// check compares Prisma counts with explicit schema-qualified SQL. Both sides see
// the same rows only when Prisma targets the test schema.
export async function assertPrismaTargetsSchema(
  client: PrismaClient,
  schema: string,
): Promise<void> {
  const name = assertRetentionTestSchemaName(schema);
  const qualified = `${quoteSchemaIdentifier(name)}."audit_logs"`;

  const prismaCount = await client.auditLog.count({ where: { action: 'retention.test' } });
  const rawRows = await client.$queryRawUnsafe<{ count: number | string }[]>(
    `SELECT count(*) AS count FROM ${qualified} WHERE action = 'retention.test'`,
  );
  const rawCount = Number(rawRows[0]?.count ?? -1);

  if (rawCount < 0 || prismaCount !== rawCount) {
    throw new Error('Prisma client does not target the retention test schema.');
  }
}
