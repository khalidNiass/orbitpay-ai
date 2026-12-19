import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEST_ENV } from './helpers.mjs';

const entrypoint = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'index.js');
const LATER_PHASE_KEYS = [
  'AI_PRIMARY_PROVIDER',
  'AI_PRIMARY_API_KEY',
  'AI_FALLBACK_PROVIDER',
  'AI_FALLBACK_API_KEY',
  'REDIS_URL',
  'REDIS_TOKEN',
  'STELLAR_HORIZON_URL',
  'STELLAR_NETWORK_PASSPHRASE',
  'USDC_ASSET_ISSUER',
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'MAINNET_APPROVAL_FLAG',
];

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close((error) => {
        if (error) reject(error);
        else resolve(port);
      });
    });
  });
}

function waitForStarted(child, getStderr) {
  return new Promise((resolve, reject) => {
    let stdout = '';
    const timer = setTimeout(() => {
      reject(new Error(`API startup timed out: ${getStderr()}`));
    }, 5000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      if (stdout.includes('OrbitPay API started')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error(`API exited with code ${code}: ${getStderr()}`));
    });
  });
}

test('built API starts with Phase 5 configuration and reports degraded readiness honestly', async (t) => {
  const port = await getFreePort();
  const env = {
    ...process.env,
    ...TEST_ENV,
    DATABASE_URL: 'postgresql://test_user:test_password@127.0.0.1:1/orbitpay_test?sslmode=require',
    PORT: String(port),
    LOG_LEVEL: 'info',
  };
  for (const key of LATER_PHASE_KEYS) delete env[key];

  const child = spawn(process.execPath, [entrypoint], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString();
  });
  t.after(() => {
    if (child.exitCode === null) child.kill();
  });

  await waitForStarted(child, () => stderr);

  const health = await fetch(`http://127.0.0.1:${port}/api/v1/health`);
  assert.equal(health.status, 200);
  const healthBody = await health.json();
  assert.equal(healthBody.status, 'ok');
  assert.ok(health.headers.get('x-request-id'));

  const ready = await fetch(`http://127.0.0.1:${port}/api/v1/ready`);
  assert.equal(ready.status, 503);
  const readyBody = await ready.json();
  assert.equal(readyBody.status, 'not_ready');
  assert.equal(readyBody.checks.database, 'unavailable');
  assert.equal(readyBody.checks.redis, 'not_configured');
  assert.equal(JSON.stringify(readyBody).includes('test_password'), false);

  const exitPromise = new Promise((resolve) => child.once('exit', resolve));
  child.kill();
  await exitPromise;
});
