import { X509Certificate } from 'node:crypto';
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
// is never served as a public asset. Render delivers the same certificate as a
// Secret File and sets DATABASE_CA_CERT_PATH. If the variable is unset and the
// local file is absent (for example on CI), TLS still uses the system CA store
// with full certificate and hostname verification.
const CA_CERTIFICATE_ENV = 'DATABASE_CA_CERT_PATH';
const DEFAULT_CA_CERTIFICATE_PATH = fileURLToPath(
  new URL('../../certs/prod-ca-2021.crt', import.meta.url),
);

export interface ResolvedCaCertificatePath {
  readonly path: string;
  readonly required: boolean;
}

export function resolveCaCertificatePath(
  env: Record<string, string | undefined> = process.env,
): ResolvedCaCertificatePath {
  const configuredPath = env[CA_CERTIFICATE_ENV];
  if (configuredPath !== undefined && configuredPath !== '') {
    return { path: configuredPath, required: true };
  }
  return { path: DEFAULT_CA_CERTIFICATE_PATH, required: false };
}

function loadCaCertificate(certificatePath: string, required: boolean): string | undefined {
  let pem: string;
  try {
    pem = readFileSync(certificatePath, 'utf8');
  } catch (error) {
    if (!required && (error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error('Database CA certificate is missing or unreadable.', { cause: error });
  }
  try {
    new X509Certificate(pem);
  } catch {
    throw new Error('Database CA certificate is not a valid PEM certificate.');
  }
  return pem;
}

export function buildPoolConfig(
  databaseUrl: string,
  certificatePath: string = DEFAULT_CA_CERTIFICATE_PATH,
  certificateRequired = false,
): PoolConfig {
  const parsed = new URL(databaseUrl);
  const ca = loadCaCertificate(certificatePath, certificateRequired);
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
  caCertificatePath?: string,
): DatabaseService {
  const resolved =
    caCertificatePath === undefined
      ? resolveCaCertificatePath()
      : { path: caCertificatePath, required: true };
  const adapter = new PrismaPg(buildPoolConfig(databaseUrl, resolved.path, resolved.required));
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
