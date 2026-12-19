import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { z } from 'zod';
import { AppError, ERROR_STATUS, apiError } from '../dist/lib/errors.js';
import {
  createRateLimitMiddleware,
  createRedisRateLimitStore,
  consumeRateLimit,
} from '../dist/lib/rate-limit.js';
import { createRedisService } from '../dist/lib/redis.js';
import { createDatabaseService } from '../dist/lib/database.js';
import {
  formatValidationIssues,
  parseWithSchema,
  validateRequestBody,
} from '../dist/lib/validation.js';
import { requestIdMiddleware } from '../dist/middleware/request-id.js';
import { createErrorHandler } from '../dist/middleware/error-handler.js';
import { createLogCapture } from './helpers.mjs';

function memoryStore() {
  const counts = new Map();
  return {
    async increment(key, windowSeconds) {
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return { count: next, ttlSeconds: windowSeconds };
    },
  };
}

function limiterApp(store, options = {}) {
  const app = express();
  const logger = createLogCapture().logger;
  app.use(requestIdMiddleware);
  app.get(
    '/limited',
    createRateLimitMiddleware({
      store,
      max: options.max ?? 2,
      windowSeconds: options.windowSeconds ?? 60,
      prefix: 'test:ratelimit:',
      identifier: () => 'client-1',
      code: options.code,
    }),
    (_req, res) => res.status(200).json({ ok: true }),
  );
  app.use(createErrorHandler(logger));
  return app;
}

test('typed API errors map codes to stable HTTP statuses', () => {
  assert.equal(ERROR_STATUS.NOT_FOUND, 404);
  assert.equal(ERROR_STATUS.VALIDATION_ERROR, 400);
  assert.equal(ERROR_STATUS.RATE_LIMITED, 429);
  assert.equal(ERROR_STATUS.RATE_LIMIT_UNAVAILABLE, 503);
  const error = apiError('CONFLICT', 'State conflict.', { field: 'status' });
  assert.ok(error instanceof AppError);
  assert.equal(error.statusCode, 409);
  assert.equal(error.code, 'CONFLICT');
  assert.deepEqual(error.details, { field: 'status' });
});

test('Zod validation helpers return typed data and safe error details', () => {
  const schema = z.object({ amount: z.string().regex(/^\d+\.\d{1,7}$/u) }).strict();
  const parsed = parseWithSchema(schema, { amount: '25.0000000' });
  assert.deepEqual(parsed, { amount: '25.0000000' });

  const marker = 'validation-secret-marker-xyz';
  let thrown;
  try {
    validateRequestBody(schema, { body: { amount: marker, extra: marker } });
  } catch (error) {
    thrown = error;
  }
  assert.ok(thrown instanceof AppError);
  assert.equal(thrown.statusCode, 400);
  assert.equal(thrown.code, 'VALIDATION_ERROR');
  const details = thrown.details;
  assert.ok(Array.isArray(details.issues));
  assert.ok(details.issues.length >= 1);
  assert.equal(JSON.stringify(thrown.details).includes(marker), false);
  for (const issue of details.issues) {
    assert.equal(typeof issue.path, 'string');
    assert.equal(typeof issue.code, 'string');
    assert.equal(typeof issue.message, 'string');
  }
  const issues = formatValidationIssues(schema.safeParse({}).error);
  assert.equal(issues[0].path, 'amount');
});

test('rate limit base allows requests below the limit and blocks above it', async () => {
  const store = memoryStore();
  const first = await consumeRateLimit(store, 'key', { max: 2, windowSeconds: 30 });
  assert.equal(first.allowed, true);
  assert.equal(first.remaining, 1);
  const second = await consumeRateLimit(store, 'key', { max: 2, windowSeconds: 30 });
  assert.equal(second.allowed, true);
  assert.equal(second.remaining, 0);
  const third = await consumeRateLimit(store, 'key', { max: 2, windowSeconds: 30 });
  assert.equal(third.allowed, false);
  assert.equal(third.remaining, 0);
  assert.equal(third.retryAfterSeconds, 30);
});

test('rate limit middleware returns 200, then 429 with Retry-After and envelope', async () => {
  const app = limiterApp(memoryStore(), { max: 1, windowSeconds: 45 });
  const allowed = await request(app)
    .get('/limited')
    .set('X-Request-Id', 'req_rl_allowed')
    .expect(200);
  assert.equal(allowed.headers['x-ratelimit-limit'], '1');
  assert.equal(allowed.headers['x-ratelimit-remaining'], '0');

  const blocked = await request(app)
    .get('/limited')
    .set('X-Request-Id', 'req_rl_blocked')
    .expect(429);
  assert.equal(blocked.headers['retry-after'], '45');
  assert.equal(blocked.body.error.code, 'RATE_LIMITED');
  assert.equal(blocked.body.error.requestId, 'req_rl_blocked');
});

test('rate limit middleware fails closed when Redis is absent or fails', async () => {
  const absentApp = limiterApp(null);
  const absent = await request(absentApp)
    .get('/limited')
    .set('X-Request-Id', 'req_rl_absent')
    .expect(503);
  assert.equal(absent.body.error.code, 'RATE_LIMIT_UNAVAILABLE');
  assert.equal(absent.body.error.requestId, 'req_rl_absent');

  const failingStore = {
    async increment() {
      throw new Error('redis connection failed with secret-marker');
    },
  };
  const failing = await request(limiterApp(failingStore))
    .get('/limited')
    .set('X-Request-Id', 'req_rl_failing')
    .expect(503);
  assert.equal(failing.body.error.code, 'RATE_LIMIT_UNAVAILABLE');
  assert.equal(JSON.stringify(failing.body).includes('secret-marker'), false);
});

test('Redis rate-limit store is null without a client', () => {
  assert.equal(createRedisRateLimitStore(null), null);
});

test('Redis rate-limit increment script repairs a key that has no TTL', async () => {
  let script = '';
  const redis = {
    async eval(source) {
      script = String(source);
      return [2, 30];
    },
  };
  const store = createRedisRateLimitStore(redis);
  assert.ok(store);
  assert.deepEqual(await store.increment('key', 30), { count: 2, ttlSeconds: 30 });
  assert.match(script, /if ttl < 0 then[\s\S]*redis\.call\('EXPIRE', KEYS\[1\], ARGV\[1\]\)/u);
});

test('Redis service reports not_configured when Redis environment is absent', async () => {
  const redis = createRedisService(undefined);
  assert.equal(redis.client, null);
  assert.equal(await redis.check(), 'not_configured');
  await redis.close();
});

test('Redis service reports unavailable when the endpoint is unreachable', async () => {
  const redis = createRedisService({
    url: 'rediss://127.0.0.1:1',
    token: 'test-token',
  });
  assert.equal(await redis.check(), 'unavailable');
  await redis.close();
});

test('database service reports unavailable when the database is unreachable', async () => {
  const database = createDatabaseService(
    'postgresql://test_user:test_password@127.0.0.1:1/orbitpay_test?sslmode=require',
  );
  assert.equal(await database.check(), 'unavailable');
  await database.close();
});
