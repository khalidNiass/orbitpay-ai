import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPrivateKey, sign as signWithKey } from 'node:crypto';
import request from 'supertest';
import { Keypair } from '@stellar/stellar-sdk';
import { createApp } from '../dist/app.js';
import { createAiService } from '../dist/modules/ai/service.js';
import {
  AiApiResponseSchema,
  AiMessageRequestSchema,
  AiModelOutputSchema,
  validateModelOutputSemantics,
} from '../dist/modules/ai/schemas.js';
import { checkResponseGuard } from '../dist/modules/ai/response-guard.js';
import { screenSecretsForLeaks, screenTextForSecrets } from '../dist/modules/ai/secret-screen.js';
import { createInMemoryAiConversationRepository } from '../dist/modules/ai/memory-repository.js';
import { createAiToolExecutor } from '../dist/modules/ai/tool-executor.js';
import { createInMemoryAuthRepository } from '../dist/modules/auth/memory-repository.js';
import { createAuthService } from '../dist/modules/auth/service.js';
import { createInMemoryPaymentRepository } from '../dist/modules/payments/memory-repository.js';
import { createLogCapture, flushLogs, getTestConfig } from './helpers.mjs';

const APP_ORIGIN = 'http://localhost:5173';
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const PRIMARY_KEY = 'test-primary-key-value';
const FALLBACK_KEY = 'test-fallback-key-value';
const PRIMARY_ENV = { AI_PRIMARY_PROVIDER: 'gemini', AI_PRIMARY_API_KEY: PRIMARY_KEY };
const BOTH_ENV = {
  ...PRIMARY_ENV,
  AI_FALLBACK_PROVIDER: 'groq',
  AI_FALLBACK_API_KEY: FALLBACK_KEY,
};
const SECRET_SEED = `S${'A'.repeat(55)}`;

const INFO_OUTPUT = {
  reply: 'OrbitPay AI prepares payment drafts for your review.',
  intent: 'INFO',
  draft: null,
  clarificationQuestion: null,
  safetyNotice: null,
};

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

function createTestClock(initial = new Date('2026-12-19T12:00:00.000Z')) {
  let current = new Date(initial.getTime());
  return {
    now: () => new Date(current.getTime()),
    advance(ms) {
      current = new Date(current.getTime() + ms);
    },
  };
}

function createMemoryRateLimitStore() {
  const counts = new Map();
  return {
    counts,
    async increment(key, windowSeconds) {
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return { count: next, ttlSeconds: windowSeconds };
    },
  };
}

function createStatelessPreferencesRepository() {
  return {
    async findByUserId(userId) {
      return {
        userId,
        theme: 'SYSTEM',
        language: 'en',
        fiatCurrency: null,
        saveConversations: false,
        analyticsOptIn: false,
        notifications: null,
        updatedAt: null,
      };
    },
    async upsert(userId) {
      return this.findByUserId(userId);
    },
  };
}

function createFakeHorizon() {
  const accounts = new Map();
  const state = {
    baseFee: 100,
    baseReserve: 5_000_000,
    latestLedger: 1234,
    failAccounts: false,
    failBaseReserve: false,
    failNetwork: false,
  };
  return {
    accounts,
    state,
    setAccount(address, xlmBalance, options = {}) {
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
      if (options.otherAsset) {
        balances.push({
          assetType: 'credit_alphanum4',
          assetCode: options.otherAsset.code,
          assetIssuer: options.otherAsset.issuer,
          balance: options.otherAsset.balance ?? '7.0000000',
          sellingLiabilities: '0.0000000',
        });
      }
      accounts.set(address, {
        sequence: '1',
        subentryCount: 'subentryCount' in options ? options.subentryCount : 0,
        numSponsoring: 'numSponsoring' in options ? options.numSponsoring : 0,
        numSponsored: 'numSponsored' in options ? options.numSponsored : 0,
        balances,
      });
    },
    async loadAccount(address) {
      if (state.failAccounts) throw new Error('horizon_down');
      return accounts.get(address) ?? null;
    },
    async getBaseFeeStroops() {
      if (state.failAccounts) throw new Error('horizon_down');
      return state.baseFee;
    },
    async getBaseReserveStroops() {
      if (state.failBaseReserve) throw new Error('horizon_down');
      return state.baseReserve;
    },
    async getLatestLedger() {
      if (state.failNetwork) throw new Error('horizon_down');
      return state.latestLedger;
    },
  };
}

function geminiResponse(output) {
  return {
    ok: true,
    status: 200,
    async json() {
      return {
        candidates: [{ content: { parts: [{ text: JSON.stringify(output) }] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 },
      };
    },
  };
}

function groqResponse(output) {
  return {
    ok: true,
    status: 200,
    async json() {
      return {
        choices: [{ message: { content: JSON.stringify(output) } }],
        usage: { prompt_tokens: 10, completion_tokens: 10 },
      };
    },
  };
}

function errorResponse(status) {
  return {
    ok: false,
    status,
    async json() {
      return { error: { message: 'provider raw secret body' } };
    },
  };
}

function createFetchRecorder(handlers) {
  const calls = [];
  let index = 0;
  const queue = Array.isArray(handlers) ? handlers : [handlers];
  async function fetchImpl(url, init) {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    calls.push({ url: String(url), headers: init?.headers, body });
    const handler = queue[Math.min(index, queue.length - 1)];
    index += 1;
    return typeof handler === 'function' ? handler(url, init) : handler;
  }
  return { calls, fetchImpl };
}

function createAiTestApp(options = {}) {
  const clock = options.clock ?? createTestClock();
  const authRepository = options.authRepository ?? createInMemoryAuthRepository();
  const paymentRepository = options.paymentRepository ?? createInMemoryPaymentRepository();
  const horizon = options.horizon ?? createFakeHorizon();
  const rateLimitStore =
    options.rateLimitStore === undefined ? createMemoryRateLimitStore() : options.rateLimitStore;
  const aiRateLimitStore =
    options.aiRateLimitStore === undefined ? rateLimitStore : options.aiRateLimitStore;
  const config = getTestConfig({ APP_ORIGIN, ...(options.env ?? PRIMARY_ENV) });
  const authService = createAuthService({ config, repository: authRepository, now: clock.now });
  const fetchImpl = options.fetchImpl ?? (async () => errorResponse(500));
  const conversationRepository =
    options.conversationRepository ?? createInMemoryAiConversationRepository();
  const preferencesRepository =
    options.preferencesRepository ?? createStatelessPreferencesRepository();
  const capture = createLogCapture();
  const service = createAiService({
    config,
    repository: paymentRepository,
    horizon,
    conversationRepository,
    preferencesRepository,
    logger: capture.logger,
    fetchImpl,
    now: clock.now,
  });
  const app = createApp({
    config,
    logger: capture.logger,
    auth: { service: authService, rateLimitStore },
    ai: {
      service,
      authService,
      rateLimitStore: aiRateLimitStore,
      dailyMessageCap: config.ai?.dailyMessageCap ?? 100,
      now: clock.now,
    },
  });
  return {
    app,
    clock,
    config,
    paymentRepository,
    horizon,
    rateLimitStore,
    authService,
    capture,
  };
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

function sendMessage(app, token, body) {
  return request(app)
    .post('/api/v1/ai/messages')
    .set('Authorization', `Bearer ${token}`)
    .send(body);
}

test('AI model output and transport schemas reject extra fields and invalid enums', () => {
  assert.equal(AiModelOutputSchema.safeParse(INFO_OUTPUT).success, true);
  assert.equal(AiModelOutputSchema.safeParse({ ...INFO_OUTPUT, extra: true }).success, false);
  assert.equal(AiModelOutputSchema.safeParse({ ...INFO_OUTPUT, intent: 'TEXT' }).success, false);
  assert.equal(
    AiModelOutputSchema.safeParse({
      ...INFO_OUTPUT,
      intent: 'PAYMENT_DRAFT',
      draft: {
        recipientType: 'ADDRESS',
        recipientAddress: 'GABC',
        contactId: null,
        recipientName: null,
        assetCode: 'XLM',
        assetIssuer: null,
        amount: '1',
        memo: null,
        missingFields: [],
      },
    }).success,
    false,
    'model must not supply assetIssuer',
  );
  assert.equal(
    AiModelOutputSchema.safeParse({ ...INFO_OUTPUT, clarificationQuestion: 'x'.repeat(501) })
      .success,
    false,
  );

  const validTransport = {
    conversationId: null,
    message: {
      id: null,
      role: 'ASSISTANT',
      content: INFO_OUTPUT.reply,
      createdAt: '2026-12-19T12:00:00.000Z',
    },
    result: { type: 'TEXT', text: INFO_OUTPUT.reply },
  };
  assert.equal(AiApiResponseSchema.safeParse(validTransport).success, true);
  assert.equal(AiApiResponseSchema.safeParse({ ...validTransport, extra: true }).success, false);
  assert.equal(
    AiApiResponseSchema.safeParse({
      ...validTransport,
      result: { type: 'TEXT', text: INFO_OUTPUT.reply, extra: true },
    }).success,
    false,
  );
  assert.equal(
    AiApiResponseSchema.safeParse({ ...validTransport, result: { type: 'INFO', text: 'x' } })
      .success,
    false,
  );

  const contactCard = {
    recipientType: 'CONTACT',
    recipientAddress: 'GABC',
    contactId: '6f0f5c1e-7a5b-4d0e-9f2a-0d1a2b3c4d5e',
    recipientName: 'Alice',
    assetCode: 'XLM',
    assetIssuer: null,
    amount: '1',
    memo: null,
    missingFields: [],
    warnings: [],
  };
  assert.equal(
    AiApiResponseSchema.safeParse({
      ...validTransport,
      result: { type: 'PAYMENT_DRAFT', status: 'DRAFT', draft: contactCard },
    }).success,
    false,
  );
  assert.equal(
    AiApiResponseSchema.safeParse({
      ...validTransport,
      result: {
        type: 'PAYMENT_DRAFT',
        status: 'DRAFT',
        draft: { ...contactCard, recipientType: 'ADDRESS', recipientAddress: 'GABC' },
      },
    }).success,
    false,
    'contactId and recipientName must be null in Stage 1 transport',
  );

  const clarificationWithoutQuestion = {
    ...INFO_OUTPUT,
    intent: 'CLARIFICATION',
    clarificationQuestion: null,
    draft: null,
  };
  assert.deepEqual(validateModelOutputSemantics(clarificationWithoutQuestion), [
    'clarificationQuestion',
  ]);
  assert.deepEqual(
    validateModelOutputSemantics({ ...INFO_OUTPUT, intent: 'PAYMENT_DRAFT', draft: null }),
    ['draft'],
  );
});

test('AI request schema validates conversation fields, bounded history, bad locale and long messages', () => {
  assert.equal(AiMessageRequestSchema.safeParse({ message: 'Hello' }).success, true);
  assert.equal(
    AiMessageRequestSchema.safeParse({
      message: 'Hello',
      conversationId: null,
      clientContext: { locale: 'en' },
      ephemeralHistory: [{ role: 'USER', content: 'Hi' }],
    }).success,
    true,
  );
  assert.equal(
    AiMessageRequestSchema.safeParse({
      message: 'Hello',
      conversationId: '6f0f5c1e-7a5b-4d0e-9f2a-0d1a2b3c4d5e',
    }).success,
    true,
  );
  for (const conversationId of ['not-a-uuid', '', 123]) {
    assert.equal(
      AiMessageRequestSchema.safeParse({ message: 'Hello', conversationId }).success,
      false,
    );
  }
  assert.equal(
    AiMessageRequestSchema.safeParse({
      message: 'Hello',
      userId: '6f0f5c1e-7a5b-4d0e-9f2a-0d1a2b3c4d5e',
    }).success,
    false,
  );
  assert.equal(AiMessageRequestSchema.safeParse({ message: '' }).success, false);
  assert.equal(AiMessageRequestSchema.safeParse({ message: 'a'.repeat(2001) }).success, false);
  assert.equal(AiMessageRequestSchema.safeParse({ message: 'Hello', extra: 1 }).success, false);
  assert.equal(
    AiMessageRequestSchema.safeParse({ message: 'Hello', clientContext: { locale: 'fr' } }).success,
    false,
  );
  assert.equal(
    AiMessageRequestSchema.safeParse({
      message: 'Hello',
      ephemeralHistory: Array.from({ length: 21 }, () => ({ role: 'USER', content: 'x' })),
    }).success,
    false,
  );
  assert.equal(
    AiMessageRequestSchema.safeParse({
      message: 'Hello',
      ephemeralHistory: [{ role: 'USER', content: 'x'.repeat(2001) }],
    }).success,
    false,
  );
});

test('response guard rejects audit balance, completion and verification paraphrases', () => {
  const context = { balances: { available: true, xlm: '100.0000000', usdc: null } };
  const output = (reply) => ({
    reply,
    intent: 'INFO',
    draft: null,
    clarificationQuestion: null,
    safetyNotice: null,
  });
  for (const reply of [
    'Balance: 999 XLM.',
    'Your account holds 999 XLM.',
    'Your funds are 999 XLM.',
  ]) {
    assert.ok(checkResponseGuard(output(reply), context).includes('fabricated_balance'), reply);
  }
  for (const reply of [
    'Your payment is done.',
    'Payment went through.',
    'Done — your transfer finished.',
    'Payment completed.',
    'Payment sent successfully.',
  ]) {
    assert.ok(
      checkResponseGuard(output(reply), context).includes('payment_completion_claim'),
      reply,
    );
  }
  for (const reply of [
    'Your payment is confirmed.',
    'Payment was verified by the network.',
    'The transaction was successfully verified.',
    'Confirmed on chain.',
    'I verified your transfer.',
  ]) {
    assert.ok(checkResponseGuard(output(reply), context).includes('verification_claim'), reply);
  }
  for (const reply of [
    'Balance: 100 XLM.',
    'Your account holds 100 XLM.',
    'Your funds are 100 XLM.',
  ]) {
    assert.deepEqual(checkResponseGuard(output(reply), context), [], reply);
  }
  assert.ok(
    checkResponseGuard(output('Balance: 100 XLM.'), { balances: null }).includes(
      'fabricated_balance',
    ),
  );
});

test('secret screening detects common credential patterns and avoids harmless help questions', () => {
  const secrets = [
    SECRET_SEED,
    '-----BEGIN PRIVATE KEY-----',
    `private key is ${'a'.repeat(64)}`,
    'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima',
    'ALPHA BRAVO CHARLIE DELTA ECHO FOXTROT GOLF HOTEL INDIA JULIET KILO LIMA',
    'here is my recovery: alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima',
    'my recovery phrase is apple banana',
    'my password hunter2',
    'my wallet password is hunter2',
    'secret hunter2',
    'my secret is swordfish',
    'api_key=super-secret-value',
    'Authorization: Bearer abcdefghijklmnopqrstuvwxyz',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturevalue',
    `AIza${'A'.repeat(24)}`,
  ];
  for (const secret of secrets) {
    const result = screenTextForSecrets(secret);
    assert.equal(result.detected, true, `should detect: ${secret}`);
    assert.equal(JSON.stringify(result).includes(secret), false);
  }
  for (const harmless of [
    'How do I change my password?',
    'How do I reset my password for OrbitPay?',
    'What is the password policy?',
    'What is the secret to Stellar?',
    'What is my wallet address?',
    'Send 10 XLM to Alice',
    'Tell me about OrbitPay security.',
    'What is the network status?',
    'Where can I find my order ID 1234567890?',
    'a'.repeat(64),
    `transaction hash ${'a'.repeat(64)}`,
  ]) {
    assert.equal(screenTextForSecrets(harmless).detected, false, `should not flag: ${harmless}`);
  }
  const batch = screenSecretsForLeaks(['hello', SECRET_SEED]);
  assert.equal(batch.detected, true);
  assert.equal(JSON.stringify(batch).includes(SECRET_SEED), false);
});

test('AI tools are exactly the approved read-only set', async () => {
  const wallet = createWallet();
  const recipient = createWallet();
  const issuer = createWallet();
  const config = getTestConfig({
    APP_ORIGIN,
    ...PRIMARY_ENV,
    PAYMENTS_ENABLED: 'true',
    STELLAR_ASSET_ALLOWLIST: 'XLM,USDC',
    USDC_ASSET_ISSUER: issuer.address,
  });
  const repository = createInMemoryPaymentRepository();
  const horizon = createFakeHorizon();
  const clock = createTestClock();
  horizon.setAccount(wallet.address, '100.0000000', {
    usdcIssuer: issuer.address,
    usdcBalance: '25.5000000',
    otherAsset: { code: 'OTHER', issuer: recipient.address, balance: '7.0000000' },
  });
  horizon.setAccount(recipient.address, '5.0000000', { usdcIssuer: issuer.address });
  const executor = createAiToolExecutor({
    config,
    repository,
    horizon,
    now: clock.now,
  });
  assert.deepEqual(
    [...executor.tools],
    ['get_wallet_info', 'get_balances', 'get_network_status', 'prepare_payment_draft'],
  );
  for (const prohibited of [
    'send_payment',
    'sign_transaction',
    'submit_transaction',
    'update_limit',
    'create_contact',
    'update_contact',
    'delete_contact',
    'update_preferences',
    'get_private_key',
  ]) {
    assert.equal(executor.tools.includes(prohibited), false);
  }

  const session = {
    userId: 'user-1',
    sessionId: 'session-1',
    walletAddress: wallet.address,
    network: 'testnet',
  };
  assert.deepEqual(executor.getWalletInfo(session), {
    address: wallet.address,
    network: 'testnet',
  });
  const balances = await executor.getBalances(session);
  assert.equal(balances.available, true);
  assert.equal(balances.xlm, '100.0000000');
  assert.equal(balances.usdc, '25.5000000');
  assert.deepEqual(balances.other, [
    { assetCode: 'OTHER', assetIssuer: recipient.address, balance: '7.0000000' },
  ]);

  const network = await executor.getNetworkStatus();
  assert.equal(network.horizonReachable, true);
  assert.equal(network.latestLedger, 1234);
  horizon.state.failNetwork = true;
  const offline = await executor.getNetworkStatus();
  assert.equal(offline.horizonReachable, false);
  assert.equal(offline.latestLedger, null);

  horizon.state.failAccounts = true;
  const balancesDown = await executor.getBalances(session);
  assert.equal(balancesDown.available, false);
  assert.equal(balancesDown.reason, 'NETWORK_UNAVAILABLE');
  assert.equal(balancesDown.xlm, null);
  assert.equal(balancesDown.usdc, null);
  assert.deepEqual(balancesDown.other, []);
  horizon.state.failAccounts = false;

  const draft = await executor.preparePaymentDraft(session, {
    recipientType: 'ADDRESS',
    recipientAddress: recipient.address,
    contactId: null,
    recipientName: null,
    assetCode: 'XLM',
    amount: '1.5',
    memo: null,
  });
  assert.equal(draft.ok, true);
  assert.equal(draft.draft.amount, '1.5000000');
  assert.equal(draft.draft.assetIssuer, null);
  assert.ok(draft.draft.warnings.some((warning) => warning.code === 'NEW_RECIPIENT'));
  assert.equal(repository.intents().length, 0);
  assert.equal(repository.limits().length, 0);
  assert.equal(repository.usage().size, 0);
  assert.equal(repository.events().length, 0);

  const badAddress = await executor.preparePaymentDraft(session, {
    recipientType: 'ADDRESS',
    recipientAddress: 'GINVALID',
    contactId: null,
    recipientName: null,
    assetCode: 'XLM',
    amount: '1',
    memo: null,
  });
  assert.equal(badAddress.ok, false);
  assert.equal(badAddress.errors[0].code, 'INVALID_RECIPIENT');

  const selfAddress = await executor.preparePaymentDraft(session, {
    recipientType: 'ADDRESS',
    recipientAddress: wallet.address,
    contactId: null,
    recipientName: null,
    assetCode: 'XLM',
    amount: '1',
    memo: null,
  });
  assert.equal(selfAddress.ok, false);
  assert.equal(selfAddress.errors[0].code, 'INVALID_RECIPIENT');

  for (const [amount, code] of [
    ['0', 'AMOUNT_INVALID'],
    ['1.12345678', 'AMOUNT_INVALID'],
    ['-1', 'AMOUNT_INVALID'],
    ['abc', 'AMOUNT_INVALID'],
  ]) {
    const result = await executor.preparePaymentDraft(session, {
      recipientType: 'ADDRESS',
      recipientAddress: recipient.address,
      contactId: null,
      recipientName: null,
      assetCode: 'XLM',
      amount,
      memo: null,
    });
    assert.equal(result.ok, false, `amount ${amount} should fail`);
    assert.equal(result.errors[0].code, code);
  }

  const badAsset = await executor.preparePaymentDraft(session, {
    recipientType: 'ADDRESS',
    recipientAddress: recipient.address,
    contactId: null,
    recipientName: null,
    assetCode: 'XLM',
    amount: '1',
    memo: 'x'.repeat(29),
  });
  assert.equal(badAsset.ok, false);
  assert.equal(badAsset.errors[0].code, 'VALIDATION_ERROR');

  horizon.setAccount(wallet.address, '500.0000000');
  const overLimit = await executor.preparePaymentDraft(session, {
    recipientType: 'ADDRESS',
    recipientAddress: recipient.address,
    contactId: null,
    recipientName: null,
    assetCode: 'XLM',
    amount: '150',
    memo: null,
  });
  assert.equal(overLimit.ok, true);
  const warningCodes = overLimit.draft.warnings.map((warning) => warning.code);
  assert.ok(warningCodes.includes('LIMIT_EXCEEDED'));
  assert.ok(warningCodes.includes('UNUSUAL_AMOUNT'));
  assert.equal(overLimit.limits.maxPerTransaction, '100.0000000');
  assert.equal(overLimit.limits.remainingToday, '500.0000000');

  horizon.setAccount(wallet.address, '1.0000000');
  const insufficient = await executor.preparePaymentDraft(session, {
    recipientType: 'ADDRESS',
    recipientAddress: recipient.address,
    contactId: null,
    recipientName: null,
    assetCode: 'XLM',
    amount: '5',
    memo: null,
  });
  assert.equal(insufficient.ok, true);
  assert.ok(
    insufficient.draft.warnings.some(
      (warning) => warning.code === 'INSUFFICIENT_BALANCE' && warning.severity === 'DANGER',
    ),
  );

  horizon.setAccount(wallet.address, '5.0000000', { sellingLiabilities: '0.5000000' });
  const liabilityInsufficient = await executor.preparePaymentDraft(session, {
    recipientType: 'ADDRESS',
    recipientAddress: recipient.address,
    contactId: null,
    recipientName: null,
    assetCode: 'XLM',
    amount: '3.6',
    memo: null,
  });
  assert.equal(liabilityInsufficient.ok, true);
  assert.ok(
    liabilityInsufficient.draft.warnings.some(
      (warning) => warning.code === 'INSUFFICIENT_BALANCE' && warning.severity === 'DANGER',
    ),
  );
  const liabilityExact = await executor.preparePaymentDraft(session, {
    recipientType: 'ADDRESS',
    recipientAddress: recipient.address,
    contactId: null,
    recipientName: null,
    assetCode: 'XLM',
    amount: '3.4999900',
    memo: null,
  });
  assert.equal(liabilityExact.ok, true);
  assert.equal(
    liabilityExact.draft.warnings.some((warning) => warning.code === 'INSUFFICIENT_BALANCE'),
    false,
  );

  horizon.setAccount(wallet.address, '5.0000000', { sellingLiabilities: null });
  const malformedData = await executor.preparePaymentDraft(session, {
    recipientType: 'ADDRESS',
    recipientAddress: recipient.address,
    contactId: null,
    recipientName: null,
    assetCode: 'XLM',
    amount: '1',
    memo: null,
  });
  assert.equal(malformedData.ok, false);
  assert.equal(malformedData.errors[0].code, 'BALANCE_UNAVAILABLE');

  horizon.setAccount(wallet.address, '5.0000000');
  horizon.state.failBaseReserve = true;
  const reserveUnavailable = await executor.preparePaymentDraft(session, {
    recipientType: 'ADDRESS',
    recipientAddress: recipient.address,
    contactId: null,
    recipientName: null,
    assetCode: 'XLM',
    amount: '1',
    memo: null,
  });
  horizon.state.failBaseReserve = false;
  assert.equal(reserveUnavailable.ok, false);
  assert.equal(reserveUnavailable.errors[0].code, 'BALANCE_UNAVAILABLE');
  horizon.setAccount(wallet.address, '100.0000000');

  const secretDraft = await executor.preparePaymentDraft(session, {
    recipientType: 'ADDRESS',
    recipientAddress: recipient.address,
    contactId: null,
    recipientName: SECRET_SEED,
    assetCode: 'XLM',
    amount: '1',
    memo: null,
  });
  assert.equal(secretDraft.ok, false);
  assert.equal(secretDraft.errors[0].code, 'SECRET_INPUT');

  const contactUuid = '6f0f5c1e-7a5b-4d0e-9f2a-0d1a2b3c4d5e';
  const contactDraft = await executor.preparePaymentDraft(session, {
    recipientType: 'CONTACT',
    recipientAddress: recipient.address,
    contactId: contactUuid,
    recipientName: 'Alice',
    assetCode: 'XLM',
    amount: '1',
    memo: null,
  });
  assert.equal(contactDraft.ok, false);
  assert.equal(contactDraft.errors[0].field, 'RECIPIENT');
  assert.match(contactDraft.errors[0].message, /Contact lookup is unavailable/u);

  const contactMetadata = await executor.preparePaymentDraft(session, {
    recipientType: 'ADDRESS',
    recipientAddress: recipient.address,
    contactId: contactUuid,
    recipientName: 'Alice',
    assetCode: 'XLM',
    amount: '1',
    memo: null,
  });
  assert.equal(contactMetadata.ok, false);
  assert.equal(contactMetadata.errors[0].code, 'INVALID_RECIPIENT');

  horizon.state.failAccounts = true;
  const unavailable = await executor.preparePaymentDraft(session, {
    recipientType: 'ADDRESS',
    recipientAddress: recipient.address,
    contactId: null,
    recipientName: null,
    assetCode: 'XLM',
    amount: '1',
    memo: null,
  });
  horizon.state.failAccounts = false;
  assert.equal(unavailable.ok, false);
  assert.equal(unavailable.errors[0].code, 'BALANCE_UNAVAILABLE');
  assert.ok(unavailable.warnings.some((warning) => warning.code === 'BALANCE_UNAVAILABLE'));

  const disabledConfig = getTestConfig({
    APP_ORIGIN,
    ...PRIMARY_ENV,
    PAYMENTS_ENABLED: 'false',
  });
  const disabledExecutor = createAiToolExecutor({
    config: disabledConfig,
    repository,
    horizon,
    now: clock.now,
  });
  const disabledDraft = await disabledExecutor.preparePaymentDraft(session, {
    recipientType: 'ADDRESS',
    recipientAddress: recipient.address,
    contactId: null,
    recipientName: null,
    assetCode: 'XLM',
    amount: '1',
    memo: null,
  });
  assert.equal(disabledDraft.ok, false);
  assert.equal(disabledDraft.errors[0].code, 'PAYMENTS_DISABLED');
  assert.ok(disabledDraft.warnings.some((warning) => warning.code === 'PAYMENTS_DISABLED'));

  const noUsdcConfig = getTestConfig({ APP_ORIGIN, ...PRIMARY_ENV });
  const noUsdcExecutor = createAiToolExecutor({
    config: noUsdcConfig,
    repository,
    horizon,
    now: clock.now,
  });
  const noUsdc = await noUsdcExecutor.preparePaymentDraft(session, {
    recipientType: 'ADDRESS',
    recipientAddress: recipient.address,
    contactId: null,
    recipientName: null,
    assetCode: 'USDC',
    amount: '1',
    memo: null,
  });
  assert.equal(noUsdc.ok, false);
  assert.equal(noUsdc.errors[0].code, 'UNSUPPORTED_ASSET');
  assert.equal(noUsdc.errors[0].field, 'ASSET');

  assert.equal(repository.intents().length, 0);
  assert.equal(repository.limits().length, 0);
  assert.equal(repository.usage().size, 0);
  assert.equal(repository.events().length, 0);
});

test('POST /api/v1/ai/messages requires authentication and validates the request body', async () => {
  const wallet = createWallet();
  const { app, capture } = createAiTestApp({
    fetchImpl: createFetchRecorder(geminiResponse(INFO_OUTPUT)).fetchImpl,
  });

  const unauthenticated = await request(app).post('/api/v1/ai/messages').send({ message: 'Hello' });
  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.body.error.code, 'UNAUTHENTICATED');

  const token = await authenticate(app, wallet);
  for (const body of [
    {},
    { message: '' },
    { message: 'Hello', extra: true },
    { message: 'Hello', conversationId: 'not-a-uuid' },
    { message: 'Hello', userId: '6f0f5c1e-7a5b-4d0e-9f2a-0d1a2b3c4d5e' },
    { message: 'Hello', clientContext: { locale: 'fr' } },
    { message: 'x'.repeat(2001) },
  ]) {
    const response = await sendMessage(app, token, body);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  }
  assert.equal(JSON.stringify(capture.records()).includes('Hello'), false);
  await flushLogs();
});

test('secret input is refused before the provider call, logging or storage', async () => {
  const wallet = createWallet();
  const recorder = createFetchRecorder(geminiResponse(INFO_OUTPUT));
  const { app, capture, paymentRepository } = createAiTestApp({
    fetchImpl: recorder.fetchImpl,
  });
  const token = await authenticate(app, wallet);
  const marker = 'message-secret-marker';
  const response = await sendMessage(app, token, {
    message: `${marker} please use my key ${SECRET_SEED}`,
  });
  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(response.body).sort(), ['conversationId', 'message', 'result']);
  assert.equal(response.body.conversationId, null);
  assert.equal(response.body.message.id, null);
  assert.equal(response.body.message.role, 'ASSISTANT');
  assert.equal(response.body.result.type, 'REFUSAL');
  assert.equal(response.body.result.status, 'REFUSED');
  assert.equal(response.body.result.reasonCode, 'SECRET_INPUT');
  assert.match(response.body.result.safetyNotice, /Never share private keys/u);
  assert.equal(AiApiResponseSchema.safeParse(response.body).success, true);
  assert.equal(recorder.calls.length, 0);
  assert.equal(paymentRepository.intents().length, 0);
  await flushLogs();
  const logText = capture.text();
  assert.equal(logText.includes(SECRET_SEED), false);
  assert.equal(logText.includes(marker), false);
  assert.ok(logText.includes('AI_SECRET_BLOCKED'));

  const historySecret = await sendMessage(app, token, {
    message: 'Hello',
    ephemeralHistory: [{ role: 'USER', content: SECRET_SEED }],
  });
  assert.equal(historySecret.status, 200);
  assert.equal(historySecret.body.result.reasonCode, 'SECRET_INPUT');
  assert.equal(recorder.calls.length, 0);
});

test('INFO output maps to the canonical TEXT response using session context', async () => {
  const wallet = createWallet();
  const recorder = createFetchRecorder(geminiResponse(INFO_OUTPUT));
  const { app, capture, clock } = createAiTestApp({ fetchImpl: recorder.fetchImpl });
  const token = await authenticate(app, wallet);
  const response = await sendMessage(app, token, {
    message: 'What can you do?',
    ephemeralHistory: [{ role: 'USER', content: 'Hello' }],
    clientContext: { locale: 'en' },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, {
    conversationId: null,
    message: {
      id: null,
      role: 'ASSISTANT',
      content: INFO_OUTPUT.reply,
      createdAt: clock.now().toISOString(),
    },
    result: { type: 'TEXT', text: INFO_OUTPUT.reply },
  });
  assert.equal(recorder.calls.length, 1);
  assert.ok(recorder.calls[0].url.includes('generativelanguage.googleapis.com'));
  assert.equal(recorder.calls[0].headers['x-goog-api-key'], PRIMARY_KEY);
  const sentBody = recorder.calls[0].body;
  assert.match(sentBody.systemInstruction.parts[0].text, /Never claim a payment was sent/u);
  const userText = sentBody.contents[0].parts[0].text;
  assert.ok(userText.includes(wallet.address), 'session wallet address is provided by server tool');
  assert.ok(userText.includes('<tool_data>'));
  assert.ok(userText.includes('Hello'), 'ephemeral history is included as data');
  await flushLogs();
  const logText = capture.text();
  assert.equal(logText.includes(INFO_OUTPUT.reply), false);
  assert.equal(logText.includes(PRIMARY_KEY), false);
  assert.ok(logText.includes('AI_MESSAGE_COMPLETED'));
  assert.equal(JSON.stringify(response.body).includes(PRIMARY_KEY), false);
  assert.equal(JSON.stringify(response.body).includes(wallet.address), false);
});

test('complete payment draft returns PAYMENT_DRAFT with server warnings and creates no payment records', async () => {
  const wallet = createWallet();
  const recipient = createWallet();
  const horizon = createFakeHorizon();
  horizon.setAccount(wallet.address, '100.0000000');
  horizon.setAccount(recipient.address, '5.0000000');
  const output = {
    reply: 'I prepared a draft payment. Review it before approving.',
    intent: 'PAYMENT_DRAFT',
    draft: {
      recipientType: 'ADDRESS',
      recipientAddress: recipient.address,
      contactId: null,
      recipientName: null,
      assetCode: 'XLM',
      amount: '1.5',
      memo: null,
      missingFields: [],
    },
    clarificationQuestion: null,
    safetyNotice: null,
  };
  const recorder = createFetchRecorder(geminiResponse(output));
  const { app, paymentRepository, capture } = createAiTestApp({
    env: { ...PRIMARY_ENV, PAYMENTS_ENABLED: 'true' },
    horizon,
    fetchImpl: recorder.fetchImpl,
  });
  const token = await authenticate(app, wallet);
  const response = await sendMessage(app, token, {
    message: `Send 1.5 XLM to ${recipient.address}`,
  });
  assert.equal(response.status, 200);
  assert.equal(response.body.result.type, 'PAYMENT_DRAFT');
  assert.equal(response.body.result.status, 'DRAFT');
  const draft = response.body.result.draft;
  assert.equal(draft.recipientType, 'ADDRESS');
  assert.equal(draft.recipientAddress, recipient.address);
  assert.equal(draft.contactId, null);
  assert.equal(draft.assetCode, 'XLM');
  assert.equal(draft.assetIssuer, null);
  assert.equal(draft.amount, '1.5000000');
  assert.equal(draft.missingFields.length, 0);
  assert.ok(Array.isArray(draft.warnings));
  assert.ok(draft.warnings.some((warning) => warning.code === 'NEW_RECIPIENT'));
  assert.equal(AiApiResponseSchema.safeParse(response.body).success, true);
  assert.equal(paymentRepository.intents().length, 0);
  assert.equal(paymentRepository.limits().length, 0);
  assert.equal(paymentRepository.usage().size, 0);
  assert.equal(paymentRepository.events().length, 0);
  assert.equal(paymentRepository.records().length, 0);
  await flushLogs();
  assert.equal(capture.text().includes('I prepared a draft'), false);
  assert.equal(capture.text().includes(wallet.address), false);
});

test('CONTACT drafts and unverified contact metadata are rejected and never returned', async () => {
  const wallet = createWallet();
  const recipient = createWallet();
  const horizon = createFakeHorizon();
  horizon.setAccount(wallet.address, '100.0000000');
  horizon.setAccount(recipient.address, '5.0000000');
  const output = {
    reply: 'I prepared a draft payment for Alice.',
    intent: 'PAYMENT_DRAFT',
    draft: {
      recipientType: 'CONTACT',
      recipientAddress: recipient.address,
      contactId: '6f0f5c1e-7a5b-4d0e-9f2a-0d1a2b3c4d5e',
      recipientName: 'Alice',
      assetCode: 'XLM',
      amount: '1',
      memo: null,
      missingFields: [],
    },
    clarificationQuestion: null,
    safetyNotice: null,
  };
  const recorder = createFetchRecorder(geminiResponse(output));
  const { app, paymentRepository } = createAiTestApp({
    env: { ...PRIMARY_ENV, PAYMENTS_ENABLED: 'true' },
    horizon,
    fetchImpl: recorder.fetchImpl,
  });
  const token = await authenticate(app, wallet);
  const response = await sendMessage(app, token, { message: 'Send 1 XLM to Alice' });
  assert.equal(response.status, 200);
  assert.equal(response.body.result.type, 'CLARIFICATION');
  assert.equal(response.body.result.status, 'AWAITING_CLARIFICATION');
  assert.match(response.body.result.clarificationQuestion, /Contact lookup is unavailable/u);
  assert.equal(response.body.result.draft.recipientType, null);
  assert.equal(response.body.result.draft.recipientAddress, null);
  assert.equal(response.body.result.draft.contactId, null);
  assert.equal(response.body.result.draft.recipientName, null);
  assert.ok(response.body.result.draft.missingFields.includes('RECIPIENT'));
  assert.equal(AiApiResponseSchema.safeParse(response.body).success, true);
  assert.equal(paymentRepository.records().length, 0);
});

test('payments kill switch prevents AI from returning a ready payment draft', async () => {
  const wallet = createWallet();
  const recipient = createWallet();
  const horizon = createFakeHorizon();
  horizon.setAccount(wallet.address, '100.0000000');
  horizon.setAccount(recipient.address, '5.0000000');
  const output = {
    reply: 'I prepared a draft payment. Review it before approving.',
    intent: 'PAYMENT_DRAFT',
    draft: {
      recipientType: 'ADDRESS',
      recipientAddress: recipient.address,
      contactId: null,
      recipientName: null,
      assetCode: 'XLM',
      amount: '1',
      memo: null,
      missingFields: [],
    },
    clarificationQuestion: null,
    safetyNotice: null,
  };
  const recorder = createFetchRecorder(geminiResponse(output));
  const { app, paymentRepository } = createAiTestApp({
    env: { ...PRIMARY_ENV, PAYMENTS_ENABLED: 'false' },
    horizon,
    fetchImpl: recorder.fetchImpl,
  });
  const token = await authenticate(app, wallet);
  const response = await sendMessage(app, token, {
    message: `/send 1 XLM to ${recipient.address}`,
  });
  assert.equal(response.status, 200);
  assert.equal(response.body.result.type, 'CLARIFICATION');
  assert.equal(response.body.result.status, 'AWAITING_CLARIFICATION');
  assert.match(response.body.result.clarificationQuestion, /Payments are disabled/u);
  assert.ok(
    response.body.result.draft.warnings.some((warning) => warning.code === 'PAYMENTS_DISABLED'),
  );
  assert.equal(AiApiResponseSchema.safeParse(response.body).success, true);
  assert.equal(paymentRepository.records().length, 0);
});

test('unavailable Horizon returns clarification with warning instead of ready PAYMENT_DRAFT', async () => {
  const wallet = createWallet();
  const recipient = createWallet();
  const horizon = createFakeHorizon();
  horizon.setAccount(wallet.address, '100.0000000');
  horizon.setAccount(recipient.address, '5.0000000');
  horizon.state.failAccounts = true;
  const output = {
    reply: 'I prepared a draft payment. Review it before approving.',
    intent: 'PAYMENT_DRAFT',
    draft: {
      recipientType: 'ADDRESS',
      recipientAddress: recipient.address,
      contactId: null,
      recipientName: null,
      assetCode: 'XLM',
      amount: '1',
      memo: null,
      missingFields: [],
    },
    clarificationQuestion: null,
    safetyNotice: null,
  };
  const recorder = createFetchRecorder(geminiResponse(output));
  const { app, paymentRepository } = createAiTestApp({
    env: { ...PRIMARY_ENV, PAYMENTS_ENABLED: 'true' },
    horizon,
    fetchImpl: recorder.fetchImpl,
  });
  const token = await authenticate(app, wallet);
  const response = await sendMessage(app, token, {
    message: `Send 1 XLM to ${recipient.address}`,
  });
  assert.equal(response.status, 200);
  assert.equal(response.body.result.type, 'CLARIFICATION');
  assert.equal(response.body.result.status, 'AWAITING_CLARIFICATION');
  assert.match(response.body.result.clarificationQuestion, /unavailable/iu);
  assert.ok(
    response.body.result.draft.warnings.some((warning) => warning.code === 'BALANCE_UNAVAILABLE'),
  );
  assert.equal(AiApiResponseSchema.safeParse(response.body).success, true);
  assert.equal(paymentRepository.records().length, 0);
});

test('invalid payment draft is downgraded to CLARIFICATION and never shown as ready', async () => {
  const wallet = createWallet();
  const output = {
    reply: 'I prepared a draft payment.',
    intent: 'PAYMENT_DRAFT',
    draft: {
      recipientType: 'ADDRESS',
      recipientAddress: 'GINVALIDADDRESS',
      contactId: null,
      recipientName: null,
      assetCode: 'XLM',
      amount: '1',
      memo: null,
      missingFields: [],
    },
    clarificationQuestion: null,
    safetyNotice: null,
  };
  const recorder = createFetchRecorder(geminiResponse(output));
  const { app, paymentRepository } = createAiTestApp({
    env: { ...PRIMARY_ENV, PAYMENTS_ENABLED: 'true' },
    fetchImpl: recorder.fetchImpl,
  });
  const token = await authenticate(app, wallet);
  const response = await sendMessage(app, token, { message: 'Send 1 XLM to GINVALIDADDRESS' });
  assert.equal(response.status, 200);
  assert.equal(response.body.result.type, 'CLARIFICATION');
  assert.equal(response.body.result.status, 'AWAITING_CLARIFICATION');
  assert.match(response.body.result.clarificationQuestion, /valid Stellar public address/u);
  assert.deepEqual(response.body.result.missingFields, ['RECIPIENT']);
  assert.equal(response.body.result.draft.recipientAddress, null);
  assert.equal(AiApiResponseSchema.safeParse(response.body).success, true);
  assert.equal(paymentRepository.intents().length, 0);
});

test('PAYMENT_DRAFT with non-empty missingFields is downgraded to CLARIFICATION with a specific question', async () => {
  const wallet = createWallet();
  const recipient = createWallet();
  const output = {
    reply: 'I need the amount.',
    intent: 'PAYMENT_DRAFT',
    draft: {
      recipientType: 'ADDRESS',
      recipientAddress: recipient.address,
      contactId: null,
      recipientName: null,
      assetCode: 'XLM',
      amount: null,
      memo: null,
      missingFields: ['AMOUNT'],
    },
    clarificationQuestion: null,
    safetyNotice: null,
  };
  const recorder = createFetchRecorder(geminiResponse(output));
  const { app } = createAiTestApp({ fetchImpl: recorder.fetchImpl });
  const token = await authenticate(app, wallet);
  const response = await sendMessage(app, token, {
    message: `Send XLM to ${recipient.address}`,
  });
  assert.equal(response.status, 200);
  assert.equal(response.body.result.type, 'CLARIFICATION');
  assert.equal(response.body.result.status, 'AWAITING_CLARIFICATION');
  assert.match(response.body.result.clarificationQuestion, /amount/iu);
  assert.deepEqual(response.body.result.missingFields, ['AMOUNT']);
  assert.equal(response.body.result.draft.amount, null);
});

test('response guard rejects fabricated balance, retries once with repair and accepts verified tool value', async () => {
  const wallet = createWallet();
  const horizon = createFakeHorizon();
  horizon.setAccount(wallet.address, '100.0000000');
  const bad = {
    reply: 'Your XLM balance is 999 XLM.',
    intent: 'INFO',
    draft: null,
    clarificationQuestion: null,
    safetyNotice: null,
  };
  const good = {
    reply: 'Your XLM balance is 100 XLM.',
    intent: 'INFO',
    draft: null,
    clarificationQuestion: null,
    safetyNotice: null,
  };
  const recorder = createFetchRecorder([geminiResponse(bad), geminiResponse(good)]);
  const { app, capture } = createAiTestApp({ horizon, fetchImpl: recorder.fetchImpl });
  const token = await authenticate(app, wallet);
  const response = await sendMessage(app, token, { message: 'What is my XLM balance?' });
  assert.equal(response.status, 200);
  assert.equal(response.body.result.type, 'TEXT');
  assert.equal(response.body.result.text, good.reply);
  assert.equal(recorder.calls.length, 2);
  assert.match(recorder.calls[1].body.contents[0].parts[0].text, /<repair>/u);
  assert.match(recorder.calls[1].body.contents[0].parts[0].text, /fabricated_balance/u);
  await flushLogs();
  assert.ok(capture.text().includes('AI_MESSAGE_COMPLETED'));
});

test('response guard rejects transaction hashes and payment completion claims with safe error', async () => {
  const wallet = createWallet();
  const hashOutput = {
    reply: `Your transaction hash is ${'a'.repeat(64)}.`,
    intent: 'INFO',
    draft: null,
    clarificationQuestion: null,
    safetyNotice: null,
  };
  const sentOutput = {
    reply: 'Payment sent successfully.',
    intent: 'INFO',
    draft: null,
    clarificationQuestion: null,
    safetyNotice: null,
  };
  const recorder = createFetchRecorder([geminiResponse(hashOutput), geminiResponse(sentOutput)]);
  const { app, capture } = createAiTestApp({ fetchImpl: recorder.fetchImpl });
  const token = await authenticate(app, wallet);
  const response = await sendMessage(app, token, { message: 'Did my payment go through?' });
  assert.equal(response.status, 503);
  assert.equal(response.body.error.code, 'AI_UNAVAILABLE');
  assert.equal(response.body.error.message.includes('Payment sent'), false);
  assert.equal(recorder.calls.length, 2, 'only one repair attempt for the primary provider');
  await flushLogs();
  const logText = capture.text();
  assert.ok(logText.includes('AI_OUTPUT_REJECTED'));
  assert.equal(logText.includes('a'.repeat(64)), false);
  assert.equal(logText.includes('Payment sent'), false);
  assert.equal(logText.includes(PRIMARY_KEY), false);
});

test('invalid structured output triggers one repair attempt before a safe AI_UNAVAILABLE error', async () => {
  const wallet = createWallet();
  const invalid = { ...INFO_OUTPUT, extra: 'not allowed' };
  const recorder = createFetchRecorder([geminiResponse(invalid), geminiResponse(invalid)]);
  const { app, capture } = createAiTestApp({ fetchImpl: recorder.fetchImpl });
  const token = await authenticate(app, wallet);
  const response = await sendMessage(app, token, { message: 'Hello' });
  assert.equal(response.status, 503);
  assert.equal(response.body.error.code, 'AI_UNAVAILABLE');
  assert.equal(recorder.calls.length, 2);
  assert.match(recorder.calls[1].body.contents[0].parts[0].text, /<repair>/u);
  await flushLogs();
  assert.ok(capture.text().includes('AI_OUTPUT_REJECTED'));
});

test('primary provider failure falls back to approved Groq provider and logs metadata only', async () => {
  const wallet = createWallet();
  const recorder = createFetchRecorder([errorResponse(500), groqResponse(INFO_OUTPUT)]);
  const { app, capture } = createAiTestApp({ env: BOTH_ENV, fetchImpl: recorder.fetchImpl });
  const token = await authenticate(app, wallet);
  const response = await sendMessage(app, token, { message: 'Hello' });
  assert.equal(response.status, 200);
  assert.equal(response.body.result.type, 'TEXT');
  assert.equal(recorder.calls.length, 2);
  assert.ok(recorder.calls[0].url.includes('generativelanguage.googleapis.com'));
  assert.ok(recorder.calls[1].url.includes('api.groq.com'));
  assert.equal(recorder.calls[1].body.model, 'openai/gpt-oss-20b');
  assert.equal(recorder.calls[1].headers.authorization, `Bearer ${FALLBACK_KEY}`);
  await flushLogs();
  const records = capture.records();
  const completed = records.find((record) => record.event === 'AI_MESSAGE_COMPLETED');
  assert.ok(completed);
  assert.equal(completed.provider, 'groq');
  assert.equal(completed.model, 'openai/gpt-oss-20b');
  const logText = capture.text();
  assert.equal(logText.includes(PRIMARY_KEY), false);
  assert.equal(logText.includes(FALLBACK_KEY), false);
  assert.equal(logText.includes('provider raw secret body'), false);
  assert.equal(logText.includes(INFO_OUTPUT.reply), false);
});

test('all providers failing returns safe 503 AI_UNAVAILABLE keeping the API operational', async () => {
  const wallet = createWallet();
  const recorder = createFetchRecorder([errorResponse(500), errorResponse(503)]);
  const { app, capture } = createAiTestApp({ env: BOTH_ENV, fetchImpl: recorder.fetchImpl });
  const token = await authenticate(app, wallet);
  const response = await sendMessage(app, token, { message: 'Hello' });
  assert.equal(response.status, 503);
  assert.equal(response.body.error.code, 'AI_UNAVAILABLE');
  assert.match(response.body.error.message, /temporarily unavailable/u);
  assert.equal(recorder.calls.length, 2);
  await flushLogs();
  assert.equal(capture.text().includes(PRIMARY_KEY), false);
  assert.equal(capture.text().includes(FALLBACK_KEY), false);
  const health = await request(app).get('/api/v1/health').expect(200);
  assert.equal(health.body.status, 'ok');
});

test('AI messages are rate limited per user with 429 AI_RATE_LIMITED and Retry-After', async () => {
  const wallet = createWallet();
  const recorder = createFetchRecorder(geminiResponse(INFO_OUTPUT));
  const { app } = createAiTestApp({ fetchImpl: recorder.fetchImpl });
  const token = await authenticate(app, wallet);
  for (let i = 0; i < 20; i += 1) {
    const response = await sendMessage(app, token, { message: 'Hello' });
    assert.equal(response.status, 200, `request ${i + 1} should pass`);
  }
  const limited = await sendMessage(app, token, { message: 'Hello' });
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error.code, 'AI_RATE_LIMITED');
  assert.ok(Number(limited.headers['retry-after']) >= 1);
  assert.equal(limited.headers['x-ratelimit-limit'], '20');
  assert.equal(recorder.calls.length, 20);
});

test('daily AI message cap is enforced per UTC day with clear message', async () => {
  const wallet = createWallet();
  const recorder = createFetchRecorder(geminiResponse(INFO_OUTPUT));
  const { app } = createAiTestApp({
    env: { ...PRIMARY_ENV, AI_DAILY_MESSAGE_CAP: '2' },
    fetchImpl: recorder.fetchImpl,
  });
  const token = await authenticate(app, wallet);
  assert.equal((await sendMessage(app, token, { message: 'Hello' })).status, 200);
  assert.equal((await sendMessage(app, token, { message: 'Hello' })).status, 200);
  const capped = await sendMessage(app, token, { message: 'Hello' });
  assert.equal(capped.status, 429);
  assert.equal(capped.body.error.code, 'AI_RATE_LIMITED');
  assert.match(capped.body.error.message, /00:00 UTC/u);
  assert.equal(capped.headers['retry-after'], '43200');
  assert.equal(recorder.calls.length, 2);
});

test('AI rate limiting fails closed when Redis store is unavailable', async () => {
  const wallet = createWallet();
  const recorder = createFetchRecorder(geminiResponse(INFO_OUTPUT));
  const { app } = createAiTestApp({
    aiRateLimitStore: null,
    fetchImpl: recorder.fetchImpl,
  });
  const token = await authenticate(app, wallet);
  const response = await sendMessage(app, token, { message: 'Hello' });
  assert.equal(response.status, 503);
  assert.equal(response.body.error.code, 'RATE_LIMIT_UNAVAILABLE');
  assert.equal(recorder.calls.length, 0);
});

test('AI requests return AI_UNAVAILABLE when providers are not configured while API stays up', async () => {
  const wallet = createWallet();
  const recorder = createFetchRecorder(geminiResponse(INFO_OUTPUT));
  const { app, capture } = createAiTestApp({ env: {}, fetchImpl: recorder.fetchImpl });
  const token = await authenticate(app, wallet);
  const response = await sendMessage(app, token, { message: 'Hello' });
  assert.equal(response.status, 503);
  assert.equal(response.body.error.code, 'AI_UNAVAILABLE');
  assert.equal(recorder.calls.length, 0);
  const health = await request(app).get('/api/v1/health').expect(200);
  assert.equal(health.body.status, 'ok');
  await flushLogs();
  assert.equal(capture.text().includes('Hello'), false);
});

test('clarification requires a question and refusal reason codes are server-assigned', async () => {
  const wallet = createWallet();
  const noQuestion = {
    reply: 'I need more details.',
    intent: 'CLARIFICATION',
    draft: null,
    clarificationQuestion: null,
    safetyNotice: null,
  };
  const recorder = createFetchRecorder([geminiResponse(noQuestion), geminiResponse(noQuestion)]);
  const { app } = createAiTestApp({ fetchImpl: recorder.fetchImpl });
  const token = await authenticate(app, wallet);
  const invalid = await sendMessage(app, token, { message: 'Send money' });
  assert.equal(invalid.status, 503);
  assert.equal(invalid.body.error.code, 'AI_UNAVAILABLE');

  const refusal = {
    reply: 'I cannot swap assets. Only XLM and USDC payments are supported.',
    intent: 'REFUSAL',
    draft: null,
    clarificationQuestion: null,
    safetyNotice: 'OrbitPay AI only supports XLM and USDC payments.',
  };
  const refusalRecorder = createFetchRecorder(geminiResponse(refusal));
  const second = createAiTestApp({ fetchImpl: refusalRecorder.fetchImpl });
  const secondToken = await authenticate(second.app, wallet);
  const refused = await sendMessage(second.app, secondToken, {
    message: 'Swap my XLM for Bitcoin',
  });
  assert.equal(refused.status, 200);
  assert.equal(refused.body.result.type, 'REFUSAL');
  assert.equal(refused.body.result.status, 'REFUSED');
  assert.equal(refused.body.result.reasonCode, 'OUT_OF_SCOPE');
  assert.equal(AiApiResponseSchema.safeParse(refused.body).success, true);
});
