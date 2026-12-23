import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPrivateKey, sign as signWithKey } from 'node:crypto';
import request from 'supertest';
import { Keypair } from '@stellar/stellar-sdk';
import { createApp } from '../dist/app.js';
import { createAuthService } from '../dist/modules/auth/service.js';
import { createInMemoryAuthRepository } from '../dist/modules/auth/memory-repository.js';
import { createInMemoryPaymentRepository } from '../dist/modules/payments/memory-repository.js';
import { createPaymentsService } from '../dist/modules/payments/service.js';
import { reconcileExpiredAuthorizations } from '../dist/modules/payments/reconciliation.js';
import { createLogCapture, getTestConfig } from './helpers.mjs';

const APP_ORIGIN = 'http://localhost:5173';
const enabledEnv = { PAYMENTS_ENABLED: 'true' };
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const INTENT_KEY = '11111111-1111-4111-8111-111111111111';

function createWallet() {
  const keypair = Keypair.random();
  const privateKey = createPrivateKey({
    key: Buffer.concat([PKCS8_PREFIX, Buffer.from(keypair.rawSecretKey())]),
    format: 'der',
    type: 'pkcs8',
  });
  return {
    address: keypair.publicKey(),
    keypair,
    signMessage(message) {
      const hash = createHash('sha256')
        .update('Stellar Signed Message:\n')
        .update(message, 'utf8')
        .digest();
      return signWithKey(null, hash, privateKey).toString('base64');
    },
  };
}

function createFakeHorizon() {
  const accounts = new Map();
  const state = { baseFee: 100, baseReserve: 5_000_000, latestLedger: 1000 };
  return {
    accounts,
    state,
    setAccount(address, balance = '100.0000000') {
      accounts.set(address, {
        sequence: '1',
        subentryCount: 0,
        numSponsoring: 0,
        numSponsored: 0,
        balances: [{ assetType: 'native', balance, sellingLiabilities: '0.0000000' }],
      });
    },
    async loadAccount(address) {
      return accounts.get(address) ?? null;
    },
    async getBaseFeeStroops() {
      return state.baseFee;
    },
    async getBaseReserveStroops() {
      return state.baseReserve;
    },
    async getLatestLedger() {
      return state.latestLedger;
    },
    async getTransaction() {
      return null;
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

function createPaymentsTestApp(options = {}) {
  let current = new Date('2026-12-19T12:00:00.000Z');
  const clock = {
    now: () => new Date(current.getTime()),
    advance(ms) {
      current = new Date(current.getTime() + ms);
    },
  };
  const authRepository = options.authRepository ?? createInMemoryAuthRepository();
  const paymentRepository = options.paymentRepository ?? createInMemoryPaymentRepository();
  const horizon = options.horizon ?? createFakeHorizon();
  const rateLimitStore = createMemoryRateLimitStore();
  const config = getTestConfig({ APP_ORIGIN, ...(options.env ?? {}) });
  const authService = createAuthService({ config, repository: authRepository, now: clock.now });
  const paymentsService = createPaymentsService({
    config,
    repository: paymentRepository,
    horizon,
    now: clock.now,
  });
  const capture = createLogCapture();
  const app = createApp({
    config,
    logger: capture.logger,
    auth: { service: authService, rateLimitStore },
    payments: { service: paymentsService, authService, rateLimitStore },
  });
  return { app, clock, authRepository, paymentRepository, horizon, capture, config };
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

function bearer(token) {
  return { Authorization: `Bearer ${token}` };
}

async function createAuthorizedIntent(ctx, amount = '1.0000000', key = INTENT_KEY) {
  const wallet = createWallet();
  const recipient = createWallet();
  ctx.horizon.setAccount(wallet.address, '100.0000000');
  ctx.horizon.setAccount(recipient.address, '5.0000000');
  const token = await authenticate(ctx.app, wallet);
  const prepared = await request(ctx.app)
    .post('/api/v1/payments/intents')
    .set(bearer(token))
    .set('Idempotency-Key', key)
    .send({ recipient: recipient.address, assetCode: 'XLM', amount })
    .expect(201);
  const authorized = await request(ctx.app)
    .post(`/api/v1/payments/intents/${prepared.body.intent.id}/authorize`)
    .set(bearer(token))
    .expect(200);
  return { wallet, recipient, token, intentId: authorized.body.intent.id };
}

test('expired awaiting-approval intent is transitioned to EXPIRED and reservation released', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const { intentId } = await createAuthorizedIntent(ctx);
  assert.equal([...ctx.paymentRepository.usage().values()][0].reserved, '1.0000100');

  ctx.clock.advance(6 * 60 * 1000);
  const summary = await reconcileExpiredAuthorizations({
    repository: ctx.paymentRepository,
    now: ctx.clock.now,
  });
  assert.equal(summary.examined, 1);
  assert.equal(summary.expired, 1);
  assert.equal(summary.released, 1);
  assert.equal(summary.failed, 0);

  const intent = await ctx.paymentRepository.findIntentById(intentId);
  assert.equal(intent.status, 'EXPIRED');
  assert.equal([...ctx.paymentRepository.usage().values()][0].reserved, '0.0000000');

  const expiredEvent = ctx.paymentRepository
    .events()
    .find((e) => e.toStatus === 'EXPIRED' && e.actor === 'SYSTEM');
  assert.ok(expiredEvent);
  assert.equal(expiredEvent.fromStatus, 'AWAITING_APPROVAL');
  assert.deepEqual(expiredEvent.metadata, { reason: 'AUTHORIZATION_EXPIRED' });
});

test('repeated execution does not release twice', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const { intentId } = await createAuthorizedIntent(ctx);
  ctx.clock.advance(6 * 60 * 1000);

  const first = await reconcileExpiredAuthorizations({
    repository: ctx.paymentRepository,
    now: ctx.clock.now,
  });
  assert.equal(first.expired, 1);

  const second = await reconcileExpiredAuthorizations({
    repository: ctx.paymentRepository,
    now: ctx.clock.now,
  });
  assert.equal(second.examined, 0);
  assert.equal(second.expired, 0);
  assert.equal(second.released, 0);

  const intent = await ctx.paymentRepository.findIntentById(intentId);
  assert.equal(intent.status, 'EXPIRED');
  assert.equal([...ctx.paymentRepository.usage().values()][0].reserved, '0.0000000');
});

test('unexpired intent remains unchanged', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const { intentId } = await createAuthorizedIntent(ctx);
  const beforeUsage = [...ctx.paymentRepository.usage().values()][0].reserved;

  const summary = await reconcileExpiredAuthorizations({
    repository: ctx.paymentRepository,
    now: ctx.clock.now,
  });
  assert.equal(summary.examined, 0);
  assert.equal(summary.expired, 0);

  const intent = await ctx.paymentRepository.findIntentById(intentId);
  assert.equal(intent.status, 'AWAITING_APPROVAL');
  assert.equal([...ctx.paymentRepository.usage().values()][0].reserved, beforeUsage);
});

test('successful intent remains unchanged', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const { intentId } = await createAuthorizedIntent(ctx);
  await ctx.paymentRepository.transition({
    intentId,
    expected: ['AWAITING_APPROVAL'],
    patch: { status: 'SUCCESSFUL', resolvedAt: ctx.clock.now() },
    now: ctx.clock.now(),
  });

  ctx.clock.advance(6 * 60 * 1000);
  const summary = await reconcileExpiredAuthorizations({
    repository: ctx.paymentRepository,
    now: ctx.clock.now,
  });
  assert.equal(summary.examined, 0);
  const intent = await ctx.paymentRepository.findIntentById(intentId);
  assert.equal(intent.status, 'SUCCESSFUL');
});

test('rejected intent remains unchanged', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const { intentId } = await createAuthorizedIntent(ctx);
  await ctx.paymentRepository.transition({
    intentId,
    expected: ['AWAITING_APPROVAL'],
    patch: { status: 'REJECTED_BY_USER', resolvedAt: ctx.clock.now() },
    now: ctx.clock.now(),
    reservationAction: 'release',
  });

  ctx.clock.advance(6 * 60 * 1000);
  await reconcileExpiredAuthorizations({ repository: ctx.paymentRepository, now: ctx.clock.now });
  const intent = await ctx.paymentRepository.findIntentById(intentId);
  assert.equal(intent.status, 'REJECTED_BY_USER');
});

test('already released reservation is not released again', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const { intentId } = await createAuthorizedIntent(ctx);
  await ctx.paymentRepository.transition({
    intentId,
    expected: ['AWAITING_APPROVAL'],
    patch: { status: 'AWAITING_APPROVAL' },
    now: ctx.clock.now(),
    reservationAction: 'release',
  });
  assert.equal([...ctx.paymentRepository.usage().values()][0].reserved, '0.0000000');

  ctx.clock.advance(6 * 60 * 1000);
  const summary = await reconcileExpiredAuthorizations({
    repository: ctx.paymentRepository,
    now: ctx.clock.now,
  });
  assert.equal(summary.expired, 1);
  assert.equal(summary.released, 0);
  assert.equal([...ctx.paymentRepository.usage().values()][0].reserved, '0.0000000');
});

test('concurrent workers cannot double-release', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const { intentId } = await createAuthorizedIntent(ctx);
  ctx.clock.advance(6 * 60 * 1000);

  const [a, b] = await Promise.all([
    reconcileExpiredAuthorizations({ repository: ctx.paymentRepository, now: ctx.clock.now }),
    reconcileExpiredAuthorizations({ repository: ctx.paymentRepository, now: ctx.clock.now }),
  ]);

  assert.equal(a.expired + b.expired, 1);
  assert.equal([...ctx.paymentRepository.usage().values()][0].reserved, '0.0000000');

  const intent = await ctx.paymentRepository.findIntentById(intentId);
  assert.equal(intent.status, 'EXPIRED');
});

test('repository transaction failure is handled safely', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const { intentId } = await createAuthorizedIntent(ctx);
  ctx.clock.advance(6 * 60 * 1000);

  const base = ctx.paymentRepository;
  const failing = {
    ...base,
    async transition() {
      throw new Error('transaction failed');
    },
  };

  const summary = await reconcileExpiredAuthorizations({ repository: failing, now: ctx.clock.now });
  assert.equal(summary.examined, 1);
  assert.equal(summary.expired, 0);
  assert.equal(summary.failed, 1);
  assert.equal(summary.errors.length, 1);
  assert.equal(summary.errors[0].intentId, intentId);
});

test('one failed record does not hide other processing results', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  await createAuthorizedIntent(ctx, '1', INTENT_KEY);

  const wallet2 = createWallet();
  const recipient2 = createWallet();
  ctx.horizon.setAccount(wallet2.address, '100.0000000');
  ctx.horizon.setAccount(recipient2.address, '5.0000000');
  const token2 = await authenticate(ctx.app, wallet2);
  const prepared2 = await request(ctx.app)
    .post('/api/v1/payments/intents')
    .set(bearer(token2))
    .set('Idempotency-Key', '22222222-2222-4222-8222-222222222222')
    .send({ recipient: recipient2.address, assetCode: 'XLM', amount: '1' })
    .expect(201);
  await request(ctx.app)
    .post(`/api/v1/payments/intents/${prepared2.body.intent.id}/authorize`)
    .set(bearer(token2))
    .expect(200);

  ctx.clock.advance(6 * 60 * 1000);

  const base = ctx.paymentRepository;
  let calls = 0;
  const failing = {
    ...base,
    async transition(input) {
      calls += 1;
      if (calls === 1) throw new Error('transaction failed');
      return base.transition(input);
    },
  };

  const summary = await reconcileExpiredAuthorizations({ repository: failing, now: ctx.clock.now });
  assert.equal(summary.examined, 2);
  assert.equal(summary.failed, 1);
  assert.equal(summary.expired, 1);
  assert.equal(summary.errors.length, 1);
});

test('spending usage accounting remains consistent after reconciliation', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  await createAuthorizedIntent(ctx);
  ctx.clock.advance(6 * 60 * 1000);

  await reconcileExpiredAuthorizations({ repository: ctx.paymentRepository, now: ctx.clock.now });
  const usage = [...ctx.paymentRepository.usage().values()][0];
  assert.equal(usage.reserved, '0.0000000');
  assert.equal(usage.used, '0.0000000');
});

test('missing spending usage row is reported without releasing or exposing raw errors', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const { intentId } = await createAuthorizedIntent(ctx);
  ctx.clock.advance(6 * 60 * 1000);

  const base = ctx.paymentRepository;
  const failing = {
    ...base,
    async transition() {
      throw new Error('SPENDING_USAGE_ROW_MISSING');
    },
  };

  const summary = await reconcileExpiredAuthorizations({ repository: failing, now: ctx.clock.now });
  assert.equal(summary.examined, 1);
  assert.equal(summary.expired, 0);
  assert.equal(summary.released, 0);
  assert.equal(summary.failed, 1);
  assert.equal(summary.errors[0].intentId, intentId);
  assert.equal(summary.errors[0].message, 'SPENDING_USAGE_ROW_MISSING');

  const intent = await ctx.paymentRepository.findIntentById(intentId);
  assert.equal(intent.status, 'AWAITING_APPROVAL');
});

test('raw repository errors are not exposed in reconciliation results', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  await createAuthorizedIntent(ctx);
  ctx.clock.advance(6 * 60 * 1000);

  const base = ctx.paymentRepository;
  const failing = {
    ...base,
    async transition() {
      throw new Error('database password=secret-token-value');
    },
  };

  const summary = await reconcileExpiredAuthorizations({ repository: failing, now: ctx.clock.now });
  assert.equal(summary.failed, 1);
  assert.equal(summary.errors[0].message, 'RECONCILIATION_FAILED');
  assert.notEqual(summary.errors[0].message, 'database password=secret-token-value');
});
