import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatConfigErrors, parseConfig } from '../dist/config/env.js';
import { TEST_ENV } from './helpers.mjs';

const entrypoint = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'index.js');

test('minimal Phase 3.2 testnet configuration is accepted', () => {
  const parsed = parseConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: 'http://localhost:5173',
    STELLAR_NETWORK: 'testnet',
    DATABASE_URL:
      'postgresql://test_user:test_password@127.0.0.1:5432/orbitpay_test?sslmode=require',
    JWT_ACCESS_SECRET: TEST_ENV.JWT_ACCESS_SECRET,
    JWT_REFRESH_SECRET: TEST_ENV.JWT_REFRESH_SECRET,
  });

  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.config.nodeEnv, 'test');
  assert.equal(parsed.config.port, 4000);
  assert.equal(parsed.config.appOrigin, 'http://localhost:5173');
  assert.equal(parsed.config.stellarNetwork, 'testnet');
  assert.equal(parsed.config.mainnetApproved, false);
  assert.equal(parsed.config.logLevel, 'info');
  assert.equal(parsed.config.redis, undefined);
});

test('AI provider credentials and configuration are not required at API startup', () => {
  const parsed = parseConfig({ ...TEST_ENV });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.config.nodeEnv, 'test');
});

test('Stellar integration credentials are not required at API startup', () => {
  const parsed = parseConfig({
    ...TEST_ENV,
    STELLAR_NETWORK: 'testnet',
  });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.config.stellarNetwork, 'testnet');
  assert.equal(parsed.config.mainnetApproved, false);
});

test('missing required configuration reports variable names and missing reasons', () => {
  const parsed = parseConfig({});
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;

  assert.deepEqual(
    parsed.errors.map(({ variable, reason }) => ({ variable, reason })),
    [
      { variable: 'NODE_ENV', reason: 'missing' },
      { variable: 'APP_ORIGIN', reason: 'missing' },
      { variable: 'STELLAR_NETWORK', reason: 'missing' },
      { variable: 'DATABASE_URL', reason: 'missing' },
      { variable: 'JWT_ACCESS_SECRET', reason: 'missing' },
      { variable: 'JWT_REFRESH_SECRET', reason: 'missing' },
    ],
  );
});

test('invalid Phase 3.1 configuration is rejected without revealing values', () => {
  const parsed = parseConfig({
    NODE_ENV: 'staging-marker',
    PORT: 'secret-port-marker',
    APP_ORIGIN: 'not-a-url-marker',
    LOG_LEVEL: 'debug-marker',
    STELLAR_NETWORK: 'futurenet-marker',
    DATABASE_URL: TEST_ENV.DATABASE_URL,
    JWT_ACCESS_SECRET: TEST_ENV.JWT_ACCESS_SECRET,
    JWT_REFRESH_SECRET: TEST_ENV.JWT_REFRESH_SECRET,
  });

  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  const formatted = formatConfigErrors(parsed.errors);
  assert.deepEqual(parsed.errors.map(({ variable }) => variable).sort(), [
    'APP_ORIGIN',
    'LOG_LEVEL',
    'NODE_ENV',
    'PORT',
    'STELLAR_NETWORK',
  ]);
  for (const marker of [
    'staging-marker',
    'secret-port-marker',
    'not-a-url-marker',
    'debug-marker',
    'futurenet-marker',
  ]) {
    assert.equal(formatted.includes(marker), false);
  }
  assert.match(formatted, /PORT \(invalid\)/);
  assert.match(formatted, /APP_ORIGIN \(invalid\)/);
});

test('port and log level accept only documented values', () => {
  for (const port of ['0', '65536', '-1', '4000.5', ' 4000', '4000 ', 'abc']) {
    const parsed = parseConfig({ ...TEST_ENV, PORT: port });
    assert.equal(parsed.ok, false, `PORT should reject ${port}`);
  }

  for (const level of ['info', 'warn', 'error']) {
    const parsed = parseConfig({ ...TEST_ENV, LOG_LEVEL: level });
    assert.equal(parsed.ok, true, `LOG_LEVEL should accept ${level}`);
  }
  for (const level of ['debug', 'trace', 'verbose', 'silent', '']) {
    const parsed = parseConfig({ ...TEST_ENV, LOG_LEVEL: level });
    if (level === '') assert.equal(parsed.ok, true);
    else assert.equal(parsed.ok, false, `LOG_LEVEL should reject ${level}`);
  }
});

test('APP_ORIGIN must be an exact origin and HTTPS in production', () => {
  for (const origin of [
    'http://localhost:5173/path',
    'http://localhost:5173/',
    'http://user:password@localhost:5173',
    'http://localhost:5173?query=value',
    'javascript:alert(1)',
    'not-a-url',
  ]) {
    const parsed = parseConfig({ ...TEST_ENV, APP_ORIGIN: origin });
    assert.equal(parsed.ok, false, `APP_ORIGIN should reject ${origin}`);
  }

  const productionHttp = parseConfig({
    ...TEST_ENV,
    NODE_ENV: 'production',
    APP_ORIGIN: 'http://app.example.test',
  });
  assert.equal(productionHttp.ok, false);

  const productionHttps = parseConfig({
    ...TEST_ENV,
    NODE_ENV: 'production',
    APP_ORIGIN: 'https://app.example.test',
    TRUST_PROXY: '1',
  });
  assert.equal(productionHttps.ok, true);
});

test('TRUST_PROXY accepts only an explicit hop count and fails closed in production', () => {
  const development = parseConfig({ ...TEST_ENV, NODE_ENV: 'development' });
  assert.equal(development.ok, true);
  if (development.ok) assert.equal(development.config.trustProxy, false);

  for (const value of ['false', '']) {
    const parsed = parseConfig({ ...TEST_ENV, TRUST_PROXY: value });
    assert.equal(parsed.ok, true, `TRUST_PROXY should accept ${value} outside production`);
    if (parsed.ok) assert.equal(parsed.config.trustProxy, false);
  }

  for (const value of ['1', '2', '10']) {
    const parsed = parseConfig({ ...TEST_ENV, TRUST_PROXY: value });
    assert.equal(parsed.ok, true, `TRUST_PROXY should accept ${value}`);
    if (parsed.ok) assert.equal(parsed.config.trustProxy, Number(value));
  }

  for (const value of ['true', '0', '-1', '1.5', '01', '11', '999', 'loopback', ' proxy']) {
    const parsed = parseConfig({ ...TEST_ENV, TRUST_PROXY: value });
    assert.equal(parsed.ok, false, `TRUST_PROXY should reject ${value}`);
    if (!parsed.ok) {
      assert.ok(parsed.errors.some(({ variable }) => variable === 'TRUST_PROXY'));
    }
  }

  const productionMissing = parseConfig({
    ...TEST_ENV,
    NODE_ENV: 'production',
    APP_ORIGIN: 'https://app.example.test',
  });
  assert.equal(productionMissing.ok, false);
  if (!productionMissing.ok) {
    assert.ok(
      productionMissing.errors.some(
        ({ variable, reason }) => variable === 'TRUST_PROXY' && reason === 'missing',
      ),
    );
  }

  const productionDisabled = parseConfig({
    ...TEST_ENV,
    NODE_ENV: 'production',
    APP_ORIGIN: 'https://app.example.test',
    TRUST_PROXY: 'false',
  });
  assert.equal(productionDisabled.ok, false);

  const productionUnrestricted = parseConfig({
    ...TEST_ENV,
    NODE_ENV: 'production',
    APP_ORIGIN: 'https://app.example.test',
    TRUST_PROXY: 'true',
  });
  assert.equal(productionUnrestricted.ok, false);

  const productionValid = parseConfig({
    ...TEST_ENV,
    NODE_ENV: 'production',
    APP_ORIGIN: 'https://app.example.test',
    TRUST_PROXY: '1',
  });
  assert.equal(productionValid.ok, true);
  if (productionValid.ok) assert.equal(productionValid.config.trustProxy, 1);
});

test('mainnet fails closed when the approval gate is missing or unreadable', () => {
  const missing = parseConfig({ ...TEST_ENV, STELLAR_NETWORK: 'mainnet' });
  assert.equal(missing.ok, false);
  if (missing.ok) return;
  assert.ok(
    missing.errors.some(
      ({ variable, reason }) => variable === 'MAINNET_APPROVAL_FLAG' && reason === 'missing',
    ),
  );

  const empty = parseConfig({
    ...TEST_ENV,
    STELLAR_NETWORK: 'mainnet',
    MAINNET_APPROVAL_FLAG: '',
  });
  assert.equal(empty.ok, false);
  if (empty.ok) return;
  assert.ok(
    empty.errors.some(
      ({ variable, reason }) => variable === 'MAINNET_APPROVAL_FLAG' && reason === 'missing',
    ),
  );

  for (const unreadable of [null, 12345, true, ['value']]) {
    const parsed = parseConfig({
      ...TEST_ENV,
      STELLAR_NETWORK: 'mainnet',
      MAINNET_APPROVAL_FLAG: unreadable,
    });
    assert.equal(parsed.ok, false);
    if (parsed.ok) return;
    assert.ok(
      parsed.errors.some(
        ({ variable, reason }) => variable === 'MAINNET_APPROVAL_FLAG' && reason === 'missing',
      ),
    );
  }
});

test('error formatting contains variable names and reasons only', () => {
  const parsed = parseConfig({ ...TEST_ENV, PORT: 'private-value-marker' });
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;

  const formatted = formatConfigErrors(parsed.errors);
  assert.equal(formatted, 'PORT (invalid)');
  assert.equal(formatted.includes('private-value-marker'), false);
});

test('DATABASE_URL requires Postgres credentials, a database name and sslmode=require', () => {
  for (const value of [
    'not-a-url',
    'http://localhost:5432/db',
    'mysql://user:pass@localhost:3306/db',
    'postgresql://localhost:5432/db?sslmode=require',
    'postgresql://user@localhost:5432/db?sslmode=require',
    'postgresql://user:pass@localhost:5432?sslmode=require',
    'postgresql://user:pass@localhost:5432/db',
    'postgresql://user:pass@localhost:5432/db?sslmode=disable',
    'postgresql://user:pass@localhost:5432/db?sslmode=prefer',
    ' postgresql://user:pass@localhost:5432/db?sslmode=require',
  ]) {
    const parsed = parseConfig({ ...TEST_ENV, DATABASE_URL: value });
    assert.equal(parsed.ok, false, `DATABASE_URL should reject ${value}`);
    if (parsed.ok) return;
    assert.ok(
      parsed.errors.some(
        ({ variable, reason }) => variable === 'DATABASE_URL' && reason === 'invalid',
      ),
    );
  }
  for (const value of [
    'postgres://user:pass@localhost:5432/db?sslmode=require',
    'postgresql://postgres.projectref:enc%40oded@aws-0-eu-west-2.pooler.supabase.com:5432/postgres?sslmode=require',
  ]) {
    const parsed = parseConfig({ ...TEST_ENV, DATABASE_URL: value });
    assert.equal(parsed.ok, true, `DATABASE_URL should accept a valid URL`);
  }
});

test('database URL errors never reveal the connection value or password', () => {
  const marker = 'database-password-marker-xyz';
  const parsed = parseConfig({
    ...TEST_ENV,
    DATABASE_URL: `postgresql://user:${marker}@localhost:5432/db?sslmode=disable`,
  });
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  const formatted = formatConfigErrors(parsed.errors);
  assert.match(formatted, /DATABASE_URL \(invalid\)/);
  assert.equal(JSON.stringify(parsed).includes(marker), false);
  assert.equal(formatted.includes(marker), false);
});

test('Redis configuration is optional but a partial or insecure pair fails', () => {
  const absent = parseConfig({ ...TEST_ENV });
  assert.equal(absent.ok, true);

  const complete = parseConfig({
    ...TEST_ENV,
    REDIS_URL: 'rediss://redis.example.test:6379',
    REDIS_TOKEN: 'test-redis-token',
  });
  assert.equal(complete.ok, true);
  if (!complete.ok) return;
  assert.deepEqual(complete.config.redis, {
    url: 'rediss://redis.example.test:6379',
    token: 'test-redis-token',
  });

  const onlyUrl = parseConfig({ ...TEST_ENV, REDIS_URL: 'rediss://redis.example.test:6379' });
  assert.equal(onlyUrl.ok, false);
  if (onlyUrl.ok) return;
  assert.ok(
    onlyUrl.errors.some(
      ({ variable, reason }) => variable === 'REDIS_TOKEN' && reason === 'missing',
    ),
  );

  const onlyToken = parseConfig({ ...TEST_ENV, REDIS_TOKEN: 'test-redis-token' });
  assert.equal(onlyToken.ok, false);
  if (onlyToken.ok) return;
  assert.ok(
    onlyToken.errors.some(
      ({ variable, reason }) => variable === 'REDIS_URL' && reason === 'missing',
    ),
  );

  const badScheme = parseConfig({
    ...TEST_ENV,
    REDIS_URL: 'https://redis.example.test',
    REDIS_TOKEN: 'test-redis-token',
  });
  assert.equal(badScheme.ok, false);

  const insecureProduction = parseConfig({
    ...TEST_ENV,
    NODE_ENV: 'production',
    APP_ORIGIN: 'https://app.example.test',
    REDIS_URL: 'redis://redis.example.test:6379',
    REDIS_TOKEN: 'test-redis-token',
  });
  assert.equal(insecureProduction.ok, false);
});

test('startup rejects invalid configuration without printing the invalid value', () => {
  const marker = 'startup-private-value-marker';
  const result = spawnSync(process.execPath, [entrypoint], {
    env: {
      ...process.env,
      ...TEST_ENV,
      PORT: marker,
      MAINNET_APPROVAL_FLAG: '',
    },
    encoding: 'utf8',
    timeout: 10000,
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /PORT/);
  assert.equal(result.stderr.includes(marker), false);
});

test('JWT secrets are required, strong and different without revealing values', () => {
  const marker = 'jwt-secret-marker-xyz';
  const missingAccess = { ...TEST_ENV };
  delete missingAccess.JWT_ACCESS_SECRET;
  const missing = parseConfig(missingAccess);
  assert.equal(missing.ok, false);
  assert.ok(
    missing.errors.some(
      ({ variable, reason }) => variable === 'JWT_ACCESS_SECRET' && reason === 'missing',
    ),
  );

  for (const value of ['short', 'a'.repeat(64), 'x'.repeat(31)]) {
    const weak = parseConfig({ ...TEST_ENV, JWT_ACCESS_SECRET: value });
    assert.equal(weak.ok, false, `weak secret should fail: ${value}`);
    const formatted = formatConfigErrors(weak.errors);
    assert.match(formatted, /JWT_ACCESS_SECRET \(weak\)/);
    assert.equal(formatted.includes(marker), false);
  }

  const same = parseConfig({
    ...TEST_ENV,
    JWT_REFRESH_SECRET: TEST_ENV.JWT_ACCESS_SECRET,
  });
  assert.equal(same.ok, false);
  assert.match(formatConfigErrors(same.errors), /JWT_REFRESH_SECRET \(invalid\)/);
  assert.equal(formatConfigErrors(same.errors).includes(TEST_ENV.JWT_ACCESS_SECRET), false);
});
