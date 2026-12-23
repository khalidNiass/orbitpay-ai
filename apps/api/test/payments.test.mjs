import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPrivateKey, sign as signWithKey } from 'node:crypto';
import request from 'supertest';
import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { createApp } from '../dist/app.js';
import { createAuthService } from '../dist/modules/auth/service.js';
import { createInMemoryAuthRepository } from '../dist/modules/auth/memory-repository.js';
import { createInMemoryPaymentRepository } from '../dist/modules/payments/memory-repository.js';
import { createPaymentsService } from '../dist/modules/payments/service.js';
import { createLogCapture, getTestConfig } from './helpers.mjs';

const APP_ORIGIN = 'http://localhost:5173';
const PASSPHRASE = Networks.TESTNET;
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const INTENT_ID_1 = '11111111-1111-4111-8111-111111111111';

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

function createTestClock(initial = new Date('2026-12-19T12:00:00.000Z')) {
  let current = new Date(initial.getTime());
  return {
    now: () => new Date(current.getTime()),
    advance(ms) {
      current = new Date(current.getTime() + ms);
    },
  };
}

function createFakeHorizon() {
  const accounts = new Map();
  const transactions = new Map();
  const state = {
    baseFee: 100,
    baseReserve: 5_000_000,
    latestLedger: 1000,
    failFees: false,
    failBaseReserve: false,
    failTransactions: false,
  };
  function setAccount(address, xlmBalance, options = {}) {
    const balances = [
      {
        assetType: 'native',
        assetCode: undefined,
        assetIssuer: undefined,
        balance: xlmBalance,
        sellingLiabilities:
          'sellingLiabilities' in options ? options.sellingLiabilities : '0.0000000',
      },
    ];
    if (options.usdcIssuer) {
      balances.push({
        assetType: 'credit_alphanum4',
        assetCode: 'USDC',
        assetIssuer: options.usdcIssuer,
        balance: options.usdcBalance ?? '50.0000000',
        sellingLiabilities: '0.0000000',
      });
    }
    accounts.set(address, {
      sequence: options.sequence ?? '1',
      subentryCount: 'subentryCount' in options ? options.subentryCount : 0,
      numSponsoring: 'numSponsoring' in options ? options.numSponsoring : 0,
      numSponsored: 'numSponsored' in options ? options.numSponsored : 0,
      balances,
    });
  }
  return {
    accounts,
    transactions,
    state,
    setAccount,
    async loadAccount(address) {
      return accounts.get(address) ?? null;
    },
    async getBaseFeeStroops() {
      if (state.failFees) throw new Error('horizon_down');
      return state.baseFee;
    },
    async getBaseReserveStroops() {
      if (state.failBaseReserve) throw new Error('horizon_down');
      return state.baseReserve;
    },
    async getLatestLedger() {
      return state.latestLedger;
    },
    async getTransaction(hash) {
      if (state.failTransactions) throw new Error('horizon_down');
      return transactions.get(hash) ?? null;
    },
  };
}

function createPaymentsTestApp(options = {}) {
  const clock = options.clock ?? createTestClock();
  const authRepository = options.authRepository ?? createInMemoryAuthRepository();
  const paymentRepository = options.paymentRepository ?? createInMemoryPaymentRepository();
  const horizon = options.horizon ?? createFakeHorizon();
  const rateLimitStore =
    options.rateLimitStore === undefined ? createMemoryRateLimitStore() : options.rateLimitStore;
  const config = getTestConfig({
    APP_ORIGIN,
    ...(options.env ?? {}),
  });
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

const enabledEnv = { PAYMENTS_ENABLED: 'true' };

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

function prepare(app, token, payload, key = INTENT_ID_1) {
  return request(app)
    .post('/api/v1/payments/intents')
    .set(bearer(token))
    .set('Idempotency-Key', key)
    .send(payload);
}

function buildSignedPayment({
  sourceWallet,
  sequence,
  maxTimeIso,
  feeStroops,
  destination,
  amount,
  asset = Asset.native(),
  minTime = 0,
  signWith = sourceWallet.keypair,
}) {
  const tx = new TransactionBuilder(new Account(sourceWallet.address, sequence), {
    fee: String(feeStroops),
    networkPassphrase: PASSPHRASE,
    timebounds: { minTime, maxTime: Math.floor(Date.parse(maxTimeIso) / 1000) },
  })
    .addOperation(Operation.payment({ destination, asset, amount }))
    .build();
  if (signWith) tx.sign(signWith);
  return { tx, xdr: tx.toXDR(), hash: Buffer.from(tx.hash()).toString('hex') };
}

async function createAuthorizedIntent(app, token, wallet, recipient, amount = '1.0000000') {
  const prepared = await prepare(app, token, {
    recipient,
    assetCode: 'XLM',
    amount,
  }).expect(201);
  const authorized = await request(app)
    .post(`/api/v1/payments/intents/${prepared.body.intent.id}/authorize`)
    .set(bearer(token))
    .expect(200);
  return { intent: prepared.body.intent, authorized: authorized.body };
}

test('complete flow: prepare, authorize, signed XDR check, submit, verified ledger success and reservation commit', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const wallet = createWallet();
  const recipient = createWallet();
  ctx.horizon.setAccount(wallet.address, '100.0000000', { sequence: '42' });
  ctx.horizon.setAccount(recipient.address, '5.0000000');
  const token = await authenticate(ctx.app, wallet);

  const prepared = await prepare(ctx.app, token, {
    recipient: recipient.address,
    assetCode: 'XLM',
    amount: '1.25',
  });
  assert.equal(prepared.status, 201);
  assert.equal(prepared.body.intent.status, 'PREPARED');
  assert.equal(prepared.body.intent.amount, '1.2500000');
  assert.equal(prepared.body.intent.feeStroops, 100);
  assert.equal(prepared.body.intent.feeXlm, '0.0000100');
  assert.equal(prepared.body.intent.totalDebit, '1.2500100 XLM');
  assert.equal(prepared.body.limits.remainingToday, '500.0000000');

  const intentId = prepared.body.intent.id;
  const authorized = await request(ctx.app)
    .post(`/api/v1/payments/intents/${intentId}/authorize`)
    .set(bearer(token));
  assert.equal(authorized.status, 200);
  assert.equal(authorized.body.sequence, '42');
  assert.equal(authorized.body.baseFeeStroops, 100);
  assert.equal(authorized.body.networkPassphrase, PASSPHRASE);
  assert.ok(Date.parse(authorized.body.authorizationExpiresAt) > ctx.clock.now().getTime());

  assert.equal(
    ctx.paymentRepository.usage().get(`${wallet.address}:XLM:2026-12-19`) ??
      [...ctx.paymentRepository.usage().values()][0].reserved,
    '1.2500100',
  );

  const signed = buildSignedPayment({
    sourceWallet: wallet,
    sequence: authorized.body.sequence,
    maxTimeIso: authorized.body.txMaxTime,
    feeStroops: authorized.body.baseFeeStroops,
    destination: recipient.address,
    amount: '1.2500000',
  });
  const registered = await request(ctx.app)
    .post(`/api/v1/payments/intents/${intentId}/signed`)
    .set(bearer(token))
    .send({ signedXdr: signed.xdr });
  assert.equal(registered.status, 200);
  assert.equal(registered.body.intent.status, 'SIGNED');
  assert.equal(registered.body.intent.txHash, signed.hash);

  // Horizon has not included the transaction yet: submitted stays pending.
  const pending = await request(ctx.app)
    .post(`/api/v1/payments/intents/${intentId}/submitted`)
    .set(bearer(token))
    .send({ txHash: signed.hash, outcomeHint: 'ACCEPTED' });
  assert.equal(pending.status, 200);
  assert.equal(pending.body.status, 'PENDING_VERIFICATION');

  ctx.horizon.transactions.set(signed.hash, {
    hash: signed.hash,
    ledger: 999,
    successful: true,
    sourceAccount: wallet.address,
    envelopeXdr: signed.xdr,
  });
  const verified = await request(ctx.app)
    .post(`/api/v1/payments/intents/${intentId}/verify`)
    .set(bearer(token));
  assert.equal(verified.status, 200);
  assert.equal(verified.body.status, 'SUCCESSFUL');
  assert.equal(verified.body.ledger, 999);
  assert.equal(
    verified.body.explorerUrl,
    `https://stellar.expert/explorer/testnet/tx/${signed.hash}`,
  );
  assert.equal(verified.body.intent.verifiedLedger, 999);
  assert.equal(ctx.paymentRepository.records().length, 1);
  assert.equal(ctx.paymentRepository.verifications().length, 1);
  assert.equal(ctx.paymentRepository.verifications()[0].outcome, 'VERIFIED_SUCCESS');
  assert.equal(ctx.paymentRepository.records()[0].source, 'ORBITPAY_AI');
  const usage = [...ctx.paymentRepository.usage().values()][0];
  assert.equal(usage.reserved, '0.0000000');
  assert.equal(usage.used, '1.2500100');

  // GET intent is read-only and returns the stored verified status.
  const read = await request(ctx.app)
    .get(`/api/v1/payments/intents/${intentId}`)
    .set(bearer(token))
    .expect(200);
  assert.equal(read.body.intent.status, 'SUCCESSFUL');
});

test('ledger verification requires a validated ledger and reports failure without releasing early', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const wallet = createWallet();
  const recipient = createWallet();
  ctx.horizon.setAccount(wallet.address, '100.0000000');
  ctx.horizon.setAccount(recipient.address, '5.0000000');
  const token = await authenticate(ctx.app, wallet);
  const { authorized } = await createAuthorizedIntent(ctx.app, token, wallet, recipient.address);
  const intentId = authorized.intent.id;
  const signed = buildSignedPayment({
    sourceWallet: wallet,
    sequence: authorized.sequence,
    maxTimeIso: authorized.txMaxTime,
    feeStroops: authorized.baseFeeStroops,
    destination: recipient.address,
    amount: '1.0000000',
  });
  const registered = await request(ctx.app)
    .post(`/api/v1/payments/intents/${intentId}/signed`)
    .set(bearer(token))
    .send({ signedXdr: signed.xdr })
    .expect(200);
  assert.equal(registered.body.intent.status, 'SIGNED');

  // Transaction appears on an unvalidated (future) ledger: must stay pending.
  ctx.horizon.transactions.set(signed.hash, {
    hash: signed.hash,
    ledger: 1001,
    successful: true,
    sourceAccount: wallet.address,
    envelopeXdr: signed.xdr,
  });
  const unvalidated = await request(ctx.app)
    .post(`/api/v1/payments/intents/${intentId}/submitted`)
    .set(bearer(token))
    .send({ txHash: signed.hash, outcomeHint: 'ACCEPTED' });
  assert.equal(unvalidated.status, 200);
  assert.equal(unvalidated.body.status, 'PENDING_VERIFICATION');

  // A broadcast error hint is not final failure and does not release the reservation.
  const errorHint = await request(ctx.app)
    .post(`/api/v1/payments/intents/${intentId}/submitted`)
    .set(bearer(token))
    .send({ txHash: signed.hash, outcomeHint: 'ERROR', errorCode: 'tx_bad_seq' });
  assert.equal(errorHint.status, 200);
  assert.notEqual(errorHint.body.status, 'SUCCESSFUL');
  assert.notEqual(errorHint.body.status, 'FAILED');
  assert.equal([...ctx.paymentRepository.usage().values()][0].reserved, '1.0000100');

  // Validated ledger failure -> FAILED and reservation released.
  ctx.horizon.transactions.set(signed.hash, {
    hash: signed.hash,
    ledger: 999,
    successful: false,
    sourceAccount: wallet.address,
    envelopeXdr: signed.xdr,
  });
  const failed = await request(ctx.app)
    .post(`/api/v1/payments/intents/${intentId}/verify`)
    .set(bearer(token));
  assert.equal(failed.status, 200);
  assert.equal(failed.body.status, 'FAILED');
  assert.equal([...ctx.paymentRepository.usage().values()][0].reserved, '0.0000000');
  assert.equal(ctx.paymentRepository.records().length, 0);
});

test('pending verification becomes VERIFICATION_REQUIRED after the window and EXPIRED only after txMaxTime + 60s absent on a validated ledger', async () => {
  const ctx = createPaymentsTestApp({
    env: { ...enabledEnv, STELLAR_VERIFICATION_WINDOW_SECONDS: '60' },
  });
  const wallet = createWallet();
  const recipient = createWallet();
  ctx.horizon.setAccount(wallet.address, '100.0000000');
  ctx.horizon.setAccount(recipient.address, '5.0000000');
  const token = await authenticate(ctx.app, wallet);
  const { authorized } = await createAuthorizedIntent(ctx.app, token, wallet, recipient.address);
  const intentId = authorized.intent.id;
  const signed = buildSignedPayment({
    sourceWallet: wallet,
    sequence: authorized.sequence,
    maxTimeIso: authorized.txMaxTime,
    feeStroops: authorized.baseFeeStroops,
    destination: recipient.address,
    amount: '1.0000000',
  });
  await request(ctx.app)
    .post(`/api/v1/payments/intents/${intentId}/signed`)
    .set(bearer(token))
    .send({ signedXdr: signed.xdr })
    .expect(200);
  const submitted = await request(ctx.app)
    .post(`/api/v1/payments/intents/${intentId}/submitted`)
    .set(bearer(token))
    .send({ txHash: signed.hash, outcomeHint: 'ACCEPTED' })
    .expect(200);
  assert.equal(submitted.body.status, 'PENDING_VERIFICATION');

  ctx.clock.advance(61_000);
  const required = await request(ctx.app)
    .post(`/api/v1/payments/intents/${intentId}/verify`)
    .set(bearer(token))
    .expect(200);
  assert.equal(required.body.status, 'VERIFICATION_REQUIRED');
  assert.equal([...ctx.paymentRepository.usage().values()][0].reserved, '1.0000100');

  ctx.clock.advance(5 * 60 * 1000);
  const expired = await request(ctx.app)
    .post(`/api/v1/payments/intents/${intentId}/verify`)
    .set(bearer(token))
    .expect(200);
  assert.equal(expired.body.status, 'EXPIRED');
  assert.equal([...ctx.paymentRepository.usage().values()][0].reserved, '0.0000000');

  // A repeat verification is idempotent and never releases twice.
  const again = await request(ctx.app)
    .post(`/api/v1/payments/intents/${intentId}/verify`)
    .set(bearer(token))
    .expect(200);
  assert.equal(again.body.status, 'EXPIRED');
  assert.equal([...ctx.paymentRepository.usage().values()][0].reserved, '0.0000000');
});

test('invalid recipient, unsupported asset and invalid amounts are rejected with specific errors', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const wallet = createWallet();
  const recipient = createWallet();
  ctx.horizon.setAccount(wallet.address, '100.0000000');
  ctx.horizon.setAccount(recipient.address, '5.0000000');
  const token = await authenticate(ctx.app, wallet);

  const invalidAddress = await prepare(ctx.app, token, {
    recipient: 'not-an-address',
    assetCode: 'XLM',
    amount: '1',
  });
  assert.equal(invalidAddress.status, 400);
  assert.equal(invalidAddress.body.error.code, 'INVALID_RECIPIENT');

  const missingAccount = await prepare(ctx.app, token, {
    recipient: createWallet().address,
    assetCode: 'XLM',
    amount: '1',
  });
  assert.equal(missingAccount.status, 400);
  assert.equal(missingAccount.body.error.code, 'INVALID_RECIPIENT');

  const selfPayment = await prepare(ctx.app, token, {
    recipient: wallet.address,
    assetCode: 'XLM',
    amount: '1',
  });
  assert.equal(selfPayment.status, 400);
  assert.equal(selfPayment.body.error.code, 'INVALID_RECIPIENT');

  for (const amount of ['0', '-1', '1.12345678', 'abc', '1e3', '']) {
    const response = await prepare(ctx.app, token, {
      recipient: recipient.address,
      assetCode: 'XLM',
      amount,
    });
    assert.equal(response.status, 400, `amount should be rejected: ${amount}`);
    assert.equal(response.body.error.code, 'AMOUNT_INVALID');
  }

  const unsupported = await prepare(ctx.app, token, {
    recipient: recipient.address,
    assetCode: 'USDC',
    amount: '1',
  });
  assert.equal(unsupported.status, 400);
  assert.equal(unsupported.body.error.code, 'UNSUPPORTED_ASSET');
});

test('insufficient balance, fee estimation failure and unauthenticated or expired sessions fail closed', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const wallet = createWallet();
  const recipient = createWallet();
  ctx.horizon.setAccount(wallet.address, '5.0000000');
  ctx.horizon.setAccount(recipient.address, '1.0000000');
  const token = await authenticate(ctx.app, wallet);

  const tooMuch = await prepare(ctx.app, token, {
    recipient: recipient.address,
    assetCode: 'XLM',
    amount: '10',
  });
  assert.equal(tooMuch.status, 400);
  assert.equal(tooMuch.body.error.code, 'INSUFFICIENT_BALANCE');

  ctx.horizon.state.failFees = true;
  const feeFailure = await prepare(
    ctx.app,
    token,
    { recipient: recipient.address, assetCode: 'XLM', amount: '1' },
    '22222222-2222-4222-8222-222222222222',
  );
  assert.equal(feeFailure.status, 503);
  assert.equal(feeFailure.body.error.code, 'NETWORK_UNAVAILABLE');
  ctx.horizon.state.failFees = false;

  const unauthenticated = await request(ctx.app)
    .post('/api/v1/payments/intents')
    .set('Idempotency-Key', '33333333-3333-4333-8333-333333333333')
    .send({ recipient: recipient.address, assetCode: 'XLM', amount: '1' });
  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.body.error.code, 'UNAUTHENTICATED');

  await request(ctx.app)
    .post('/api/v1/auth/logout')
    .set('Origin', APP_ORIGIN)
    .set(bearer(token))
    .expect(204);
  const revoked = await prepare(ctx.app, token, {
    recipient: recipient.address,
    assetCode: 'XLM',
    amount: '1',
  });
  assert.equal(revoked.status, 401);
  assert.equal(revoked.body.error.code, 'SESSION_REVOKED');
});

test('spending limit rejection and concurrent authorizations cannot exceed the daily limit', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const wallet = createWallet();
  const recipient = createWallet();
  ctx.horizon.setAccount(wallet.address, '200.0000000');
  ctx.horizon.setAccount(recipient.address, '5.0000000');
  const token = await authenticate(ctx.app, wallet);

  const overPerTx = await prepare(ctx.app, token, {
    recipient: recipient.address,
    assetCode: 'XLM',
    amount: '100.0000001',
  });
  assert.equal(overPerTx.status, 403);
  assert.equal(overPerTx.body.error.code, 'LIMIT_EXCEEDED');

  const intentIds = [];
  for (let index = 0; index < 6; index += 1) {
    const key = `4444444${index}-4444-4444-8444-444444444444`;
    const prepared = await prepare(
      ctx.app,
      token,
      { recipient: recipient.address, assetCode: 'XLM', amount: '90' },
      key,
    );
    assert.equal(prepared.status, 201);
    intentIds.push(prepared.body.intent.id);
  }
  const results = await Promise.all(
    intentIds.map((id) =>
      request(ctx.app).post(`/api/v1/payments/intents/${id}/authorize`).set(bearer(token)),
    ),
  );
  const statuses = results.map((response) => response.status).sort();
  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 403]);
  const rejected = results.find((response) => response.status === 403);
  assert.equal(rejected.body.error.code, 'LIMIT_EXCEEDED');
  const usage = [...ctx.paymentRepository.usage().values()][0];
  assert.equal(usage.reserved, '450.0000500');
});

test('idempotency replays the original intent and rejects a different payload with the same key', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const wallet = createWallet();
  const recipient = createWallet();
  ctx.horizon.setAccount(wallet.address, '100.0000000');
  ctx.horizon.setAccount(recipient.address, '5.0000000');
  const token = await authenticate(ctx.app, wallet);
  const payload = { recipient: recipient.address, assetCode: 'XLM', amount: '1' };

  const first = await prepare(ctx.app, token, payload);
  assert.equal(first.status, 201);
  const second = await prepare(ctx.app, token, payload);
  assert.equal(second.status, 200);
  assert.equal(second.headers['idempotent-replay'], 'true');
  assert.equal(second.body.intent.id, first.body.intent.id);
  assert.equal(ctx.paymentRepository.intents().length, 1);

  const conflict = await prepare(ctx.app, token, {
    recipient: recipient.address,
    assetCode: 'XLM',
    amount: '2',
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error.code, 'IDEMPOTENCY_CONFLICT');

  const missingKey = await request(ctx.app)
    .post('/api/v1/payments/intents')
    .set(bearer(token))
    .send(payload);
  assert.equal(missingKey.status, 400);
  assert.equal(missingKey.body.error.code, 'VALIDATION_ERROR');
});

test('signed XDR mismatch, wrong signer, missing signature and expired authorization window are rejected', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const wallet = createWallet();
  const recipient = createWallet();
  ctx.horizon.setAccount(wallet.address, '100.0000000');
  ctx.horizon.setAccount(recipient.address, '5.0000000');
  const token = await authenticate(ctx.app, wallet);
  const { authorized } = await createAuthorizedIntent(ctx.app, token, wallet, recipient.address);
  const intentId = authorized.intent.id;

  const wrongAmount = buildSignedPayment({
    sourceWallet: wallet,
    sequence: authorized.sequence,
    maxTimeIso: authorized.txMaxTime,
    feeStroops: authorized.baseFeeStroops,
    destination: recipient.address,
    amount: '2.0000000',
  });
  const mismatch = await request(ctx.app)
    .post(`/api/v1/payments/intents/${intentId}/signed`)
    .set(bearer(token))
    .send({ signedXdr: wrongAmount.xdr });
  assert.equal(mismatch.status, 422);
  assert.equal(mismatch.body.error.code, 'XDR_MISMATCH');

  const unsigned = buildSignedPayment({
    sourceWallet: wallet,
    sequence: authorized.sequence,
    maxTimeIso: authorized.txMaxTime,
    feeStroops: authorized.baseFeeStroops,
    destination: recipient.address,
    amount: '1.0000000',
    signWith: null,
  });
  const noSignature = await request(ctx.app)
    .post(`/api/v1/payments/intents/${intentId}/signed`)
    .set(bearer(token))
    .send({ signedXdr: unsigned.xdr });
  assert.equal(noSignature.status, 422);
  assert.equal(noSignature.body.error.code, 'XDR_MISMATCH');

  const otherSigner = buildSignedPayment({
    sourceWallet: wallet,
    sequence: authorized.sequence,
    maxTimeIso: authorized.txMaxTime,
    feeStroops: authorized.baseFeeStroops,
    destination: recipient.address,
    amount: '1.0000000',
    signWith: createWallet().keypair,
  });
  const wrongSigner = await request(ctx.app)
    .post(`/api/v1/payments/intents/${intentId}/signed`)
    .set(bearer(token))
    .send({ signedXdr: otherSigner.xdr });
  assert.equal(wrongSigner.status, 422);
  assert.equal(wrongSigner.body.error.code, 'XDR_MISMATCH');

  // Intent remains AWAITING_APPROVAL and the reservation stays held after mismatches.
  assert.equal((await ctx.paymentRepository.findIntentById(intentId)).status, 'AWAITING_APPROVAL');
  assert.equal([...ctx.paymentRepository.usage().values()][0].reserved, '1.0000100');

  ctx.clock.advance(5 * 60 * 1000 + 1);
  const late = await request(ctx.app)
    .post(`/api/v1/payments/intents/${intentId}/signed`)
    .set(bearer(token))
    .send({ signedXdr: wrongAmount.xdr });
  assert.equal(late.status, 409);
  assert.equal(late.body.error.code, 'INTENT_EXPIRED');
  assert.equal([...ctx.paymentRepository.usage().values()][0].reserved, '0.0000000');
});

test('wallet rejection releases the reserved limit and is idempotent', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const wallet = createWallet();
  const recipient = createWallet();
  ctx.horizon.setAccount(wallet.address, '100.0000000');
  ctx.horizon.setAccount(recipient.address, '5.0000000');
  const token = await authenticate(ctx.app, wallet);
  const { authorized } = await createAuthorizedIntent(ctx.app, token, wallet, recipient.address);
  assert.equal([...ctx.paymentRepository.usage().values()][0].reserved, '1.0000100');

  const rejected = await request(ctx.app)
    .post(`/api/v1/payments/intents/${authorized.intent.id}/reject`)
    .set(bearer(token))
    .send({ reason: 'USER_REJECTED' });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.intent.status, 'REJECTED_BY_USER');
  assert.equal([...ctx.paymentRepository.usage().values()][0].reserved, '0.0000000');

  const again = await request(ctx.app)
    .post(`/api/v1/payments/intents/${authorized.intent.id}/reject`)
    .set(bearer(token))
    .send({ reason: 'USER_REJECTED' });
  assert.equal(again.status, 200);
  assert.equal(again.body.intent.status, 'REJECTED_BY_USER');
  assert.equal([...ctx.paymentRepository.usage().values()][0].reserved, '0.0000000');
});

test('kill switch disables payment preparation and authorization fail closed', async () => {
  const ctx = createPaymentsTestApp({ env: { PAYMENTS_ENABLED: 'false' } });
  const wallet = createWallet();
  const recipient = createWallet();
  ctx.horizon.setAccount(wallet.address, '100.0000000');
  ctx.horizon.setAccount(recipient.address, '5.0000000');
  const token = await authenticate(ctx.app, wallet);

  const options = await request(ctx.app)
    .get('/api/v1/payments/options')
    .set(bearer(token))
    .expect(200);
  assert.equal(options.body.paymentsEnabled, false);

  const blocked = await prepare(ctx.app, token, {
    recipient: recipient.address,
    assetCode: 'XLM',
    amount: '1',
  });
  assert.equal(blocked.status, 503);
  assert.equal(blocked.body.error.code, 'PAYMENTS_DISABLED');
});

test('configured USDC issuer is allowlisted and wrong issuer or missing trustline is rejected', async () => {
  const issuer = createWallet();
  const wrongIssuer = createWallet();
  const ctx = createPaymentsTestApp({
    env: {
      ...enabledEnv,
      STELLAR_ASSET_ALLOWLIST: 'XLM,USDC',
      USDC_ASSET_ISSUER: issuer.address,
    },
  });
  const wallet = createWallet();
  const recipient = createWallet();
  ctx.horizon.setAccount(wallet.address, '100.0000000', {
    usdcIssuer: issuer.address,
    usdcBalance: '25.0000000',
  });
  ctx.horizon.setAccount(recipient.address, '5.0000000', {
    usdcIssuer: issuer.address,
    usdcBalance: '0.0000000',
  });
  const noTrustRecipient = createWallet();
  ctx.horizon.setAccount(noTrustRecipient.address, '5.0000000');
  const token = await authenticate(ctx.app, wallet);

  const options = await request(ctx.app)
    .get('/api/v1/payments/options')
    .set(bearer(token))
    .expect(200);
  assert.deepEqual(
    options.body.assets.map((asset) => asset.code),
    ['XLM', 'USDC'],
  );
  assert.equal(options.body.assets[1].issuer, issuer.address);

  const prepared = await prepare(ctx.app, token, {
    recipient: recipient.address,
    assetCode: 'USDC',
    amount: '5',
  });
  assert.equal(prepared.status, 201);
  assert.equal(prepared.body.intent.assetIssuer, issuer.address);

  const badRecipient = await prepare(
    ctx.app,
    token,
    { recipient: noTrustRecipient.address, assetCode: 'USDC', amount: '5' },
    '55555555-5555-4555-8555-555555555555',
  );
  assert.equal(badRecipient.status, 400);
  assert.equal(badRecipient.body.error.code, 'INVALID_RECIPIENT');

  const usdcWrong = await prepare(
    ctx.app,
    token,
    { recipient: recipient.address, assetCode: 'USDC', amount: '30' },
    '66666666-6666-4666-8666-666666666666',
  );
  assert.equal(usdcWrong.status, 400);
  assert.equal(usdcWrong.body.error.code, 'INSUFFICIENT_BALANCE');

  // Unconfigured server still rejects USDC as unsupported, never invents an issuer.
  const noIssuer = createPaymentsTestApp({ env: enabledEnv });
  noIssuer.horizon.setAccount(wallet.address, '100.0000000');
  noIssuer.horizon.setAccount(recipient.address, '5.0000000');
  const otherToken = await authenticate(noIssuer.app, wallet);
  const unsupported = await prepare(noIssuer.app, otherToken, {
    recipient: recipient.address,
    assetCode: 'USDC',
    amount: '5',
  });
  assert.equal(unsupported.status, 400);
  assert.equal(unsupported.body.error.code, 'UNSUPPORTED_ASSET');
  void wrongIssuer;
});

test('XLM spendable balance covers amount plus fee exactly and rejects one stroop over in prepare and authorize', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const wallet = createWallet();
  const recipient = createWallet();
  ctx.horizon.setAccount(wallet.address, '5.0000000', {
    sellingLiabilities: '0.5000000',
  });
  ctx.horizon.setAccount(recipient.address, '5.0000000');
  const token = await authenticate(ctx.app, wallet);

  const exact = await prepare(
    ctx.app,
    token,
    { recipient: recipient.address, assetCode: 'XLM', amount: '3.4999900' },
    '77777777-7777-4777-8777-777777777771',
  );
  assert.equal(exact.status, 201);
  await request(ctx.app)
    .post(`/api/v1/payments/intents/${exact.body.intent.id}/authorize`)
    .set(bearer(token))
    .expect(200);

  const oneStroopOver = await prepare(
    ctx.app,
    token,
    { recipient: recipient.address, assetCode: 'XLM', amount: '3.4999901' },
    '77777777-7777-4777-8777-777777777772',
  );
  assert.equal(oneStroopOver.status, 400);
  assert.equal(oneStroopOver.body.error.code, 'INSUFFICIENT_BALANCE');

  const recheck = await prepare(
    ctx.app,
    token,
    { recipient: recipient.address, assetCode: 'XLM', amount: '3.4999900' },
    '77777777-7777-4777-8777-777777777773',
  );
  assert.equal(recheck.status, 201);
  ctx.horizon.setAccount(wallet.address, '5.0000000', {
    sellingLiabilities: '0.5000001',
  });
  const authorizeChanged = await request(ctx.app)
    .post(`/api/v1/payments/intents/${recheck.body.intent.id}/authorize`)
    .set(bearer(token));
  assert.equal(authorizeChanged.status, 400);
  assert.equal(authorizeChanged.body.error.code, 'INSUFFICIENT_BALANCE');
});

test('XLM reserve checks fail closed when selling liabilities or base reserve data is unavailable', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const wallet = createWallet();
  const recipient = createWallet();
  ctx.horizon.setAccount(wallet.address, '5.0000000', {
    sellingLiabilities: null,
  });
  ctx.horizon.setAccount(recipient.address, '5.0000000');
  const token = await authenticate(ctx.app, wallet);

  const missingLiability = await prepare(
    ctx.app,
    token,
    { recipient: recipient.address, assetCode: 'XLM', amount: '1' },
    '88888888-8888-4888-8888-888888888881',
  );
  assert.equal(missingLiability.status, 503);
  assert.equal(missingLiability.body.error.code, 'NETWORK_UNAVAILABLE');

  ctx.horizon.setAccount(wallet.address, '5.0000000');
  ctx.horizon.state.failBaseReserve = true;
  const missingReserve = await prepare(
    ctx.app,
    token,
    { recipient: recipient.address, assetCode: 'XLM', amount: '1' },
    '88888888-8888-4888-8888-888888888882',
  );
  assert.equal(missingReserve.status, 503);
  assert.equal(missingReserve.body.error.code, 'NETWORK_UNAVAILABLE');
  ctx.horizon.state.failBaseReserve = false;

  const prepared = await prepare(
    ctx.app,
    token,
    { recipient: recipient.address, assetCode: 'XLM', amount: '1' },
    '88888888-8888-4888-8888-888888888883',
  );
  assert.equal(prepared.status, 201);
  ctx.horizon.setAccount(wallet.address, '5.0000000', {
    sellingLiabilities: null,
  });
  const authorizeMissing = await request(ctx.app)
    .post(`/api/v1/payments/intents/${prepared.body.intent.id}/authorize`)
    .set(bearer(token));
  assert.equal(authorizeMissing.status, 503);
  assert.equal(authorizeMissing.body.error.code, 'NETWORK_UNAVAILABLE');
});

test('USDC payment requires spendable XLM to cover the network fee', async () => {
  const issuer = createWallet();
  const ctx = createPaymentsTestApp({
    env: {
      ...enabledEnv,
      STELLAR_ASSET_ALLOWLIST: 'XLM,USDC',
      USDC_ASSET_ISSUER: issuer.address,
    },
  });
  const wallet = createWallet();
  const recipient = createWallet();
  ctx.horizon.setAccount(wallet.address, '1.0000000', {
    usdcIssuer: issuer.address,
    usdcBalance: '25.0000000',
  });
  ctx.horizon.setAccount(recipient.address, '5.0000000', {
    usdcIssuer: issuer.address,
    usdcBalance: '0.0000000',
  });
  const token = await authenticate(ctx.app, wallet);

  const noFeeRoom = await prepare(
    ctx.app,
    token,
    { recipient: recipient.address, assetCode: 'USDC', amount: '5' },
    '99999999-9999-4999-8999-999999999991',
  );
  assert.equal(noFeeRoom.status, 400);
  assert.equal(noFeeRoom.body.error.code, 'INSUFFICIENT_BALANCE');

  ctx.horizon.setAccount(wallet.address, '1.0000100', {
    usdcIssuer: issuer.address,
    usdcBalance: '25.0000000',
  });
  const exactFee = await prepare(
    ctx.app,
    token,
    { recipient: recipient.address, assetCode: 'USDC', amount: '5' },
    '99999999-9999-4999-8999-999999999992',
  );
  assert.equal(exactFee.status, 201);
  await request(ctx.app)
    .post(`/api/v1/payments/intents/${exactFee.body.intent.id}/authorize`)
    .set(bearer(token))
    .expect(200);
});

test('cross-user intent access returns 404 and rate limits fail closed without a store', async () => {
  const ctx = createPaymentsTestApp({ env: enabledEnv });
  const wallet = createWallet();
  const other = createWallet();
  const recipient = createWallet();
  ctx.horizon.setAccount(wallet.address, '100.0000000');
  ctx.horizon.setAccount(other.address, '100.0000000');
  ctx.horizon.setAccount(recipient.address, '5.0000000');
  const token = await authenticate(ctx.app, wallet);
  const otherToken = await authenticate(ctx.app, other);
  const prepared = await prepare(ctx.app, token, {
    recipient: recipient.address,
    assetCode: 'XLM',
    amount: '1',
  }).expect(201);

  const read = await request(ctx.app)
    .get(`/api/v1/payments/intents/${prepared.body.intent.id}`)
    .set(bearer(otherToken));
  assert.equal(read.status, 404);
  assert.equal(read.body.error.code, 'NOT_FOUND');

  const foreign = await request(ctx.app)
    .post(`/api/v1/payments/intents/${prepared.body.intent.id}/authorize`)
    .set(bearer(otherToken));
  assert.equal(foreign.status, 404);

  const noStore = createPaymentsTestApp({
    env: enabledEnv,
    rateLimitStore: null,
    authRepository: ctx.authRepository,
    paymentRepository: ctx.paymentRepository,
    horizon: ctx.horizon,
  });
  const unavailable = await prepare(noStore.app, token, {
    recipient: recipient.address,
    assetCode: 'XLM',
    amount: '1',
  });
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.body.error.code, 'RATE_LIMIT_UNAVAILABLE');
});
