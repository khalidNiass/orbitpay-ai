import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPrivateKey, sign as signWithKey } from 'node:crypto';
import request from 'supertest';
import {
  Account,
  Asset,
  Keypair,
  Memo,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { createApp } from '../dist/app.js';
import { createAuthService } from '../dist/modules/auth/service.js';
import { createInMemoryAuthRepository } from '../dist/modules/auth/memory-repository.js';
import { createInMemoryTransactionRepository } from '../dist/modules/transactions/memory-repository.js';
import { createTransactionsService } from '../dist/modules/transactions/service.js';
import { createLogCapture, getTestConfig } from './helpers.mjs';

const APP_ORIGIN = 'http://localhost:5173';
const PASSPHRASE = Networks.TESTNET;
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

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

function buildHistoryTransaction(options) {
  const {
    sourceWallet,
    destination,
    amount,
    asset = Asset.native(),
    memo,
    sequence = '1',
    feeStroops = 100,
    ledger = 999,
    successful = true,
    createdAt = '2026-12-18T10:00:00.000Z',
  } = options;
  let builder = new TransactionBuilder(new Account(sourceWallet.address, sequence), {
    fee: String(feeStroops),
    networkPassphrase: PASSPHRASE,
    timebounds: { minTime: 0, maxTime: Math.floor(Date.parse(createdAt) / 1000) + 3600 },
  }).addOperation(
    Operation.payment({
      destination: destination.address,
      asset,
      amount,
    }),
  );
  if (memo !== undefined) builder = builder.addMemo(Memo.text(memo));
  const tx = builder.build();
  const hash = Buffer.from(tx.hash()).toString('hex');
  return {
    hash,
    ledger,
    successful,
    sourceAccount: sourceWallet.address,
    envelopeXdr: tx.toXDR(),
    feeChargedStroops: feeStroops,
    feeAccount: sourceWallet.address,
    createdAt,
    memoType: memo === undefined ? 'none' : 'text',
    memo: memo ?? null,
    feeBump: false,
  };
}

function createFakeHorizon() {
  const state = {
    transactions: [],
    latestLedger: 1000,
    failList: false,
    failLatest: false,
    failRecord: false,
    timeoutList: false,
  };
  return {
    state,
    addTransaction(tx) {
      state.transactions.push(tx);
      return tx;
    },
    async loadAccount() {
      return null;
    },
    async getBaseFeeStroops() {
      return 100;
    },
    async getBaseReserveStroops() {
      return 5_000_000;
    },
    async getLatestLedger() {
      if (state.failLatest) throw new Error('horizon_down');
      return state.latestLedger;
    },
    async getTransaction() {
      return null;
    },
    async getTransactionRecord(hash) {
      if (state.failRecord) throw new Error('horizon_timeout');
      return state.transactions.find((tx) => tx.hash === hash) ?? null;
    },
    async listAccountTransactions() {
      if (state.timeoutList) throw new Error('horizon_timeout');
      if (state.failList) throw new Error('horizon_down');
      return state.transactions;
    },
  };
}

function createTransactionsTestApp(options = {}) {
  const authRepository = options.authRepository ?? createInMemoryAuthRepository();
  const transactionRepository =
    options.transactionRepository ?? createInMemoryTransactionRepository();
  const horizon = options.horizon ?? createFakeHorizon();
  const rateLimitStore =
    options.rateLimitStore === undefined ? createMemoryRateLimitStore() : options.rateLimitStore;
  const config = getTestConfig({ APP_ORIGIN, ...(options.env ?? {}) });
  const authService = createAuthService({ config, repository: authRepository });
  const transactionsService = createTransactionsService({
    config,
    repository: transactionRepository,
    horizon,
  });
  const capture = createLogCapture();
  const app = createApp({
    config,
    logger: capture.logger,
    auth: { service: authService, rateLimitStore },
    transactions: { service: transactionsService, authService, rateLimitStore },
  });
  return { app, authService, authRepository, transactionRepository, horizon, config };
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

function storedRecord(overrides) {
  return {
    id: 'record-1',
    userId: 'user-1',
    walletAddress: 'wallet-1',
    txHash: 'a'.repeat(64),
    ledger: 999,
    direction: 'SENT',
    counterparty: null,
    assetCode: 'XLM',
    assetIssuer: null,
    amount: '1.0000000',
    feeAmount: '0.0000100',
    memo: null,
    status: 'SUCCESSFUL',
    source: 'ORBITPAY_AI',
    isOrbitPayAi: true,
    paymentIntentId: 'intent-1',
    operationIndex: 0,
    occurredAt: new Date('2026-12-18T10:00:00.000Z'),
    createdAt: new Date('2026-12-18T10:00:00.000Z'),
    verificationOutcome: 'VERIFIED_SUCCESS',
    verifiedAt: new Date('2026-12-18T10:00:05.000Z'),
    ...overrides,
  };
}

function storedIntent(overrides) {
  return {
    id: 'intent-1',
    userId: 'user-1',
    txHash: 'b'.repeat(64),
    sourceAddress: 'wallet-1',
    recipientAddress: 'recipient-1',
    assetCode: 'XLM',
    assetIssuer: null,
    amount: '1.0000000',
    feeStroops: 100,
    status: 'SIGNED',
    createdAt: new Date('2026-12-18T10:00:00.000Z'),
    submittedAt: null,
    txMaxTime: null,
    failureReason: null,
    ...overrides,
  };
}

test('lists incoming and outgoing Horizon transactions with fees, status, memo and filters', async () => {
  const ctx = createTransactionsTestApp();
  const wallet = createWallet();
  const recipient = createWallet();
  const other = createWallet();

  const outgoing = ctx.horizon.addTransaction(
    buildHistoryTransaction({
      sourceWallet: wallet,
      destination: recipient,
      amount: '1.25',
      memo: 'rent payment',
      sequence: '1',
      feeStroops: 100,
      ledger: 999,
      createdAt: '2026-12-18T10:00:00.000Z',
    }),
  );
  const incoming = ctx.horizon.addTransaction(
    buildHistoryTransaction({
      sourceWallet: other,
      destination: wallet,
      amount: '2.5',
      sequence: '2',
      feeStroops: 200,
      ledger: 998,
      createdAt: '2026-12-17T10:00:00.000Z',
    }),
  );
  const failed = ctx.horizon.addTransaction(
    buildHistoryTransaction({
      sourceWallet: wallet,
      destination: recipient,
      amount: '0.5',
      sequence: '3',
      ledger: 997,
      successful: false,
      createdAt: '2026-12-16T10:00:00.000Z',
    }),
  );
  // Not involving the session wallet: must never appear.
  ctx.horizon.addTransaction(
    buildHistoryTransaction({
      sourceWallet: other,
      destination: recipient,
      amount: '9',
      sequence: '4',
      ledger: 996,
      createdAt: '2026-12-15T10:00:00.000Z',
    }),
  );

  const token = await authenticate(ctx.app, wallet);
  const response = await request(ctx.app).get('/api/v1/transactions').set(bearer(token));
  assert.equal(response.status, 200);
  assert.equal(response.body.items.length, 3);
  assert.equal(response.body.total, 3);
  assert.equal(response.body.page, 1);
  assert.equal(response.body.limit, 20);
  assert.equal(response.body.totalPages, 1);
  assert.deepEqual(
    response.body.supportedAssets.map((asset) => asset.code),
    ['XLM'],
  );

  const [first, second, third] = response.body.items;
  assert.equal(first.txHash, outgoing.hash);
  assert.equal(first.direction, 'SENT');
  assert.equal(first.source, 'EXTERNAL');
  assert.equal(first.isOrbitPayAi, false);
  assert.equal(first.orbitPayVerified, false);
  assert.equal(first.status, 'SUCCESSFUL');
  assert.equal(first.confirmation, 'LEDGER');
  assert.equal(first.sender, wallet.address);
  assert.equal(first.recipient, recipient.address);
  assert.equal(first.counterparty, recipient.address);
  assert.equal(first.amount, '1.2500000');
  assert.equal(first.assetCode, 'XLM');
  assert.equal(first.assetIssuer, null);
  assert.equal(first.feeStroops, 100);
  assert.equal(first.feeXlm, '0.0000100');
  assert.equal(first.ledger, 999);
  assert.equal(first.memo, 'rent payment');
  assert.equal(first.createdAt, '2026-12-18T10:00:00.000Z');
  assert.equal(first.explorerUrl, `https://stellar.expert/explorer/testnet/tx/${outgoing.hash}`);
  assert.equal(second.txHash, incoming.hash);
  assert.equal(second.direction, 'RECEIVED');
  assert.equal(second.sender, other.address);
  assert.equal(second.recipient, wallet.address);
  assert.equal(second.amount, '2.5000000');
  assert.equal(second.feeXlm, '0.0000200');
  assert.equal(third.txHash, failed.hash);
  assert.equal(third.status, 'FAILED');
  assert.equal(third.confirmation, 'LEDGER');

  assert.deepEqual(response.body.summary, {
    total: 3,
    sent: 2,
    received: 1,
    successful: 2,
    failed: 1,
    pending: 0,
    unverified: 0,
    confirmed: 3,
    orbitPay: 0,
    external: 3,
  });

  const received = await request(ctx.app)
    .get('/api/v1/transactions?direction=RECEIVED')
    .set(bearer(token))
    .expect(200);
  assert.deepEqual(
    received.body.items.map((item) => item.txHash),
    [incoming.hash],
  );

  const byAsset = await request(ctx.app)
    .get('/api/v1/transactions?asset=xlm')
    .set(bearer(token))
    .expect(200);
  assert.equal(byAsset.body.total, 3);

  const byDate = await request(ctx.app)
    .get('/api/v1/transactions?from=2026-12-17&to=2026-12-17')
    .set(bearer(token))
    .expect(200);
  assert.deepEqual(
    byDate.body.items.map((item) => item.txHash),
    [incoming.hash],
  );

  const byMemo = await request(ctx.app)
    .get('/api/v1/transactions?q=rent')
    .set(bearer(token))
    .expect(200);
  assert.deepEqual(
    byMemo.body.items.map((item) => item.txHash),
    [outgoing.hash],
  );

  for (const q of [outgoing.hash.slice(0, 16), recipient.address, wallet.address]) {
    const result = await request(ctx.app)
      .get(`/api/v1/transactions?q=${encodeURIComponent(q)}`)
      .set(bearer(token))
      .expect(200);
    assert.ok(result.body.items.length >= 1, `search should match ${q}`);
  }

  const failedOnly = await request(ctx.app)
    .get('/api/v1/transactions?status=FAILED')
    .set(bearer(token))
    .expect(200);
  assert.equal(failedOnly.body.total, 1);
  assert.equal(failedOnly.body.items[0].txHash, failed.hash);

  const external = await request(ctx.app)
    .get('/api/v1/transactions?source=EXTERNAL')
    .set(bearer(token))
    .expect(200);
  assert.equal(external.body.total, 3);

  const badRange = await request(ctx.app)
    .get('/api/v1/transactions?from=2026-12-18&to=2026-12-17')
    .set(bearer(token));
  assert.equal(badRange.status, 400);
  assert.equal(badRange.body.error.code, 'VALIDATION_ERROR');

  const badDate = await request(ctx.app)
    .get('/api/v1/transactions?from=2026-13-40')
    .set(bearer(token));
  assert.equal(badDate.status, 400);

  const unsupportedAsset = await request(ctx.app)
    .get('/api/v1/transactions?asset=USDC')
    .set(bearer(token));
  assert.equal(unsupportedAsset.status, 400);
  assert.equal(unsupportedAsset.body.error.code, 'UNSUPPORTED_ASSET');
});

test('returns an empty history for a wallet without transactions', async () => {
  const ctx = createTransactionsTestApp();
  const wallet = createWallet();
  const token = await authenticate(ctx.app, wallet);
  const response = await request(ctx.app).get('/api/v1/transactions').set(bearer(token));
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.items, []);
  assert.equal(response.body.total, 0);
  assert.equal(response.body.totalPages, 1);
  assert.equal(response.body.hasMore, false);
  assert.deepEqual(response.body.summary, {
    total: 0,
    sent: 0,
    received: 0,
    successful: 0,
    failed: 0,
    pending: 0,
    unverified: 0,
    confirmed: 0,
    orbitPay: 0,
    external: 0,
  });
});

test('paginates deterministically and rejects invalid page parameters', async () => {
  const ctx = createTransactionsTestApp();
  const wallet = createWallet();
  const recipient = createWallet();
  for (let index = 0; index < 3; index += 1) {
    ctx.horizon.addTransaction(
      buildHistoryTransaction({
        sourceWallet: wallet,
        destination: recipient,
        amount: String(index + 1),
        sequence: String(index + 1),
        ledger: 990 + index,
        createdAt: `2026-12-1${index}T10:00:00.000Z`,
      }),
    );
  }
  const token = await authenticate(ctx.app, wallet);
  const pageOne = await request(ctx.app)
    .get('/api/v1/transactions?limit=2&page=1')
    .set(bearer(token))
    .expect(200);
  assert.equal(pageOne.body.items.length, 2);
  assert.equal(pageOne.body.total, 3);
  assert.equal(pageOne.body.totalPages, 2);
  assert.equal(pageOne.body.hasMore, true);

  const pageTwo = await request(ctx.app)
    .get('/api/v1/transactions?limit=2&page=2')
    .set(bearer(token))
    .expect(200);
  assert.equal(pageTwo.body.items.length, 1);
  assert.equal(pageTwo.body.hasMore, false);
  assert.notEqual(pageOne.body.items[0].id, pageTwo.body.items[0].id);

  const beyond = await request(ctx.app)
    .get('/api/v1/transactions?limit=2&page=5')
    .set(bearer(token))
    .expect(200);
  assert.equal(beyond.body.items.length, 0);
  assert.equal(beyond.body.page, 5);

  const invalidPage = await request(ctx.app).get('/api/v1/transactions?page=0').set(bearer(token));
  assert.equal(invalidPage.status, 400);
  assert.equal(invalidPage.body.error.code, 'VALIDATION_ERROR');
});

test('requires a valid authenticated session, rejects client wallet parameters and isolates wallets', async () => {
  const ctx = createTransactionsTestApp();
  const wallet = createWallet();
  const other = createWallet();
  const token = await authenticate(ctx.app, wallet);
  const otherToken = await authenticate(ctx.app, other);

  const unauthenticated = await request(ctx.app).get('/api/v1/transactions');
  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.body.error.code, 'UNAUTHENTICATED');

  const walletParam = await request(ctx.app)
    .get(`/api/v1/transactions?wallet=${other.address}`)
    .set(bearer(token));
  assert.equal(walletParam.status, 400);
  assert.equal(walletParam.body.error.code, 'VALIDATION_ERROR');

  const addressParam = await request(ctx.app)
    .get(`/api/v1/transactions?address=${other.address}`)
    .set(bearer(token));
  assert.equal(addressParam.status, 400);

  const mainnetParam = await request(ctx.app)
    .get('/api/v1/transactions?network=mainnet')
    .set(bearer(token));
  assert.equal(mainnetParam.status, 400);

  const revoked = await request(ctx.app)
    .post('/api/v1/auth/logout')
    .set('Origin', APP_ORIGIN)
    .set(bearer(token));
  assert.equal(revoked.status, 204);
  const afterLogout = await request(ctx.app).get('/api/v1/transactions').set(bearer(token));
  assert.equal(afterLogout.status, 401);
  assert.equal(afterLogout.body.error.code, 'SESSION_REVOKED');

  // Stored records and intents of another user/wallet must not leak.
  ctx.transactionRepository.setRecords([
    storedRecord({
      id: 'own',
      userId: 'user-1',
      walletAddress: wallet.address,
      txHash: 'c'.repeat(64),
      status: 'FAILED',
      verificationOutcome: 'VERIFIED_FAILURE',
    }),
    storedRecord({
      id: 'other-wallet',
      userId: 'user-1',
      walletAddress: other.address,
      txHash: 'd'.repeat(64),
    }),
  ]);
  ctx.transactionRepository.setIntents([
    storedIntent({
      id: 'other-intent',
      userId: 'user-1',
      sourceAddress: other.address,
      txHash: 'e'.repeat(64),
    }),
  ]);

  // A record with the session wallet address but another user id must not appear either.
  ctx.transactionRepository.setRecords([
    ...ctx.transactionRepository.records(),
    storedRecord({
      id: 'other-user-same-address',
      userId: 'user-99',
      walletAddress: wallet.address,
      txHash: 'f'.repeat(64),
      status: 'FAILED',
      verificationOutcome: 'VERIFIED_FAILURE',
    }),
  ]);

  const otherTokenResponse = await authenticate(ctx.app, other);
  const otherSession = await ctx.authService.authenticateAccessToken(otherTokenResponse);
  ctx.transactionRepository.setRecords([
    storedRecord({
      id: 'other-wallet-own',
      userId: otherSession.userId,
      walletAddress: other.address,
      txHash: 'd'.repeat(64),
    }),
  ]);
  const otherList = await request(ctx.app)
    .get('/api/v1/transactions')
    .set(bearer(otherTokenResponse))
    .expect(200);
  assert.equal(otherList.body.total, 1);
  assert.equal(otherList.body.items[0].txHash, 'd'.repeat(64));
  void otherToken;

  // Mainnet service configuration fails closed.
  const mainnetService = createTransactionsService({
    config: { ...ctx.config, stellarNetwork: 'mainnet' },
    repository: ctx.transactionRepository,
    horizon: ctx.horizon,
  });
  await assert.rejects(
    () =>
      mainnetService.listTransactions(
        {
          userId: 'user-1',
          sessionId: 'session-1',
          walletAddress: wallet.address,
          network: 'testnet',
          user: {},
          wallet: {},
          session: {},
        },
        { page: 1, limit: 20 },
      ),
    (error) => error.code === 'WRONG_NETWORK',
  );
});

test('handles Horizon failures and timeouts gracefully with a retry-safe 503', async () => {
  const ctx = createTransactionsTestApp();
  const wallet = createWallet();
  const other = createWallet();
  const recipient = createWallet();
  const tx = ctx.horizon.addTransaction(
    buildHistoryTransaction({
      sourceWallet: wallet,
      destination: recipient,
      amount: '1',
      sequence: '1',
    }),
  );
  const token = await authenticate(ctx.app, wallet);

  ctx.horizon.state.failList = true;
  const listFailed = await request(ctx.app).get('/api/v1/transactions').set(bearer(token));
  assert.equal(listFailed.status, 503);
  assert.equal(listFailed.body.error.code, 'NETWORK_UNAVAILABLE');
  ctx.horizon.state.failList = false;

  ctx.horizon.state.timeoutList = true;
  const listTimedOut = await request(ctx.app).get('/api/v1/transactions').set(bearer(token));
  assert.equal(listTimedOut.status, 503);
  assert.equal(listTimedOut.body.error.code, 'NETWORK_UNAVAILABLE');
  ctx.horizon.state.timeoutList = false;

  ctx.horizon.state.failLatest = true;
  const ledgerFailed = await request(ctx.app).get('/api/v1/transactions').set(bearer(token));
  assert.equal(ledgerFailed.status, 503);
  ctx.horizon.state.failLatest = false;

  const ok = await request(ctx.app).get('/api/v1/transactions').set(bearer(token));
  assert.equal(ok.status, 200);
  assert.equal(ok.body.total, 1);

  ctx.horizon.state.failRecord = true;
  const detailFailed = await request(ctx.app)
    .get(`/api/v1/transactions/${tx.hash}:0`)
    .set(bearer(token));
  assert.equal(detailFailed.status, 503);
  assert.equal(detailFailed.body.error.code, 'NETWORK_UNAVAILABLE');
  ctx.horizon.state.failRecord = false;

  const detail = await request(ctx.app).get(`/api/v1/transactions/${tx.hash}:0`).set(bearer(token));
  assert.equal(detail.status, 200);
  assert.equal(detail.body.transaction.txHash, tx.hash);
  assert.equal(detail.body.transaction.direction, 'SENT');

  const invalidId = await request(ctx.app)
    .get('/api/v1/transactions/not-a-hash')
    .set(bearer(token));
  assert.equal(invalidId.status, 400);

  const missing = await request(ctx.app)
    .get(`/api/v1/transactions/${'1'.repeat(64)}:0`)
    .set(bearer(token));
  assert.equal(missing.status, 404);

  // A transaction that does not involve the session wallet must not be exposed.
  const foreignTx = ctx.horizon.addTransaction(
    buildHistoryTransaction({
      sourceWallet: other,
      destination: recipient,
      amount: '2',
      sequence: '9',
    }),
  );
  const foreignDetail = await request(ctx.app)
    .get(`/api/v1/transactions/${foreignTx.hash}:0`)
    .set(bearer(token));
  assert.equal(foreignDetail.status, 404);
});

test('never marks unverified or pending records as successful', async () => {
  const ctx = createTransactionsTestApp();
  const wallet = createWallet();
  const recipient = createWallet();
  const other = createWallet();

  // Horizon transaction on a ledger above the latest validated ledger.
  const futureLedgerTx = ctx.horizon.addTransaction(
    buildHistoryTransaction({
      sourceWallet: wallet,
      destination: recipient,
      amount: '1',
      sequence: '1',
      ledger: 1001,
      createdAt: '2026-12-18T12:00:00.000Z',
    }),
  );

  ctx.transactionRepository.setRecords([
    storedRecord({
      id: 'unverified-record',
      userId: 'user-1',
      walletAddress: wallet.address,
      txHash: 'a'.repeat(64),
      status: 'SUCCESSFUL',
      verificationOutcome: null,
      verifiedAt: null,
      occurredAt: new Date('2026-12-18T11:00:00.000Z'),
    }),
    storedRecord({
      id: 'verified-record',
      userId: 'user-1',
      walletAddress: wallet.address,
      txHash: 'b'.repeat(64),
      status: 'SUCCESSFUL',
      verificationOutcome: 'VERIFIED_SUCCESS',
      occurredAt: new Date('2026-12-18T09:00:00.000Z'),
    }),
  ]);

  ctx.transactionRepository.setIntents([
    storedIntent({
      id: 'pending-intent',
      userId: 'user-1',
      sourceAddress: wallet.address,
      txHash: 'c'.repeat(64),
      status: 'SIGNED',
      createdAt: new Date('2026-12-18T08:00:00.000Z'),
    }),
    storedIntent({
      id: 'verification-intent',
      userId: 'user-1',
      sourceAddress: wallet.address,
      txHash: 'd'.repeat(64),
      status: 'VERIFICATION_REQUIRED',
      createdAt: new Date('2026-12-18T07:00:00.000Z'),
    }),
    storedIntent({
      id: 'unmerged-success-intent',
      userId: 'user-1',
      sourceAddress: wallet.address,
      txHash: 'e'.repeat(64),
      status: 'SUCCESSFUL',
      createdAt: new Date('2026-12-18T06:00:00.000Z'),
    }),
    storedIntent({
      id: 'failed-intent',
      userId: 'user-1',
      sourceAddress: wallet.address,
      txHash: 'f'.repeat(64),
      status: 'FAILED',
      createdAt: new Date('2026-12-18T05:00:00.000Z'),
    }),
    storedIntent({
      id: 'rejected-intent',
      userId: 'user-1',
      sourceAddress: wallet.address,
      txHash: '1'.repeat(64),
      status: 'REJECTED_BY_USER',
      createdAt: new Date('2026-12-18T04:00:00.000Z'),
    }),
  ]);

  // Horizon transaction matching an owned intent should be labelled OrbitPay AI
  // but not verified without a stored verification record.
  const intentHorizonTx = ctx.horizon.addTransaction(
    buildHistoryTransaction({
      sourceWallet: wallet,
      destination: recipient,
      amount: '1',
      sequence: '2',
      ledger: 999,
      createdAt: '2026-12-18T10:00:00.000Z',
      memo: 'intent tx',
    }),
  );
  ctx.transactionRepository.setIntents([
    ...ctx.transactionRepository.intents(),
    storedIntent({
      id: 'horizon-matched-intent',
      userId: 'user-1',
      sourceAddress: wallet.address,
      recipientAddress: recipient.address,
      txHash: intentHorizonTx.hash,
      status: 'PENDING_VERIFICATION',
      createdAt: new Date('2026-12-18T10:00:00.000Z'),
    }),
  ]);

  const token = await authenticate(ctx.app, wallet);
  const session = await ctx.authService.authenticateAccessToken(token);
  ctx.transactionRepository.setRecords(
    ctx.transactionRepository.records().map((record) => ({ ...record, userId: session.userId })),
  );
  ctx.transactionRepository.setIntents(
    ctx.transactionRepository.intents().map((intent) => ({ ...intent, userId: session.userId })),
  );
  const response = await request(ctx.app)
    .get('/api/v1/transactions')
    .set(bearer(token))
    .expect(200);
  const byHash = new Map(response.body.items.map((item) => [item.txHash, item]));

  const future = byHash.get(futureLedgerTx.hash);
  assert.equal(future.status, 'PENDING');
  assert.equal(future.confirmation, 'PENDING');
  assert.notEqual(future.status, 'SUCCESSFUL');

  const unverified = byHash.get('a'.repeat(64));
  assert.equal(unverified.status, 'UNVERIFIED');
  assert.equal(unverified.confirmation, 'UNVERIFIED');
  assert.equal(unverified.orbitPayVerified, false);
  assert.equal(unverified.source, 'ORBITPAY_AI');

  const verified = byHash.get('b'.repeat(64));
  assert.equal(verified.status, 'SUCCESSFUL');
  assert.equal(verified.orbitPayVerified, true);
  assert.equal(verified.source, 'ORBITPAY_AI');

  const pendingIntent = byHash.get('c'.repeat(64));
  assert.equal(pendingIntent.status, 'PENDING');
  assert.equal(pendingIntent.orbitPayVerified, false);

  const verificationIntent = byHash.get('d'.repeat(64));
  assert.equal(verificationIntent.status, 'UNVERIFIED');
  assert.equal(verificationIntent.orbitPayVerified, false);

  const unmergedSuccess = byHash.get('e'.repeat(64));
  assert.equal(unmergedSuccess.status, 'UNVERIFIED');
  assert.equal(unmergedSuccess.orbitPayVerified, false);

  const failedIntent = byHash.get('f'.repeat(64));
  assert.equal(failedIntent.status, 'FAILED');
  assert.equal(failedIntent.orbitPayVerified, false);

  assert.equal(byHash.has('1'.repeat(64)), false, 'rejected intent is not a transaction');

  const matched = byHash.get(intentHorizonTx.hash);
  assert.equal(matched.source, 'ORBITPAY_AI');
  assert.equal(matched.isOrbitPayAi, true);
  assert.equal(matched.orbitPayVerified, false);
  assert.equal(matched.status, 'SUCCESSFUL');

  // Stored record without verification matched to Horizon stays unverified.
  const matchingHorizonTx = ctx.horizon.addTransaction(
    buildHistoryTransaction({
      sourceWallet: wallet,
      destination: other,
      amount: '3',
      sequence: '3',
      ledger: 999,
      createdAt: '2026-12-18T13:00:00.000Z',
    }),
  );
  ctx.transactionRepository.setRecords([
    ...ctx.transactionRepository.records(),
    storedRecord({
      id: 'mismatch-record',
      userId: session.userId,
      walletAddress: wallet.address,
      txHash: matchingHorizonTx.hash,
      counterparty: other.address,
      amount: '3.0000000',
      verificationOutcome: 'VERIFIED_SUCCESS',
      occurredAt: new Date('2026-12-18T13:00:00.000Z'),
    }),
  ]);
  const afterMatch = await request(ctx.app)
    .get('/api/v1/transactions')
    .set(bearer(token))
    .expect(200);
  const matchedRecord = afterMatch.body.items.find(
    (item) => item.txHash === matchingHorizonTx.hash,
  );
  assert.equal(matchedRecord.source, 'ORBITPAY_AI');
  assert.equal(matchedRecord.orbitPayVerified, true);

  // Detail without a Horizon record demotes a stored success to unverified.
  ctx.horizon.state.failList = false;
  const storedDetailRepo = createInMemoryTransactionRepository({
    records: [
      storedRecord({
        id: 'detail-record',
        userId: 'user-1',
        walletAddress: wallet.address,
        txHash: '2'.repeat(64),
        status: 'SUCCESSFUL',
        verificationOutcome: 'VERIFIED_SUCCESS',
      }),
    ],
  });
  const detailCtx = createTransactionsTestApp({
    transactionRepository: storedDetailRepo,
  });
  const detailToken = await authenticate(detailCtx.app, wallet);
  // Authenticate creates a different user id in the new app, so use the
  // repository scoping with the authenticated user id.
  const detailUser = await detailCtx.authService.authenticateAccessToken(detailToken);
  detailCtx.transactionRepository.setRecords([
    storedRecord({
      id: 'detail-record',
      userId: detailUser.userId,
      walletAddress: wallet.address,
      txHash: '2'.repeat(64),
      status: 'SUCCESSFUL',
      verificationOutcome: 'VERIFIED_SUCCESS',
    }),
  ]);
  const detail = await request(detailCtx.app)
    .get(`/api/v1/transactions/${'2'.repeat(64)}:0`)
    .set(bearer(detailToken))
    .expect(200);
  assert.equal(detail.body.transaction.status, 'UNVERIFIED');
  assert.equal(detail.body.transaction.orbitPayVerified, false);
});

test('supports USDC only with an explicitly configured verified issuer and excludes unsupported assets', async () => {
  const issuer = createWallet();
  const wrongIssuer = createWallet();
  const wallet = createWallet();
  const recipient = createWallet();
  const other = createWallet();
  const ctx = createTransactionsTestApp({
    env: {
      STELLAR_ASSET_ALLOWLIST: 'XLM,USDC',
      USDC_ASSET_ISSUER: issuer.address,
    },
  });
  const usdc = new Asset('USDC', issuer.address);
  const wrongUsdc = new Asset('USDC', wrongIssuer.address);
  const otherAsset = new Asset('EUR', issuer.address);

  const validUsdc = ctx.horizon.addTransaction(
    buildHistoryTransaction({
      sourceWallet: wallet,
      destination: recipient,
      amount: '5',
      asset: usdc,
      sequence: '1',
      ledger: 999,
      createdAt: '2026-12-18T10:00:00.000Z',
    }),
  );
  const receivedUsdc = ctx.horizon.addTransaction(
    buildHistoryTransaction({
      sourceWallet: other,
      destination: wallet,
      amount: '2',
      asset: usdc,
      sequence: '2',
      ledger: 998,
      createdAt: '2026-12-18T09:00:00.000Z',
    }),
  );
  ctx.horizon.addTransaction(
    buildHistoryTransaction({
      sourceWallet: wallet,
      destination: recipient,
      amount: '4',
      asset: wrongUsdc,
      sequence: '3',
      ledger: 997,
    }),
  );
  ctx.horizon.addTransaction(
    buildHistoryTransaction({
      sourceWallet: wallet,
      destination: recipient,
      amount: '3',
      asset: otherAsset,
      sequence: '4',
      ledger: 996,
    }),
  );

  const token = await authenticate(ctx.app, wallet);
  const response = await request(ctx.app)
    .get('/api/v1/transactions')
    .set(bearer(token))
    .expect(200);
  assert.equal(response.body.total, 2);
  assert.deepEqual(
    response.body.items.map((item) => item.txHash),
    [validUsdc.hash, receivedUsdc.hash],
  );
  assert.equal(response.body.items[0].assetCode, 'USDC');
  assert.equal(response.body.items[0].assetIssuer, issuer.address);
  assert.equal(response.body.items[0].direction, 'SENT');
  assert.equal(response.body.items[1].direction, 'RECEIVED');
  assert.ok(response.body.excludedUnsupportedCount >= 2);
  assert.deepEqual(
    response.body.supportedAssets.map((asset) => asset.code),
    ['XLM', 'USDC'],
  );

  const usdcFilter = await request(ctx.app)
    .get('/api/v1/transactions?asset=USDC')
    .set(bearer(token))
    .expect(200);
  assert.equal(usdcFilter.body.total, 2);

  // Without a verified issuer USDC is excluded and not offered as a filter.
  const noIssuerCtx = createTransactionsTestApp();
  noIssuerCtx.horizon.addTransaction(validUsdc);
  const noIssuerToken = await authenticate(noIssuerCtx.app, wallet);
  const noIssuer = await request(noIssuerCtx.app)
    .get('/api/v1/transactions')
    .set(bearer(noIssuerToken))
    .expect(200);
  assert.equal(noIssuer.body.total, 0);
  assert.ok(noIssuer.body.excludedUnsupportedCount >= 1);
  const filtered = await request(noIssuerCtx.app)
    .get('/api/v1/transactions?asset=USDC')
    .set(bearer(noIssuerToken));
  assert.equal(filtered.status, 400);
  assert.equal(filtered.body.error.code, 'UNSUPPORTED_ASSET');
});

test('transaction details match Horizon, label verified OrbitPay records and reject foreign or malformed requests', async () => {
  const ctx = createTransactionsTestApp();
  const wallet = createWallet();
  const recipient = createWallet();
  const token = await authenticate(ctx.app, wallet);
  const session = await ctx.authService.authenticateAccessToken(token);
  const tx = ctx.horizon.addTransaction(
    buildHistoryTransaction({
      sourceWallet: wallet,
      destination: recipient,
      amount: '7.5',
      memo: 'invoice 42',
      sequence: '1',
      ledger: 999,
      feeStroops: 150,
      createdAt: '2026-12-18T10:00:00.000Z',
    }),
  );
  ctx.transactionRepository.setRecords([
    storedRecord({
      id: 'verified-orbitpay',
      userId: session.userId,
      walletAddress: wallet.address,
      txHash: tx.hash,
      counterparty: recipient.address,
      amount: '7.5000000',
      memo: 'invoice 42',
      feeAmount: '0.0000150',
      ledger: 999,
      verificationOutcome: 'VERIFIED_SUCCESS',
      occurredAt: new Date('2026-12-18T10:00:00.000Z'),
    }),
  ]);

  const response = await request(ctx.app)
    .get(`/api/v1/transactions/${tx.hash}:0`)
    .set(bearer(token))
    .expect(200);
  const detail = response.body.transaction;
  assert.equal(detail.id, `${tx.hash}:0`);
  assert.equal(detail.source, 'ORBITPAY_AI');
  assert.equal(detail.isOrbitPayAi, true);
  assert.equal(detail.orbitPayVerified, true);
  assert.equal(detail.status, 'SUCCESSFUL');
  assert.equal(detail.confirmation, 'LEDGER');
  assert.equal(detail.sender, wallet.address);
  assert.equal(detail.recipient, recipient.address);
  assert.equal(detail.amount, '7.5000000');
  assert.equal(detail.feeStroops, 150);
  assert.equal(detail.feeXlm, '0.0000150');
  assert.equal(detail.ledger, 999);
  assert.equal(detail.memo, 'invoice 42');
  assert.equal(detail.explorerUrl, `https://stellar.expert/explorer/testnet/tx/${tx.hash}`);

  // Mismatched stored record must not claim OrbitPay verification.
  ctx.transactionRepository.setRecords([
    storedRecord({
      id: 'mismatch-orbitpay',
      userId: session.userId,
      walletAddress: wallet.address,
      txHash: tx.hash,
      counterparty: recipient.address,
      amount: '9.0000000',
      verificationOutcome: 'VERIFIED_SUCCESS',
      occurredAt: new Date('2026-12-18T10:00:00.000Z'),
    }),
  ]);
  const mismatch = await request(ctx.app)
    .get(`/api/v1/transactions/${tx.hash}:0`)
    .set(bearer(token))
    .expect(200);
  assert.equal(mismatch.body.transaction.source, 'EXTERNAL');
  assert.equal(mismatch.body.transaction.orbitPayVerified, false);

  const badId = await request(ctx.app).get('/api/v1/transactions/bad-id').set(bearer(token));
  assert.equal(badId.status, 400);
  assert.equal(badId.body.error.code, 'VALIDATION_ERROR');

  const missingOp = await request(ctx.app)
    .get(`/api/v1/transactions/${tx.hash}:4`)
    .set(bearer(token));
  assert.equal(missingOp.status, 404);

  // A stored record belonging to another user must not be returned.
  const otherWallet = createWallet();
  const otherToken = await authenticate(ctx.app, otherWallet);
  const foreign = await request(ctx.app)
    .get(`/api/v1/transactions/${tx.hash}:0`)
    .set(bearer(otherToken));
  assert.equal(foreign.status, 404);
});

test('transactions list is rate limited per user and allows other users', async () => {
  const ctx = createTransactionsTestApp();
  const wallet = createWallet();
  const other = createWallet();
  const token = await authenticate(ctx.app, wallet);
  const otherToken = await authenticate(ctx.app, other);

  const first = await request(ctx.app).get('/api/v1/transactions').set(bearer(token));
  assert.equal(first.status, 200);

  for (let i = 0; i < 59; i += 1) {
    const response = await request(ctx.app).get('/api/v1/transactions').set(bearer(token));
    assert.equal(response.status, 200);
  }

  const limited = await request(ctx.app).get('/api/v1/transactions').set(bearer(token));
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error.code, 'RATE_LIMITED');

  const allowed = await request(ctx.app).get('/api/v1/transactions').set(bearer(otherToken));
  assert.equal(allowed.status, 200);
});

test('transactions list rejects unauthenticated requests before rate limiting', async () => {
  const ctx = createTransactionsTestApp();
  const response = await request(ctx.app).get('/api/v1/transactions');
  assert.equal(response.status, 401);
});

test('transactions rate limit fails closed without a store', async () => {
  const ctx = createTransactionsTestApp();
  const wallet = createWallet();
  const token = await authenticate(ctx.app, wallet);
  const noStore = createTransactionsTestApp({
    rateLimitStore: null,
    authRepository: ctx.authRepository,
    transactionRepository: ctx.transactionRepository,
  });
  const response = await request(noStore.app).get('/api/v1/transactions').set(bearer(token));
  assert.equal(response.status, 503);
  assert.equal(response.body.error.code, 'RATE_LIMIT_UNAVAILABLE');
});
