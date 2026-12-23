import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'prisma/config';
import { resolveRetentionTestDatasource } from './src/test-support/retention-test-datasource.ts';

// Test-only Prisma config for the isolated retention verification schema.
//
// Prisma 7 loads `prisma7.config.ts` and `prisma.config.ts` automatically; this
// file is not auto-discovered, so no existing command changes behaviour. Use it
// explicitly:
//   npx prisma migrate deploy --config prisma.retention-test.config.ts
//
// The datasource URL comes from RETENTION_TEST_DATABASE_URL with `?schema=` set
// to RETENTION_TEST_SCHEMA. The resolver refuses `public`, production names and
// any name outside the approved test pattern, so a mistaken environment fails
// closed before the CLI connects.
const localEnv = fileURLToPath(new URL('.env', import.meta.url));
if (existsSync(localEnv)) loadEnvFile(localEnv);

export const retentionTestDatasource = resolveRetentionTestDatasource(process.env);

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: retentionTestDatasource.cliUrl,
  },
});
