// Copy DATABASE_URL into RETENTION_TEST_DATABASE_URL without printing secrets.
// Verifies the Session Pooler on port 5432 and refuses otherwise.
import fs from 'node:fs';
import path from 'node:path';

const envPath = path.join(process.cwd(), 'apps', 'api', '.env');
const schema = 'orbitpay_retention_test_20261222';

const text = fs.readFileSync(envPath, 'utf8');
const read = (key) => {
  const match = new RegExp(`^\\s*${key}\\s*=\\s*(.*)$`, 'mu').exec(text);
  return match ? match[1].trim().replace(/^["']|["']$/gu, '') : undefined;
};

const databaseUrl = read('DATABASE_URL');
if (!databaseUrl) throw new Error('DATABASE_URL is missing.');

const parsed = new URL(databaseUrl);
if (!/^[a-z0-9-]+\.pooler\.supabase\.com$/iu.test(parsed.hostname)) {
  throw new Error('DATABASE_URL host is not a Supabase pooler host.');
}
if (parsed.port !== '5432') {
  throw new Error(`DATABASE_URL port is ${parsed.port || 'default'}, not 5432 (Session Pooler).`);
}
if (parsed.searchParams.get('schema')) {
  throw new Error('DATABASE_URL must not carry a schema parameter.');
}

const keep = text
  .split(/\r?\n/u)
  .filter((line) => !/^\s*RETENTION_TEST_(DATABASE_URL|SCHEMA)\s*=/u.test(line));

while (keep.length > 0 && keep[keep.length - 1].trim() === '') keep.pop();

keep.push(`RETENTION_TEST_DATABASE_URL=${databaseUrl}`, `RETENTION_TEST_SCHEMA=${schema}`, '');
fs.writeFileSync(envPath, keep.join('\n'), 'utf8');

console.log(
  JSON.stringify(
    {
      written: ['RETENTION_TEST_DATABASE_URL (copied from DATABASE_URL)', 'RETENTION_TEST_SCHEMA'],
      schema,
      port: parsed.port,
      database: parsed.pathname.slice(1),
      sslmode: parsed.searchParams.get('sslmode'),
      hostKind: 'supabase session pooler',
    },
    null,
    2,
  ),
);
