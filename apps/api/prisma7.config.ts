import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'prisma/config';
import { buildCliDatabaseUrl } from './src/lib/prisma-cli-tls.ts';

// Prisma CLI runs from apps/api. Load the ignored local .env if present.
// The API runtime itself still reads only the process environment.
const localEnv = fileURLToPath(new URL('.env', import.meta.url));
if (existsSync(localEnv)) loadEnvFile(localEnv);

// TLS helpers live in ./src/lib/prisma-cli-tls.ts so the test-schema config can
// reuse exactly the same behaviour. Re-exported here to keep the existing
// imports and tests of this module working.
export { buildCliDatabaseUrl, resolveCliCaCertificateOptions } from './src/lib/prisma-cli-tls.ts';
export type { CliCaCertificateOptions } from './src/lib/prisma-cli-tls.ts';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: buildCliDatabaseUrl(process.env['DATABASE_URL']),
  },
});
