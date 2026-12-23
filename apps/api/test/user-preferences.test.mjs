import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPrivateKey, sign as signWithKey } from 'node:crypto';
import request from 'supertest';
import { Keypair } from '@stellar/stellar-sdk';
import { createApp } from '../dist/app.js';
import { createInMemoryAiConversationRepository } from '../dist/modules/ai/memory-repository.js';
import { createInMemoryAuthRepository } from '../dist/modules/auth/memory-repository.js';
import { createAuthService } from '../dist/modules/auth/service.js';
import { createInMemoryUserPreferencesRepository } from '../dist/modules/users/memory-repository.js';
import { createUserPreferencesService } from '../dist/modules/users/preferences-service.js';
import { createLogCapture, flushLogs, getTestConfig } from './helpers.mjs';

const APP_ORIGIN = 'http://localhost:5173';
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

const DEFAULT_PREFERENCES = Object.freeze({
  theme: 'SYSTEM',
  language: 'en',
  fiatCurrency: null,
  saveConversations: true,
  analyticsOptIn: false,
  notifications: null,
});

const NOTIFICATIONS = Object.freeze({
  paymentResults: true,
  limitWarnings: false,
  securityAlerts: true,
  productNews: false,
});

function createWallet() {
  const keypair = Keypair.random();
  const privateKey = createPrivateKey({
    key: Buffer.concat([PKCS8_PREFIX, Buffer.from(keypair.rawSecretKey())]),
    format: 'der',
    type: 'pkcs8',
  });
  return {
    address: keypair.publicKey(),
    signMessage(message) {
      const hash = createHash('sha256')
        .update('Stellar Signed Message:\n')
        .update(message, 'utf8')
        .digest();
      return signWithKey(null, hash, privateKey).toString('base64');
    },
  };
}

function createMemoryRateLimitStore() {
  const counts = new Map();
  return {
    async increment(key, windowSeconds) {
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return { count: next, ttlSeconds: windowSeconds };
    },
  };
}

function createPreferencesTestApp(options = {}) {
  const authRepository = options.authRepository ?? createInMemoryAuthRepository();
  const preferencesRepository =
    options.preferencesRepository ?? createInMemoryUserPreferencesRepository();
  const conversationRepository =
    options.conversationRepository ?? createInMemoryAiConversationRepository();
  const rateLimitStore =
    options.rateLimitStore === undefined ? createMemoryRateLimitStore() : options.rateLimitStore;
  const config = getTestConfig({ APP_ORIGIN });
  const authService = createAuthService({ config, repository: authRepository });
  const service = createUserPreferencesService({
    repository: preferencesRepository,
    now: options.now ?? (() => new Date('2026-12-19T12:00:00.000Z')),
  });
  const capture = createLogCapture();
  const app = createApp({
    config,
    logger: capture.logger,
    auth: { service: authService, rateLimitStore },
    users: { service, authService, rateLimitStore },
  });
  return {
    app,
    authService,
    authRepository,
    preferencesRepository,
    conversationRepository,
    capture,
  };
}

function bearer(token) {
  return { Authorization: `Bearer ${token}` };
}

async function authenticate(app, wallet) {
  const challenge = await request(app)
    .post('/api/v1/auth/challenge')
    .send({ publicKey: wallet.address, network: 'testnet' })
    .expect(200);
  const verify = await request(app)
    .post('/api/v1/auth/verify')
    .send({
      challengeId: challenge.body.challengeId,
      publicKey: wallet.address,
      network: 'testnet',
      purpose: 'LOGIN',
      signedMessage: wallet.signMessage(challenge.body.message),
    })
    .expect(200);
  return verify.body.accessToken;
}

function patchPreferences(app, token, body) {
  return request(app).patch('/api/v1/users/me/preferences').set(bearer(token)).send(body);
}

test('preference endpoints require authentication', async () => {
  const { app } = createPreferencesTestApp();
  const getResponse = await request(app).get('/api/v1/users/me/preferences');
  assert.equal(getResponse.status, 401);
  assert.equal(getResponse.body.error.code, 'UNAUTHENTICATED');

  const patchResponse = await request(app)
    .patch('/api/v1/users/me/preferences')
    .send({ theme: 'DARK' });
  assert.equal(patchResponse.status, 401);
  assert.equal(patchResponse.body.error.code, 'UNAUTHENTICATED');

  const badToken = await request(app)
    .get('/api/v1/users/me/preferences')
    .set(bearer('not-a-valid-token'));
  assert.equal(badToken.status, 401);
  assert.equal(badToken.body.error.code, 'UNAUTHENTICATED');
});

test('GET preferences returns defaults without inserting a row', async () => {
  const { app, preferencesRepository } = createPreferencesTestApp();
  const token = await authenticate(app, createWallet());

  const response = await request(app)
    .get('/api/v1/users/me/preferences')
    .set(bearer(token))
    .expect(200);
  assert.deepEqual(response.body, DEFAULT_PREFERENCES);
  assert.equal(preferencesRepository.records().length, 0);
});

test('PATCH applies partial updates, preserves unspecified fields and persists them', async () => {
  const { app, preferencesRepository } = createPreferencesTestApp();
  const token = await authenticate(app, createWallet());

  const first = await patchPreferences(app, token, {
    theme: 'DARK',
    saveConversations: false,
  }).expect(200);
  assert.deepEqual(first.body, {
    ...DEFAULT_PREFERENCES,
    theme: 'DARK',
    saveConversations: false,
  });

  const second = await patchPreferences(app, token, {
    analyticsOptIn: true,
    fiatCurrency: 'USD',
  }).expect(200);
  assert.deepEqual(second.body, {
    theme: 'DARK',
    language: 'en',
    fiatCurrency: 'USD',
    saveConversations: false,
    analyticsOptIn: true,
    notifications: null,
  });

  const read = await request(app)
    .get('/api/v1/users/me/preferences')
    .set(bearer(token))
    .expect(200);
  assert.deepEqual(read.body, second.body);
  assert.equal(preferencesRepository.records().length, 1);
});

test('PATCH supports explicit null updates and valid notifications objects', async () => {
  const { app } = createPreferencesTestApp();
  const token = await authenticate(app, createWallet());

  const setValues = await patchPreferences(app, token, {
    fiatCurrency: 'EUR',
    notifications: { ...NOTIFICATIONS },
    theme: 'LIGHT',
  }).expect(200);
  assert.deepEqual(setValues.body.notifications, NOTIFICATIONS);
  assert.deepEqual(Object.keys(setValues.body.notifications).sort(), [
    'limitWarnings',
    'paymentResults',
    'productNews',
    'securityAlerts',
  ]);
  assert.equal(setValues.body.fiatCurrency, 'EUR');

  const cleared = await patchPreferences(app, token, {
    fiatCurrency: null,
    notifications: null,
  }).expect(200);
  assert.deepEqual(cleared.body, {
    theme: 'LIGHT',
    language: 'en',
    fiatCurrency: null,
    saveConversations: true,
    analyticsOptIn: false,
    notifications: null,
  });
});

test('PATCH rejects unknown fields, invalid values and empty bodies with validation errors', async () => {
  const { app, preferencesRepository } = createPreferencesTestApp();
  const token = await authenticate(app, createWallet());

  const invalidBodies = [
    {},
    { userId: '11111111-1111-4111-8111-111111111111' },
    { theme: 'DARK', extra: true },
    { theme: 'BLUE' },
    { theme: null },
    { language: 'fr' },
    { language: 'en-US' },
    { fiatCurrency: 'usd' },
    { fiatCurrency: 'US' },
    { fiatCurrency: 'USDD' },
    { fiatCurrency: 123 },
    { saveConversations: 'false' },
    { saveConversations: null },
    { analyticsOptIn: 1 },
    { analyticsOptIn: null },
    { notifications: 'none' },
    { notifications: [] },
    { notifications: {} },
    { notifications: { ...NOTIFICATIONS, extra: true } },
    {
      notifications: {
        paymentResults: true,
        limitWarnings: false,
        securityAlerts: true,
      },
    },
    { notifications: { ...NOTIFICATIONS, paymentResults: 'true' } },
    { notifications: { ...NOTIFICATIONS, limitWarnings: 1 } },
    { notifications: { ...NOTIFICATIONS, securityAlerts: null } },
    { notifications: { ...NOTIFICATIONS, productNews: 0 } },
    { notifications: { ...NOTIFICATIONS, productNews: 'false' } },
  ];
  for (const body of invalidBodies) {
    const response = await patchPreferences(app, token, body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  }
  assert.equal(preferencesRepository.records().length, 0);

  const missingBody = await request(app).patch('/api/v1/users/me/preferences').set(bearer(token));
  assert.equal(missingBody.status, 400);
  assert.equal(missingBody.body.error.code, 'VALIDATION_ERROR');
});

test('disabling saveConversations does not delete or hide existing conversations', async () => {
  const conversationRepository = createInMemoryAiConversationRepository();
  const { app, authService } = createPreferencesTestApp({ conversationRepository });
  const token = await authenticate(app, createWallet());
  const session = await authService.authenticateAccessToken(token);
  const created = await conversationRepository.createConversation({
    userId: session.userId,
    title: 'Existing conversation',
    now: new Date('2026-12-19T11:00:00.000Z'),
  });

  const response = await patchPreferences(app, token, { saveConversations: false }).expect(200);
  assert.equal(response.body.saveConversations, false);

  const stored = await conversationRepository.findConversation(session.userId, created.id);
  assert.ok(stored);
  const list = await conversationRepository.listConversations(session.userId, {
    page: 1,
    limit: 20,
  });
  assert.equal(list.total, 1);
  assert.equal(list.items[0].id, created.id);
});

test('preferences are isolated per authenticated session user', async () => {
  const { app, preferencesRepository } = createPreferencesTestApp();
  const firstToken = await authenticate(app, createWallet());
  const secondToken = await authenticate(app, createWallet());

  await patchPreferences(app, firstToken, { theme: 'DARK', analyticsOptIn: true }).expect(200);

  const second = await request(app)
    .get('/api/v1/users/me/preferences')
    .set(bearer(secondToken))
    .expect(200);
  assert.deepEqual(second.body, DEFAULT_PREFERENCES);
  assert.equal(preferencesRepository.records().length, 1);
});

test('database failures return a safe 503 DATABASE_UNAVAILABLE response without leaks', async () => {
  const rawMarker = 'postgresql://user:db-secret-marker@db.internal/orbitpay';
  const failingRepository = {
    async findByUserId() {
      throw new Error(`${rawMarker} connection refused`);
    },
    async upsert() {
      throw new Error(`${rawMarker} connection refused`);
    },
  };
  const { app, capture } = createPreferencesTestApp({ preferencesRepository: failingRepository });
  const token = await authenticate(app, createWallet());

  const getResponse = await request(app).get('/api/v1/users/me/preferences').set(bearer(token));
  assert.equal(getResponse.status, 503);
  assert.equal(getResponse.body.error.code, 'DATABASE_UNAVAILABLE');
  assert.equal(
    getResponse.body.error.message,
    'User preferences are temporarily unavailable. Please try again later.',
  );

  const patchResponse = await patchPreferences(app, token, { theme: 'DARK' });
  assert.equal(patchResponse.status, 503);
  assert.equal(patchResponse.body.error.code, 'DATABASE_UNAVAILABLE');
  assert.equal(
    patchResponse.body.error.message,
    'User preferences are temporarily unavailable. Please try again later.',
  );

  const validationResponse = await patchPreferences(app, token, { theme: 'INVALID' });
  assert.equal(validationResponse.status, 400);
  assert.equal(validationResponse.body.error.code, 'VALIDATION_ERROR');

  await flushLogs();
  const logText = capture.text();
  assert.equal(logText.includes(rawMarker), false);
  assert.equal(logText.includes('db-secret-marker'), false);
  assert.equal(JSON.stringify(getResponse.body).includes(rawMarker), false);
  assert.equal(JSON.stringify(patchResponse.body).includes(rawMarker), false);
});

test('successful preference updates do not log preference values', async () => {
  const { app, capture } = createPreferencesTestApp();
  const token = await authenticate(app, createWallet());
  await patchPreferences(app, token, {
    theme: 'DARK',
    fiatCurrency: 'ZZZ',
    notifications: { ...NOTIFICATIONS },
  }).expect(200);
  await flushLogs();
  const logText = capture.text();
  assert.equal(logText.includes('"theme":"DARK"'), false);
  assert.equal(logText.includes('"fiatCurrency":"ZZZ"'), false);
  assert.equal(logText.includes('DARK'), false);
  assert.equal(logText.includes('ZZZ'), false);
});

test('preferences patch rate limit enforces threshold and identity isolation', async () => {
  const ctx = createPreferencesTestApp();
  const wallet = createWallet();
  const other = createWallet();
  const token = await authenticate(ctx.app, wallet);
  const otherToken = await authenticate(ctx.app, other);

  const first = await request(ctx.app)
    .patch('/api/v1/users/me/preferences')
    .set(bearer(token))
    .send({ theme: 'DARK' });
  assert.equal(first.status, 200);

  for (let i = 0; i < 29; i += 1) {
    const response = await request(ctx.app)
      .patch('/api/v1/users/me/preferences')
      .set(bearer(token))
      .send({ theme: 'DARK' });
    assert.equal(response.status, 200);
  }

  const limited = await request(ctx.app)
    .patch('/api/v1/users/me/preferences')
    .set(bearer(token))
    .send({ theme: 'DARK' });
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error.code, 'RATE_LIMITED');

  const allowed = await request(ctx.app)
    .patch('/api/v1/users/me/preferences')
    .set(bearer(otherToken))
    .send({ theme: 'DARK' });
  assert.equal(allowed.status, 200);
});

test('preferences endpoints reject unauthenticated requests', async () => {
  const ctx = createPreferencesTestApp();
  const response = await request(ctx.app).get('/api/v1/users/me/preferences');
  assert.equal(response.status, 401);
});

test('preferences rate limit fails closed without a store', async () => {
  const ctx = createPreferencesTestApp();
  const wallet = createWallet();
  const token = await authenticate(ctx.app, wallet);
  const noStore = createPreferencesTestApp({
    rateLimitStore: null,
    authRepository: ctx.authRepository,
    preferencesRepository: ctx.preferencesRepository,
  });
  const response = await request(noStore.app)
    .get('/api/v1/users/me/preferences')
    .set(bearer(token));
  assert.equal(response.status, 503);
  assert.equal(response.body.error.code, 'RATE_LIMIT_UNAVAILABLE');
});
