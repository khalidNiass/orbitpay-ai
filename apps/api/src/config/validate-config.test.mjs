// Phase 1 configuration validation tests. Uses node:test (built in; no dependencies).
import test from 'node:test';
import assert from 'node:assert/strict';
import { formatConfigErrors, validateStartupConfig } from './validate-config.mjs';

function validTestnetEnv(overrides = {}) {
  return {
    NODE_ENV: 'test',
    STELLAR_NETWORK: 'testnet',
    PAYMENTS_ENABLED: 'true',
    JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdef',
    JWT_REFRESH_SECRET: 'test-refresh-secret-0123456789abcdef',
    DATABASE_URL: 'postgresql://user:password@localhost:5432/orbitpay_test',
    REDIS_URL: 'rediss://localhost:6379',
    REDIS_TOKEN: 'test-redis-token',
    AI_PRIMARY_API_KEY: 'test-primary-key',
    AI_FALLBACK_API_KEY: 'test-fallback-key',
    ...overrides,
  };
}

function reasonFor(result, variable) {
  const match = result.errors.find((error) => error.variable === variable);
  return match ? match.reason : undefined;
}

test('valid Testnet configuration passes', () => {
  const result = validateStartupConfig(validTestnetEnv());
  assert.equal(result.ok, true);
  assert.deepEqual(result.config, {
    nodeEnv: 'test',
    stellarNetwork: 'testnet',
    paymentsEnabled: true,
    mainnetApproved: false,
  });
});

test('PAYMENTS_ENABLED=false passes and normalizes to false', () => {
  const result = validateStartupConfig(validTestnetEnv({ PAYMENTS_ENABLED: 'false' }));
  assert.equal(result.ok, true);
  assert.equal(result.config.paymentsEnabled, false);
});

test('missing NODE_ENV fails', () => {
  const env = validTestnetEnv();
  delete env.NODE_ENV;
  const result = validateStartupConfig(env);
  assert.equal(result.ok, false);
  assert.equal(reasonFor(result, 'NODE_ENV'), 'missing');
});

test('invalid NODE_ENV fails', () => {
  const result = validateStartupConfig(validTestnetEnv({ NODE_ENV: 'staging' }));
  assert.equal(result.ok, false);
  assert.equal(reasonFor(result, 'NODE_ENV'), 'invalid');
});

test('missing STELLAR_NETWORK fails', () => {
  const env = validTestnetEnv();
  delete env.STELLAR_NETWORK;
  const result = validateStartupConfig(env);
  assert.equal(result.ok, false);
  assert.equal(reasonFor(result, 'STELLAR_NETWORK'), 'missing');
});

test('unknown STELLAR_NETWORK fails', () => {
  for (const value of ['devnet', 'MAINNET', 'Testnet', ' testnet ']) {
    const result = validateStartupConfig(validTestnetEnv({ STELLAR_NETWORK: value }));
    assert.equal(result.ok, false);
    assert.equal(reasonFor(result, 'STELLAR_NETWORK'), 'invalid');
  }
});

// Mainnet gate tests under UA-001: automated tests never set a non-empty
// MAINNET_APPROVAL_FLAG and never simulate an approved operator value. The following
// branches cannot be tested safely under those rules and are verified by code review:
// - unexpected-on-testnet (requires a non-empty flag on Testnet)
// - mainnet-gate-not-configured (requires a non-empty flag with no operator value)
// - invalid (requires a mismatching non-empty flag and operator value)
// - successful Mainnet approval (requires a real approved operator value)
test('Mainnet without MAINNET_APPROVAL_FLAG fails closed', () => {
  const env = validTestnetEnv({ STELLAR_NETWORK: 'mainnet' });
  const result = validateStartupConfig(env);
  assert.equal(result.ok, false);
  assert.equal(reasonFor(result, 'MAINNET_APPROVAL_FLAG'), 'missing');
});

test('Mainnet with empty MAINNET_APPROVAL_FLAG fails closed', () => {
  const env = validTestnetEnv({ STELLAR_NETWORK: 'mainnet', MAINNET_APPROVAL_FLAG: '' });
  const result = validateStartupConfig(env);
  assert.equal(result.ok, false);
  assert.equal(reasonFor(result, 'MAINNET_APPROVAL_FLAG'), 'missing');
});

test('Mainnet with missing flag stays denied in production', () => {
  const result = validateStartupConfig(
    validTestnetEnv({ NODE_ENV: 'production', STELLAR_NETWORK: 'mainnet' }),
  );
  assert.equal(result.ok, false);
  assert.equal(reasonFor(result, 'MAINNET_APPROVAL_FLAG'), 'missing');
  assert.equal(result.config, undefined);
});

test('Mainnet with unreadable MAINNET_APPROVAL_FLAG fails closed', () => {
  for (const value of [null, 12345, true, {}, ['value']]) {
    const result = validateStartupConfig(
      validTestnetEnv({ STELLAR_NETWORK: 'mainnet', MAINNET_APPROVAL_FLAG: value }),
    );
    assert.equal(result.ok, false);
    assert.equal(reasonFor(result, 'MAINNET_APPROVAL_FLAG'), 'missing');
  }
});

test('missing PAYMENTS_ENABLED fails', () => {
  const env = validTestnetEnv();
  delete env.PAYMENTS_ENABLED;
  const result = validateStartupConfig(env);
  assert.equal(result.ok, false);
  assert.equal(reasonFor(result, 'PAYMENTS_ENABLED'), 'missing');
});

test('invalid PAYMENTS_ENABLED fails closed', () => {
  for (const value of ['TRUE', '1', 'yes', 'on', ' true', 'false ']) {
    const result = validateStartupConfig(validTestnetEnv({ PAYMENTS_ENABLED: value }));
    assert.equal(result.ok, false);
    assert.equal(reasonFor(result, 'PAYMENTS_ENABLED'), 'invalid');
  }
});

test('missing or weak JWT secrets fail', () => {
  for (const name of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
    const missing = { ...validTestnetEnv() };
    delete missing[name];
    assert.equal(reasonFor(validateStartupConfig(missing), name), 'missing');

    const empty = validateStartupConfig(validTestnetEnv({ [name]: '' }));
    assert.equal(reasonFor(empty, name), 'missing');

    const short = validateStartupConfig(validTestnetEnv({ [name]: 'too-short' }));
    assert.equal(reasonFor(short, name), 'weak');

    const repeated = validateStartupConfig(validTestnetEnv({ [name]: 'a'.repeat(64) }));
    assert.equal(reasonFor(repeated, name), 'weak');

    const padded = validateStartupConfig(
      validTestnetEnv({ [name]: ' leading-secret-0123456789abcdef0123456789' }),
    );
    assert.equal(reasonFor(padded, name), 'weak');
  }
});

test('missing or invalid DATABASE_URL fails', () => {
  const missingEnv = validTestnetEnv();
  delete missingEnv.DATABASE_URL;
  assert.equal(reasonFor(validateStartupConfig(missingEnv), 'DATABASE_URL'), 'missing');

  const invalidUrls = ['not-a-url', 'http://localhost:5432/db', 'postgresql://', 'mysql://host/db'];
  for (const value of invalidUrls) {
    const result = validateStartupConfig(validTestnetEnv({ DATABASE_URL: value }));
    assert.equal(reasonFor(result, 'DATABASE_URL'), 'invalid');
  }
});

test('missing or invalid REDIS_URL fails', () => {
  const missingEnv = validTestnetEnv();
  delete missingEnv.REDIS_URL;
  assert.equal(reasonFor(validateStartupConfig(missingEnv), 'REDIS_URL'), 'missing');

  for (const value of ['not-a-url', 'http://localhost:6379', 'redis://']) {
    const result = validateStartupConfig(validTestnetEnv({ REDIS_URL: value }));
    assert.equal(reasonFor(result, 'REDIS_URL'), 'invalid');
  }
});

test('missing or blank REDIS_TOKEN fails', () => {
  const missingEnv = validTestnetEnv();
  delete missingEnv.REDIS_TOKEN;
  assert.equal(reasonFor(validateStartupConfig(missingEnv), 'REDIS_TOKEN'), 'missing');

  const blank = validateStartupConfig(validTestnetEnv({ REDIS_TOKEN: '   ' }));
  assert.equal(reasonFor(blank, 'REDIS_TOKEN'), 'invalid');
});

test('missing or blank provider API keys fail', () => {
  for (const name of ['AI_PRIMARY_API_KEY', 'AI_FALLBACK_API_KEY']) {
    const missing = { ...validTestnetEnv() };
    delete missing[name];
    assert.equal(reasonFor(validateStartupConfig(missing), name), 'missing');

    const blank = validateStartupConfig(validTestnetEnv({ [name]: '   ' }));
    assert.equal(reasonFor(blank, name), 'invalid');
  }
});

test('optional security-critical secrets may be absent but not blank', () => {
  for (const name of ['SUPABASE_SERVICE_ROLE_KEY', 'FX_RATE_PROVIDER_API_KEY']) {
    const absent = validateStartupConfig(validTestnetEnv());
    assert.equal(absent.ok, true);

    const empty = validateStartupConfig(validTestnetEnv({ [name]: '' }));
    assert.equal(empty.ok, true);

    const blank = validateStartupConfig(validTestnetEnv({ [name]: '   ' }));
    assert.equal(blank.ok, false);
    assert.equal(reasonFor(blank, name), 'invalid');
  }
});

test('supplied non-string optional security-critical values fail closed without exposing values', () => {
  const marker = 'marker-optional-secret-value-xyz';
  for (const name of ['SUPABASE_SERVICE_ROLE_KEY', 'FX_RATE_PROVIDER_API_KEY']) {
    for (const value of [12345, null, true, { value: marker }, [marker]]) {
      const result = validateStartupConfig(validTestnetEnv({ [name]: value }));
      assert.equal(result.ok, false);
      assert.equal(reasonFor(result, name), 'invalid');
      assert.equal(JSON.stringify(result).includes(marker), false);
      assert.equal(formatConfigErrors(result.errors).includes(marker), false);
    }
  }
});

test('non-string and unreadable security-critical values fail closed', () => {
  const result = validateStartupConfig(
    validTestnetEnv({ JWT_ACCESS_SECRET: 12345, REDIS_TOKEN: null, PAYMENTS_ENABLED: true }),
  );
  assert.equal(result.ok, false);
  assert.equal(reasonFor(result, 'JWT_ACCESS_SECRET'), 'missing');
  assert.equal(reasonFor(result, 'REDIS_TOKEN'), 'missing');
  assert.equal(reasonFor(result, 'PAYMENTS_ENABLED'), 'missing');

  const noEnv = validateStartupConfig(null);
  assert.equal(noEnv.ok, false);
  assert.equal(reasonFor(noEnv, 'STELLAR_NETWORK'), 'missing');
  assert.equal(reasonFor(noEnv, 'PAYMENTS_ENABLED'), 'missing');
});

test('errors and formatted output never include variable values', () => {
  const marker = 'marker-secret-value-xyz';
  const result = validateStartupConfig(
    validTestnetEnv({
      PAYMENTS_ENABLED: marker,
      JWT_ACCESS_SECRET: marker,
      DATABASE_URL: `${marker}://bad`,
      REDIS_TOKEN: '   ',
    }),
  );
  assert.equal(result.ok, false);
  assert.equal(JSON.stringify(result).includes(marker), false);
  assert.equal(formatConfigErrors(result.errors).includes(marker), false);
});
