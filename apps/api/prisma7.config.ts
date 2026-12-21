import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'prisma/config';

// Prisma CLI runs from apps/api. Load the ignored local .env if present.
// The API runtime itself still reads only the process environment.
const localEnv = fileURLToPath(new URL('.env', import.meta.url));
if (existsSync(localEnv)) loadEnvFile(localEnv);

// The Prisma schema engine uses its own TLS parameter names. Require TLS
// (`sslmode=require`), require full certificate and hostname verification
// (`sslaccept=strict`), and trust the same Supabase CA certificate as the API
// runtime. Render delivers it as a Secret File and sets DATABASE_CA_CERT_PATH;
// local development falls back to the git-ignored local certificate.
const localCaCertificatePath = fileURLToPath(new URL('certs/prod-ca-2021.crt', import.meta.url));

export interface CliCaCertificateOptions {
  readonly path: string;
  readonly configured: boolean;
}

export function resolveCliCaCertificateOptions(
  env: Record<string, string | undefined> = process.env,
): CliCaCertificateOptions {
  const configuredPath = env['DATABASE_CA_CERT_PATH'];
  if (configuredPath !== undefined && configuredPath !== '') {
    return { path: configuredPath, configured: true };
  }
  return { path: localCaCertificatePath, configured: false };
}

export function buildCliDatabaseUrl(
  rawUrl: string | undefined,
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  if (rawUrl === undefined) return undefined;
  try {
    const url = new URL(rawUrl);
    url.searchParams.set('sslmode', 'require');
    url.searchParams.set('sslaccept', 'strict');
    url.searchParams.delete('uselibpqcompat');
    const ca = resolveCliCaCertificateOptions(env);
    // A configured path is always included, even when the file is missing at
    // config evaluation time. `prisma generate` still works, while `migrate
    // deploy` fails closed during the TLS connection instead of using the
    // system CA store or disabling verification.
    if (ca.configured || existsSync(ca.path)) {
      url.searchParams.set('sslcert', ca.path);
    } else {
      url.searchParams.delete('sslcert');
    }
    return url.toString();
  } catch {
    return rawUrl;
  }
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: buildCliDatabaseUrl(process.env['DATABASE_URL']),
  },
});
