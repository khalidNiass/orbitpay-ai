import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import { createApp } from '../dist/app.js';
import { createErrorHandler } from '../dist/middleware/error-handler.js';
import { requestIdMiddleware } from '../dist/middleware/request-id.js';
import { createLogCapture, flushLogs, getTestConfig, getTestReadiness } from './helpers.mjs';

const ALLOWED_ORIGIN = 'http://localhost:5173';

function testApp() {
  const capture = createLogCapture();
  const app = createApp({ config: getTestConfig(), logger: capture.logger });
  return { app, ...capture };
}

test('GET /api/v1/health returns a liveness response', async () => {
  const { app } = testApp();
  const response = await request(app)
    .get('/api/v1/health')
    .set('X-Request-Id', 'req_health_test')
    .expect(200);

  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(response.headers['x-request-id'], 'req_health_test');
  assert.equal(response.body.status, 'ok');
  assert.equal(response.body.version, '0.1.0');
  assert.equal(Number.isNaN(Date.parse(response.body.timestamp)), false);
  assert.deepEqual(Object.keys(response.body).sort(), ['status', 'timestamp', 'version']);
});

test('GET /api/v1/ready returns 200 only when database and Redis are available', async () => {
  const capture = createLogCapture();
  const app = createApp({
    config: getTestConfig(),
    logger: capture.logger,
    readiness: getTestReadiness(),
  });
  const response = await request(app).get('/api/v1/ready').expect(200);

  assert.equal(response.body.status, 'ready');
  assert.equal(response.body.version, '0.1.0');
  assert.equal(Number.isNaN(Date.parse(response.body.timestamp)), false);
  assert.deepEqual(response.body.checks, {
    configuration: 'ok',
    database: 'ok',
    redis: 'ok',
  });
  assert.deepEqual(response.body.notes, []);
});

test('GET /api/v1/ready returns 503 when a required dependency is degraded', async () => {
  for (const [overrides, expected] of [
    [{ database: 'unavailable' }, { database: 'unavailable', redis: 'ok' }],
    [{ redis: 'unavailable' }, { database: 'ok', redis: 'unavailable' }],
    [{ redis: 'not_configured' }, { database: 'ok', redis: 'not_configured' }],
    [
      { database: 'unavailable', redis: 'not_configured' },
      { database: 'unavailable', redis: 'not_configured' },
    ],
  ]) {
    const app = createApp({
      config: getTestConfig(),
      logger: createLogCapture().logger,
      readiness: getTestReadiness(overrides),
    });
    const response = await request(app).get('/api/v1/ready').expect(503);
    assert.equal(response.body.status, 'not_ready');
    assert.deepEqual(response.body.checks, { configuration: 'ok', ...expected });
    assert.equal(JSON.stringify(response.body).includes('test_password'), false);
  }
});

test('GET /api/v1/ready fails closed without configured readiness checks', async () => {
  const { app } = testApp();
  const response = await request(app).get('/api/v1/ready').expect(503);
  assert.equal(response.body.status, 'not_ready');
  assert.equal(response.body.checks.database, 'unavailable');
  assert.equal(response.body.checks.redis, 'not_configured');
});

test('OpenAPI document is served only outside production', async () => {
  const { app } = testApp();
  const response = await request(app).get('/api/docs').expect(200);
  assert.equal(response.headers['content-type'], 'application/json; charset=utf-8');
  assert.equal(response.body.openapi, '3.0.3');
  assert.ok(response.body.paths['/api/v1/ready']);
  assert.ok(response.body.components.schemas.ErrorEnvelope);

  const production = createApp({
    config: getTestConfig({
      NODE_ENV: 'production',
      APP_ORIGIN: 'https://app.example.test',
      TRUST_PROXY: '1',
    }),
    logger: createLogCapture({ nodeEnv: 'production' }).logger,
  });
  const hidden = await request(production).get('/api/docs').expect(404);
  assert.equal(hidden.body.error.code, 'NOT_FOUND');
});

test('security headers are set and X-Powered-By is absent', async () => {
  const { app } = testApp();
  const response = await request(app).get('/api/v1/health').expect(200);

  assert.equal(response.headers['x-powered-by'], undefined);
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.ok(response.headers['content-security-policy']);
  assert.equal(response.headers['strict-transport-security'], undefined);
  assert.ok(response.headers['x-frame-options']);
  assert.equal(response.headers['permissions-policy'], 'camera=(), microphone=(), geolocation=()');
});

test('request IDs are generated when absent and differ between requests', async () => {
  const { app } = testApp();
  const first = await request(app).get('/api/v1/health').expect(200);
  const second = await request(app).get('/api/v1/health').expect(200);

  assert.match(first.headers['x-request-id'], /^req_[0-9a-f-]{36}$/u);
  assert.match(second.headers['x-request-id'], /^req_[0-9a-f-]{36}$/u);
  assert.notEqual(first.headers['x-request-id'], second.headers['x-request-id']);
});

test('valid incoming request IDs are propagated to headers and error bodies', async () => {
  const { app } = testApp();
  const response = await request(app)
    .get('/api/v1/does-not-exist')
    .set('X-Request-Id', 'client-request-id-123')
    .expect(404);

  assert.equal(response.headers['x-request-id'], 'client-request-id-123');
  assert.equal(response.body.error.requestId, 'client-request-id-123');
});

test('invalid incoming request IDs are replaced with generated IDs', async () => {
  const { app } = testApp();
  const response = await request(app)
    .get('/api/v1/health')
    .set('X-Request-Id', 'invalid request id')
    .expect(200);

  assert.match(response.headers['x-request-id'], /^req_[0-9a-f-]{36}$/u);
});

test('CORS allows the configured origin without wildcard credentials', async () => {
  const { app } = testApp();
  const response = await request(app)
    .get('/api/v1/health')
    .set('Origin', ALLOWED_ORIGIN)
    .expect(200);

  assert.equal(response.headers['access-control-allow-origin'], ALLOWED_ORIGIN);
  assert.equal(response.headers['access-control-allow-credentials'], undefined);
  assert.match(response.headers.vary ?? '', /Origin/iu);

  const preflight = await request(app)
    .options('/api/v1/health')
    .set('Origin', ALLOWED_ORIGIN)
    .set('Access-Control-Request-Method', 'GET')
    .set('Access-Control-Request-Headers', 'X-Request-Id, Content-Type')
    .expect(204);

  assert.equal(preflight.headers['access-control-allow-origin'], ALLOWED_ORIGIN);
  assert.match(preflight.headers['access-control-allow-methods'], /GET/u);
  assert.match(preflight.headers['access-control-allow-headers'], /X-Request-Id/iu);
  assert.equal(preflight.headers['access-control-allow-credentials'], undefined);
});

test('CORS rejects origins outside the allowlist', async () => {
  const { app } = testApp();
  const response = await request(app)
    .get('/api/v1/health')
    .set('Origin', 'https://evil.example')
    .expect(200);

  assert.equal(response.headers['access-control-allow-origin'], undefined);
  assert.equal(response.headers['access-control-allow-credentials'], undefined);

  const preflight = await request(app)
    .options('/api/v1/health')
    .set('Origin', 'https://evil.example')
    .set('Access-Control-Request-Method', 'GET');

  assert.equal(preflight.headers['access-control-allow-origin'], undefined);
});

test('unknown routes return the standard 404 envelope', async () => {
  const { app } = testApp();
  const response = await request(app).get('/api/v1/unknown-route').expect(404);

  assert.equal(response.headers['x-request-id'], response.body.error.requestId);
  assert.deepEqual(response.body.error, {
    code: 'NOT_FOUND',
    message: 'Route not found.',
    requestId: response.body.error.requestId,
  });
  assert.equal(JSON.stringify(response.body).includes('stack'), false);
});

test('JSON bodies larger than the configured limit return 413 in the standard envelope', async () => {
  const { app } = testApp();
  const response = await request(app)
    .post('/api/v1/unknown-route')
    .send({ data: 'a'.repeat(110 * 1024) })
    .expect(413);

  assert.equal(response.headers['x-request-id'], response.body.error.requestId);
  assert.equal(response.body.error.code, 'PAYLOAD_TOO_LARGE');
  assert.equal(response.body.error.message, 'Request body is too large.');
  assert.equal(JSON.stringify(response.body).includes('stack'), false);
});

test('malformed JSON returns 400 in the standard envelope', async () => {
  const { app } = testApp();
  const response = await request(app)
    .post('/api/v1/unknown-route')
    .set('Content-Type', 'application/json')
    .send('{"broken":')
    .expect(400);

  assert.equal(response.headers['x-request-id'], response.body.error.requestId);
  assert.deepEqual(response.body.error, {
    code: 'VALIDATION_ERROR',
    message: 'Request body is not valid JSON.',
    requestId: response.body.error.requestId,
  });
});

test('full production HTTP pipeline suppresses error stacks, internal paths and raw messages', async () => {
  const capture = createLogCapture({ nodeEnv: 'production' });
  const rawMessage = 'production-raw-error-message-marker';
  const internalCaller = 'internal-production-caller-marker';
  const app = createApp({
    config: getTestConfig({
      NODE_ENV: 'production',
      APP_ORIGIN: 'https://app.example.test',
      TRUST_PROXY: '1',
    }),
    logger: capture.logger,
    configureRoutes(app) {
      app.get('/api/v1/audit-error-test', () => {
        const error = new Error(`${rawMessage} ${internalCaller}`);
        error.stack = `Error: ${rawMessage}\n    at internalCaller (${internalCaller})`;
        throw error;
      });
    },
  });

  const response = await request(app)
    .get('/api/v1/audit-error-test?token=query-secret-marker')
    .set('X-Request-Id', 'req_production_full_pipeline')
    .set('Authorization', 'Bearer header-secret-marker')
    .expect(500);
  await flushLogs();

  assert.deepEqual(response.body, {
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred.',
      requestId: 'req_production_full_pipeline',
    },
  });
  assert.equal(response.headers['x-request-id'], 'req_production_full_pipeline');

  const output = capture.text();
  for (const forbidden of [
    rawMessage,
    internalCaller,
    'stack',
    'node_modules',
    'pino-http',
    'logger.js',
    'failed with status code',
    'query-secret-marker',
    'header-secret-marker',
  ]) {
    assert.equal(output.includes(forbidden), false, `production log leaked ${forbidden}`);
  }
  assert.equal(JSON.stringify(response.body).includes(rawMessage), false);

  const records = capture.records();
  const errorLog = records.find((record) => record.msg === 'Request failed');
  assert.ok(errorLog, 'error handler log should exist');
  assert.equal(errorLog.requestId, 'req_production_full_pipeline');
  assert.equal(errorLog.method, 'GET');
  assert.equal(errorLog.path, '/api/v1/audit-error-test');
  assert.equal(errorLog.statusCode, 500);
  assert.equal(errorLog.code, 'INTERNAL_ERROR');
  assert.equal(errorLog.errorType, 'UnexpectedError');

  const httpLog = records.find((record) => record.msg === 'request errored');
  assert.ok(httpLog, 'HTTP error log should exist');
  assert.equal(httpLog.requestId, 'req_production_full_pipeline');
  assert.equal(httpLog.req.method, 'GET');
  assert.equal(httpLog.req.path, '/api/v1/audit-error-test');
  assert.equal(httpLog.res.statusCode, 500);
  assert.deepEqual(httpLog.err, { type: 'Error' });
});

test('non-production HTTP pipeline keeps safe error diagnostics', async () => {
  const capture = createLogCapture({ nodeEnv: 'test' });
  const app = createApp({
    config: getTestConfig(),
    logger: capture.logger,
    configureRoutes(app) {
      app.get('/api/v1/dev-error-test', () => {
        throw new Error('development-error-marker');
      });
    },
  });

  await request(app).get('/api/v1/dev-error-test').expect(500);
  await flushLogs();

  const httpLog = capture.records().find((record) => record.msg === 'request errored');
  assert.ok(httpLog, 'HTTP error log should exist');
  assert.equal(httpLog.err.type, 'Error');
  assert.equal(typeof httpLog.err.message, 'string');
  assert.equal(typeof httpLog.err.stack, 'string');
});

test('production errors do not expose messages, stacks or secrets in responses or logs', async () => {
  const capture = createLogCapture({ nodeEnv: 'production' });
  const app = express();
  app.use(requestIdMiddleware);
  app.get('/boom', () => {
    throw new Error('production-secret-error-marker');
  });
  app.use(createErrorHandler(capture.logger));

  const response = await request(app)
    .get('/boom')
    .set('X-Request-Id', 'req_production_error')
    .expect(500);
  await flushLogs();

  assert.deepEqual(response.body, {
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred.',
      requestId: 'req_production_error',
    },
  });
  assert.equal(response.headers['x-request-id'], 'req_production_error');

  const responseText = JSON.stringify(response.body);
  assert.equal(responseText.includes('production-secret-error-marker'), false);
  assert.equal(responseText.includes('stack'), false);
  assert.equal(capture.text().includes('production-secret-error-marker'), false);
});

test('proxy trust is off by default and can be set explicitly', () => {
  const { app } = testApp();
  assert.equal(app.get('trust proxy'), false);

  const proxied = createApp({
    config: getTestConfig(),
    logger: createLogCapture().logger,
    trustProxy: 1,
  });
  assert.equal(proxied.get('trust proxy'), 1);
});

test('client IP resolution follows the configured proxy hop count', async () => {
  const addIpRoute = (app) => {
    app.get('/client-ip', (req, res) => {
      res.json({ ip: req.ip });
    });
  };

  const untrusted = createApp({
    config: getTestConfig(),
    logger: createLogCapture().logger,
    configureRoutes: addIpRoute,
  });
  const spoofed = await request(untrusted)
    .get('/client-ip')
    .set('X-Forwarded-For', '203.0.113.7')
    .expect(200);
  assert.notEqual(spoofed.body.ip, '203.0.113.7');

  const trusted = createApp({
    config: getTestConfig({ TRUST_PROXY: '1' }),
    logger: createLogCapture().logger,
    configureRoutes: addIpRoute,
  });
  const forwarded = await request(trusted)
    .get('/client-ip')
    .set('X-Forwarded-For', '203.0.113.7')
    .expect(200);
  assert.equal(forwarded.body.ip, '203.0.113.7');

  const twoHops = await request(trusted)
    .get('/client-ip')
    .set('X-Forwarded-For', '203.0.113.7, 198.51.100.4')
    .expect(200);
  assert.equal(twoHops.body.ip, '198.51.100.4');
});

test('production enables HSTS and API CSP', async () => {
  const capture = createLogCapture({ nodeEnv: 'production' });
  const app = createApp({
    config: getTestConfig({
      NODE_ENV: 'production',
      APP_ORIGIN: 'https://app.example.test',
      TRUST_PROXY: '1',
    }),
    logger: capture.logger,
  });
  const response = await request(app).get('/api/v1/health').expect(200);
  assert.match(response.headers['strict-transport-security'], /max-age=31536000/u);
  assert.match(response.headers['content-security-policy'], /default-src 'none'/u);
});
