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
// (`sslaccept=strict`), and trust the local Supabase CA certificate explicitly.
const caCertificatePath = fileURLToPath(new URL('certs/prod-ca-2021.crt', import.meta.url));

function buildCliDatabaseUrl(rawUrl: string | undefined): string | undefined {
  if (rawUrl === undefined) return undefined;
  try {
    const url = new URL(rawUrl);
    url.searchParams.set('sslmode', 'require');
    url.searchParams.set('sslaccept', 'strict');
    url.searchParams.delete('uselibpqcompat');
    if (existsSync(caCertificatePath)) {
      url.searchParams.set('sslcert', caCertificatePath);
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
