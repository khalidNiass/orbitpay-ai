import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import type { PoolConfig } from 'pg';
import { PrismaClient } from '../generated/prisma/client.ts';
import type { DatabaseStatus } from './readiness.ts';
import { withTimeout } from './readiness.ts';

export interface DatabaseService {
  readonly client: PrismaClient;
  check(): Promise<DatabaseStatus>;
  close(): Promise<void>;
}

// Local CA for the Supabase Session Pooler. The certificate is git-ignored and
// is never served as a public asset. If it is absent (for example on CI), TLS
// still uses the system CA store with full certificate and hostname verification.
const DEFAULT_CA_CERTIFICATE_PATH = fileURLToPath(
  new URL('../../certs/prod-ca-2021.crt', import.meta.url),
);

function loadCaCertificate(certificatePath: string): string | undefined {
  try {
    return readFileSync(certificatePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function buildPoolConfig(databaseUrl: string, certificatePath: string): PoolConfig {
  const parsed = new URL(databaseUrl);
  const ca = loadCaCertificate(certificatePath);
  return {
    host: parsed.hostname,
    port: parsed.port === '' ? 5432 : Number(parsed.port),
    database: decodeURIComponent(parsed.pathname.slice(1)),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    // Preserve TLS encryption and full verification (certificate chain and hostname).
    ssl: ca === undefined ? true : { ca, rejectUnauthorized: true },
    max: 5,
    connectionTimeoutMillis: 2000,
    idleTimeoutMillis: 30000,
  };
}

export function createDatabaseService(
  databaseUrl: string,
  caCertificatePath: string = DEFAULT_CA_CERTIFICATE_PATH,
): DatabaseService {
  const adapter = new PrismaPg(buildPoolConfig(databaseUrl, caCertificatePath));
  const client = new PrismaClient({ adapter });
  let closed = false;

  return {
    client,
    async check(): Promise<DatabaseStatus> {
      try {
        await withTimeout(client.$queryRaw`SELECT 1`, 2500);
        return 'ok';
      } catch {
        return 'unavailable';
      }
    },
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      await client.$disconnect();
    },
  };
}
