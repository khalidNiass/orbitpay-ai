import { parseConfig } from '../dist/config/env.js';
import { createLogger } from '../dist/lib/logger.js';

export const TEST_ENV = Object.freeze({
  NODE_ENV: 'test',
  APP_ORIGIN: 'http://localhost:5173',
  STELLAR_NETWORK: 'testnet',
  DATABASE_URL: 'postgresql://test_user:test_password@127.0.0.1:5432/orbitpay_test?sslmode=require',
  JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdef0123456789',
  JWT_REFRESH_SECRET: 'test-refresh-secret-0123456789abcdef0123456789',
});

export function getTestReadiness(overrides = {}) {
  return {
    checkDatabase: async () => overrides.database ?? 'ok',
    checkRedis: async () => overrides.redis ?? 'ok',
  };
}

export function getTestConfig(overrides = {}) {
  const parsed = parseConfig({ ...TEST_ENV, ...overrides });
  if (!parsed.ok) {
    const variables = parsed.errors.map((error) => error.variable).join(', ');
    throw new Error(`Test configuration is invalid: ${variables}`);
  }
  return parsed.config;
}

export function createLogCapture(options = {}) {
  const lines = [];
  const destination = {
    write(chunk) {
      lines.push(typeof chunk === 'string' ? chunk : chunk.toString());
    },
  };
  const logger = createLogger({
    level: 'info',
    nodeEnv: options.nodeEnv ?? 'test',
    destination,
  });
  return {
    logger,
    text: () => lines.join(''),
    records: () =>
      lines
        .join('')
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => JSON.parse(line)),
  };
}

export function flushLogs() {
  return new Promise((resolve) => setImmediate(resolve));
}
