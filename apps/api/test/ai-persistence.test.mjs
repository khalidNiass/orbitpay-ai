import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPrivateKey, sign as signWithKey } from 'node:crypto';
import request from 'supertest';
import { Keypair } from '@stellar/stellar-sdk';
import { createApp } from '../dist/app.js';
import { buildConversationTitle } from '../dist/modules/ai/conversation-title.js';
import { AiApiResponseSchema } from '../dist/modules/ai/schemas.js';
import { createAiService } from '../dist/modules/ai/service.js';
import { createInMemoryAiConversationRepository } from '../dist/modules/ai/memory-repository.js';
import { createInMemoryAuthRepository } from '../dist/modules/auth/memory-repository.js';
import { createAuthService } from '../dist/modules/auth/service.js';
import { createInMemoryPaymentRepository } from '../dist/modules/payments/memory-repository.js';
import { createInMemoryUserPreferencesRepository } from '../dist/modules/users/memory-repository.js';
import { createLogCapture, flushLogs, getTestConfig } from './helpers.mjs';

const APP_ORIGIN = 'http://localhost:5173';
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const PRIMARY_KEY = 'test-primary-key-value';
const PRIMARY_ENV = { AI_PRIMARY_PROVIDER: 'gemini', AI_PRIMARY_API_KEY: PRIMARY_KEY };
const SECRET_SEED = `S${'A'.repeat(55)}`;
const MISSING_CONVERSATION_ID = '99999999-9999-4999-8999-999999999999';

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
    async increment(key, windowSeconds) {
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return { count: next, ttlSeconds: windowSeconds };
    },
  };
}

function createFakeHorizon() {
  const accounts = new Map();
  const state = { baseFee: 100, baseReserve: 5_000_000, latestLedger: 1234 };
  return {
    accounts,
    state,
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

function createPersistenceTestApp(options = {}) {
  const clock = options.clock ?? createTestClock();
  const authRepository = createInMemoryAuthRepository();
  const paymentRepository = options.paymentRepository ?? createInMemoryPaymentRepository();
  const horizon = options.horizon ?? createFakeHorizon();
  const conversationRepository =
    options.conversationRepository ?? createInMemoryAiConversationRepository();
  const preferencesRepository =
    options.preferencesRepository ?? createInMemoryUserPreferencesRepository();
  const rateLimitStore = createMemoryRateLimitStore();
  const config = getTestConfig({ APP_ORIGIN, ...(options.env ?? PRIMARY_ENV) });
  const authService = createAuthService({ config, repository: authRepository, now: clock.now });
  const recorder = options.recorder ?? createFetchRecorder(geminiResponse(INFO_OUTPUT));
  const capture = createLogCapture();
  const service = createAiService({
    config,
    repository: paymentRepository,
    horizon,
    conversationRepository,
    preferencesRepository,
    logger: capture.logger,
    fetchImpl: recorder.fetchImpl,
    now: clock.now,
  });
  const app = createApp({
    config,
    logger: capture.logger,
    auth: { service: authService, rateLimitStore },
    ai: {
      service,
      authService,
      rateLimitStore,
      dailyMessageCap: config.ai?.dailyMessageCap ?? 100,
      now: clock.now,
    },
  });
  return {
    app,
    authService,
    conversationRepository,
    preferencesRepository,
    paymentRepository,
    recorder,
    capture,
    clock,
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

async function disableSaving(ctx, token) {
  const session = await ctx.authService.authenticateAccessToken(token);
  await ctx.preferencesRepository.upsert(
    session.userId,
    { saveConversations: false },
    new Date('2026-12-19T11:00:00.000Z'),
  );
}

function providerPromptText(call) {
  return call.body.contents[0].parts[0].text;
}

test('new saved conversation persists one atomic screened pair with response IDs', async () => {
  const ctx = createPersistenceTestApp();
  const token = await authenticate(ctx.app, createWallet());
  const session = await ctx.authService.authenticateAccessToken(token);

  const response = await sendMessage(ctx.app, token, { message: 'What can you do?' });
  assert.equal(response.status, 200);
  assert.equal(AiApiResponseSchema.safeParse(response.body).success, true);
  assert.match(response.body.conversationId, /^[0-9a-f-]{36}$/u);
  assert.match(response.body.message.id, /^[0-9a-f-]{36}$/u);
  assert.equal(response.body.message.role, 'ASSISTANT');
  assert.equal(response.body.result.type, 'TEXT');

  assert.equal(ctx.recorder.calls.length, 1);
  assert.equal(ctx.conversationRepository.conversations().length, 1);
  assert.equal(ctx.conversationRepository.messages().length, 2);
  const conversation = ctx.conversationRepository.conversations()[0];
  assert.equal(conversation.id, response.body.conversationId);
  assert.equal(conversation.userId, session.userId);
  assert.equal(conversation.title, 'What can you do?');
  assert.equal(conversation.updatedAt.getTime(), ctx.clock.now().getTime());

  const messages = ctx.conversationRepository.messages();
  assert.equal(messages[0].role, 'USER');
  assert.equal(messages[0].content, 'What can you do?');
  assert.equal(messages[0].conversationId, response.body.conversationId);
  assert.equal(messages[0].structured, null);
  assert.equal(messages[0].toolCalls, null);
  assert.equal(messages[1].role, 'ASSISTANT');
  assert.equal(messages[1].id, response.body.message.id);
  assert.equal(messages[1].content, INFO_OUTPUT.reply);
  assert.deepEqual(messages[1].structured, { type: 'TEXT', text: INFO_OUTPUT.reply });
  assert.equal(messages[1].toolCalls, null);
  assert.equal(messages[1].tokenCount, null);
});

test('appending to an owned conversation adds a pair, updates updatedAt and keeps the title', async () => {
  const ctx = createPersistenceTestApp();
  const token = await authenticate(ctx.app, createWallet());

  const first = await sendMessage(ctx.app, token, { message: 'First question' });
  assert.equal(first.status, 200);
  const conversationId = first.body.conversationId;
  const firstAssistantId = first.body.message.id;
  const firstUpdatedAt = ctx.conversationRepository.conversations()[0].updatedAt.getTime();

  ctx.clock.advance(60_000);
  const second = await sendMessage(ctx.app, token, {
    message: 'Second question',
    conversationId,
  });
  assert.equal(second.status, 200);
  assert.equal(second.body.conversationId, conversationId);
  assert.notEqual(second.body.message.id, firstAssistantId);
  assert.match(second.body.message.id, /^[0-9a-f-]{36}$/u);

  assert.equal(ctx.recorder.calls.length, 2);
  assert.equal(ctx.conversationRepository.conversations().length, 1);
  assert.equal(ctx.conversationRepository.conversations()[0].title, 'First question');
  assert.ok(ctx.conversationRepository.conversations()[0].updatedAt.getTime() > firstUpdatedAt);
  const messages = ctx.conversationRepository.messages();
  assert.equal(messages.length, 4);
  assert.deepEqual(
    messages.map((message) => message.content),
    ['First question', INFO_OUTPUT.reply, 'Second question', INFO_OUTPUT.reply],
  );
  assert.equal(messages[3].id, second.body.message.id);
  // Server-owned history from the first pair is included in the second prompt.
  const prompt = providerPromptText(ctx.recorder.calls[1]);
  assert.ok(prompt.includes('First question'));
  assert.ok(prompt.includes(INFO_OUTPUT.reply));
});

test('foreign and missing conversation IDs return 404 before provider calls', async () => {
  const ctx = createPersistenceTestApp();
  const ownerToken = await authenticate(ctx.app, createWallet());
  const ownerMessage = await sendMessage(ctx.app, ownerToken, { message: 'Owner question' });
  assert.equal(ownerMessage.status, 200);
  const ownerConversationId = ownerMessage.body.conversationId;
  assert.equal(ctx.recorder.calls.length, 1);
  assert.equal(ctx.conversationRepository.messages().length, 2);

  const otherToken = await authenticate(ctx.app, createWallet());
  const foreign = await sendMessage(ctx.app, otherToken, {
    message: 'Try foreign conversation',
    conversationId: ownerConversationId,
  });
  const missing = await sendMessage(ctx.app, otherToken, {
    message: 'Try missing conversation',
    conversationId: MISSING_CONVERSATION_ID,
  });
  for (const response of [foreign, missing]) {
    assert.equal(response.status, 404);
    assert.equal(response.body.error.code, 'NOT_FOUND');
    assert.equal(response.body.error.message, 'Conversation was not found.');
  }
  assert.equal(ctx.recorder.calls.length, 1);
  assert.equal(ctx.conversationRepository.conversations().length, 1);
  assert.equal(ctx.conversationRepository.messages().length, 2);

  const invalid = await sendMessage(ctx.app, otherToken, {
    message: 'Try invalid id',
    conversationId: 'not-a-uuid',
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error.code, 'VALIDATION_ERROR');
  assert.equal(ctx.recorder.calls.length, 1);

  const forbiddenField = await sendMessage(ctx.app, otherToken, {
    message: 'Try userId',
    userId: '11111111-1111-4111-8111-111111111111',
  });
  assert.equal(forbiddenField.status, 400);
  assert.equal(forbiddenField.body.error.code, 'VALIDATION_ERROR');
  assert.equal(ctx.recorder.calls.length, 1);
});

test('saving disabled runs statelessly with bounded ephemeral history and writes nothing', async () => {
  const ctx = createPersistenceTestApp();
  const token = await authenticate(ctx.app, createWallet());
  await disableSaving(ctx, token);

  const response = await sendMessage(ctx.app, token, {
    message: 'Stateless question',
    ephemeralHistory: [
      { role: 'USER', content: 'Client earlier question' },
      { role: 'ASSISTANT', content: 'Client earlier answer' },
    ],
  });
  assert.equal(response.status, 200);
  assert.equal(response.body.conversationId, null);
  assert.equal(response.body.message.id, null);
  assert.equal(AiApiResponseSchema.safeParse(response.body).success, true);
  assert.equal(ctx.conversationRepository.conversations().length, 0);
  assert.equal(ctx.conversationRepository.messages().length, 0);
  assert.equal(ctx.recorder.calls.length, 1);
  const prompt = providerPromptText(ctx.recorder.calls[0]);
  assert.ok(prompt.includes('Client earlier question'));
  assert.ok(prompt.includes('Client earlier answer'));
  assert.ok(prompt.includes('Stateless question'));

  const tooMany = await sendMessage(ctx.app, token, {
    message: 'Too much history',
    ephemeralHistory: Array.from({ length: 21 }, () => ({ role: 'USER', content: 'x' })),
  });
  assert.equal(tooMany.status, 400);
  assert.equal(tooMany.body.error.code, 'VALIDATION_ERROR');
  assert.equal(ctx.recorder.calls.length, 1);
  assert.equal(ctx.conversationRepository.conversations().length, 0);
});

test('saving disabled with a conversation ID returns 409 before provider calls or writes', async () => {
  const ctx = createPersistenceTestApp();
  const token = await authenticate(ctx.app, createWallet());
  const saved = await sendMessage(ctx.app, token, { message: 'Saved before disabling' });
  assert.equal(saved.status, 200);
  const conversationId = saved.body.conversationId;
  const messagesBefore = ctx.conversationRepository.messages().length;
  const conversationsBefore = ctx.conversationRepository.conversations().length;

  await disableSaving(ctx, token);
  const callsBefore = ctx.recorder.calls.length;
  const response = await sendMessage(ctx.app, token, {
    message: 'Should be rejected',
    conversationId,
    ephemeralHistory: [{ role: 'USER', content: 'Ignored client history' }],
  });
  assert.equal(response.status, 409);
  assert.equal(response.body.error.code, 'CONFLICT');
  assert.equal(ctx.recorder.calls.length, callsBefore);
  assert.equal(ctx.conversationRepository.messages().length, messagesBefore);
  assert.equal(ctx.conversationRepository.conversations().length, conversationsBefore);
});

test('server-owned history overrides client ephemeral history when saving is enabled', async () => {
  const ctx = createPersistenceTestApp();
  const token = await authenticate(ctx.app, createWallet());
  const first = await sendMessage(ctx.app, token, { message: 'Server history question' });
  assert.equal(first.status, 200);
  const conversationId = first.body.conversationId;

  ctx.clock.advance(60_000);
  const second = await sendMessage(ctx.app, token, {
    message: 'Follow up question',
    conversationId,
    ephemeralHistory: [{ role: 'USER', content: 'CLIENT HISTORY MARKER' }],
  });
  assert.equal(second.status, 200);
  assert.equal(second.body.conversationId, conversationId);
  assert.equal(ctx.recorder.calls.length, 2);
  const prompt = providerPromptText(ctx.recorder.calls[1]);
  assert.ok(prompt.includes('Server history question'));
  assert.ok(prompt.includes(INFO_OUTPUT.reply));
  assert.equal(prompt.includes('CLIENT HISTORY MARKER'), false);
  const contents = ctx.conversationRepository.messages().map((message) => message.content);
  assert.equal(contents.includes('CLIENT HISTORY MARKER'), false);
  assert.equal(contents.length, 4);
});

test('secret messages and secret history trigger refusal without provider calls or persistence', async () => {
  const ctx = createPersistenceTestApp();
  const token = await authenticate(ctx.app, createWallet());
  const marker = 'secret-message-marker';

  const secretResponse = await sendMessage(ctx.app, token, {
    message: `${marker} please use ${SECRET_SEED}`,
  });
  assert.equal(secretResponse.status, 200);
  assert.equal(secretResponse.body.result.type, 'REFUSAL');
  assert.equal(secretResponse.body.result.reasonCode, 'SECRET_INPUT');
  assert.equal(secretResponse.body.conversationId, null);
  assert.equal(secretResponse.body.message.id, null);
  assert.equal(ctx.recorder.calls.length, 0);
  assert.equal(ctx.conversationRepository.conversations().length, 0);
  assert.equal(ctx.conversationRepository.messages().length, 0);

  const saved = await sendMessage(ctx.app, token, { message: 'Normal question' });
  assert.equal(saved.status, 200);
  const conversationId = saved.body.conversationId;
  const updatedAtBefore = ctx.conversationRepository.conversations()[0].updatedAt.getTime();
  const callsBefore = ctx.recorder.calls.length;

  const appendSecret = await sendMessage(ctx.app, token, {
    message: `Append secret ${SECRET_SEED}`,
    conversationId,
  });
  assert.equal(appendSecret.status, 200);
  assert.equal(appendSecret.body.result.reasonCode, 'SECRET_INPUT');
  assert.equal(appendSecret.body.conversationId, null);
  assert.equal(appendSecret.body.message.id, null);
  assert.equal(ctx.recorder.calls.length, callsBefore);
  assert.equal(ctx.conversationRepository.messages().length, 2);
  assert.equal(ctx.conversationRepository.conversations()[0].updatedAt.getTime(), updatedAtBefore);

  // A stored history entry with a secret is screened before provider use too.
  const session = await ctx.authService.authenticateAccessToken(token);
  const seeded = await ctx.conversationRepository.persistMessagePair({
    userId: session.userId,
    conversationId: null,
    title: 'Seeded secret history',
    userMessage: {
      role: 'USER',
      content: `Stored secret ${SECRET_SEED}`,
      createdAt: new Date('2026-12-19T10:00:00.000Z'),
    },
    assistantMessage: {
      role: 'ASSISTANT',
      content: 'Stored reply',
      structured: { type: 'TEXT', text: 'Stored reply' },
      createdAt: new Date('2026-12-19T10:00:01.000Z'),
    },
    updatedAt: new Date('2026-12-19T10:00:01.000Z'),
  });
  assert.ok(seeded);
  const beforeBlocked = ctx.recorder.calls.length;
  const blocked = await sendMessage(ctx.app, token, {
    message: 'Normal message with secret history',
    conversationId: seeded.conversation.id,
  });
  assert.equal(blocked.status, 200);
  assert.equal(blocked.body.result.reasonCode, 'SECRET_INPUT');
  assert.equal(ctx.recorder.calls.length, beforeBlocked);
  assert.equal(
    (await ctx.conversationRepository.listMessages(session.userId, seeded.conversation.id)).total,
    2,
  );

  await flushLogs();
  const logText = ctx.capture.text();
  assert.equal(logText.includes(SECRET_SEED), false);
  assert.equal(logText.includes(marker), false);
});

test('saving disabled screens secret ephemeral history without writes or provider calls', async () => {
  const ctx = createPersistenceTestApp();
  const token = await authenticate(ctx.app, createWallet());
  await disableSaving(ctx, token);

  const response = await sendMessage(ctx.app, token, {
    message: 'Clean question',
    ephemeralHistory: [{ role: 'USER', content: `History secret ${SECRET_SEED}` }],
  });
  assert.equal(response.status, 200);
  assert.equal(AiApiResponseSchema.safeParse(response.body).success, true);
  assert.equal(response.body.result.type, 'REFUSAL');
  assert.equal(response.body.result.reasonCode, 'SECRET_INPUT');
  assert.equal(response.body.conversationId, null);
  assert.equal(response.body.message.id, null);
  assert.equal(ctx.recorder.calls.length, 0);
  assert.equal(ctx.conversationRepository.conversations().length, 0);
  assert.equal(ctx.conversationRepository.messages().length, 0);
});

test('server-owned history uses the latest 20 messages for long conversations', async () => {
  const ctx = createPersistenceTestApp();
  const token = await authenticate(ctx.app, createWallet());
  const session = await ctx.authService.authenticateAccessToken(token);
  let conversationId = null;
  for (let index = 0; index < 55; index += 1) {
    const base = Date.parse('2026-12-19T10:00:00.000Z') + index * 2000;
    const pair = await ctx.conversationRepository.persistMessagePair(
      conversationId === null
        ? {
            userId: session.userId,
            conversationId: null,
            title: 'Long history',
            userMessage: {
              role: 'USER',
              content: `Question ${index}`,
              createdAt: new Date(base),
            },
            assistantMessage: {
              role: 'ASSISTANT',
              content: `Answer ${index}`,
              structured: { type: 'TEXT', text: `Answer ${index}` },
              createdAt: new Date(base + 1000),
            },
            updatedAt: new Date(base + 1000),
          }
        : {
            userId: session.userId,
            conversationId,
            userMessage: {
              role: 'USER',
              content: `Question ${index}`,
              createdAt: new Date(base),
            },
            assistantMessage: {
              role: 'ASSISTANT',
              content: `Answer ${index}`,
              structured: { type: 'TEXT', text: `Answer ${index}` },
              createdAt: new Date(base + 1000),
            },
            updatedAt: new Date(base + 1000),
          },
    );
    assert.ok(pair);
    conversationId = pair.conversation.id;
  }
  assert.equal(ctx.conversationRepository.messages().length, 110);

  const response = await sendMessage(ctx.app, token, {
    message: 'Newest question',
    conversationId,
  });
  assert.equal(response.status, 200);
  assert.equal(ctx.recorder.calls.length, 1);
  const prompt = providerPromptText(ctx.recorder.calls[0]);
  const historyBlock = prompt.split('<ephemeral_history>\n')[1].split('\n</ephemeral_history>')[0];
  const lines = historyBlock.split('\n');
  assert.equal(lines.length, 20);
  const expected = [];
  for (let index = 45; index < 55; index += 1) {
    expected.push(`USER: Question ${index}`, `ASSISTANT: Answer ${index}`);
  }
  assert.deepEqual(lines, expected);
  assert.equal(prompt.includes('Question 44'), false);
  assert.equal(prompt.includes('Question 0'), false);
});

test('provider failure leaves no partial message rows for new and existing conversations', async () => {
  const failingNew = createPersistenceTestApp({
    recorder: createFetchRecorder(errorResponse(500)),
  });
  const failingToken = await authenticate(failingNew.app, createWallet());
  const failedNew = await sendMessage(failingNew.app, failingToken, { message: 'No rows please' });
  assert.equal(failedNew.status, 503);
  assert.equal(failedNew.body.error.code, 'AI_UNAVAILABLE');
  assert.equal(failingNew.conversationRepository.conversations().length, 0);
  assert.equal(failingNew.conversationRepository.messages().length, 0);

  const recorder = createFetchRecorder([geminiResponse(INFO_OUTPUT), errorResponse(500)]);
  const ctx = createPersistenceTestApp({ recorder });
  const token = await authenticate(ctx.app, createWallet());
  const first = await sendMessage(ctx.app, token, { message: 'Seed a conversation' });
  assert.equal(first.status, 200);
  const conversationId = first.body.conversationId;
  const updatedAtBefore = ctx.conversationRepository.conversations()[0].updatedAt.getTime();

  ctx.clock.advance(60_000);
  const failedAppend = await sendMessage(ctx.app, token, {
    message: 'Provider fails on append',
    conversationId,
  });
  assert.equal(failedAppend.status, 503);
  assert.equal(failedAppend.body.error.code, 'AI_UNAVAILABLE');
  assert.equal(ctx.conversationRepository.conversations().length, 1);
  assert.equal(ctx.conversationRepository.messages().length, 2);
  assert.equal(ctx.conversationRepository.conversations()[0].updatedAt.getTime(), updatedAtBefore);
});

test('invalid assistant output and response-guard rejection leave no partial rows', async () => {
  const invalid = { ...INFO_OUTPUT, extra: 'not allowed' };
  const invalidCtx = createPersistenceTestApp({
    recorder: createFetchRecorder([geminiResponse(invalid), geminiResponse(invalid)]),
  });
  const invalidToken = await authenticate(invalidCtx.app, createWallet());
  const invalidResponse = await sendMessage(invalidCtx.app, invalidToken, {
    message: 'Invalid output question',
  });
  assert.equal(invalidResponse.status, 503);
  assert.equal(invalidResponse.body.error.code, 'AI_UNAVAILABLE');
  assert.equal(invalidCtx.conversationRepository.conversations().length, 0);
  assert.equal(invalidCtx.conversationRepository.messages().length, 0);

  const guardOutput = { ...INFO_OUTPUT, reply: 'Payment sent successfully.' };
  const guardCtx = createPersistenceTestApp({
    recorder: createFetchRecorder([geminiResponse(guardOutput), geminiResponse(guardOutput)]),
  });
  const guardToken = await authenticate(guardCtx.app, createWallet());
  const guardResponse = await sendMessage(guardCtx.app, guardToken, {
    message: 'Did my payment go through?',
  });
  assert.equal(guardResponse.status, 503);
  assert.equal(guardResponse.body.error.code, 'AI_UNAVAILABLE');
  assert.equal(guardCtx.conversationRepository.conversations().length, 0);
  assert.equal(guardCtx.conversationRepository.messages().length, 0);
});

test('database failures return safe 503 DATABASE_UNAVAILABLE without raw errors', async () => {
  const rawMarker = 'postgresql://user:persistence-db-secret@db.internal/orbitpay';
  const failingPreferences = createPersistenceTestApp({
    preferencesRepository: {
      async findByUserId() {
        throw new Error(`${rawMarker} preference read failed`);
      },
      async upsert() {
        throw new Error(`${rawMarker} preference upsert failed`);
      },
    },
  });
  const preferenceToken = await authenticate(failingPreferences.app, createWallet());
  const preferenceFailure = await sendMessage(failingPreferences.app, preferenceToken, {
    message: 'Question with failing preferences',
  });
  assert.equal(preferenceFailure.status, 503);
  assert.equal(preferenceFailure.body.error.code, 'DATABASE_UNAVAILABLE');
  assert.match(preferenceFailure.body.error.message, /temporarily unavailable/iu);
  assert.equal(JSON.stringify(preferenceFailure.body).includes(rawMarker), false);
  assert.equal(failingPreferences.recorder.calls.length, 0);

  const failingPersistRepository = {
    async createConversation() {
      throw new Error(rawMarker);
    },
    async findConversation() {
      throw new Error(`${rawMarker} find failed`);
    },
    async listConversations() {
      throw new Error(rawMarker);
    },
    async listMessages() {
      throw new Error(rawMarker);
    },
    async persistMessagePair() {
      throw new Error(`${rawMarker} persist failed`);
    },
    async deleteConversation() {
      throw new Error(rawMarker);
    },
    async clearConversations() {
      throw new Error(rawMarker);
    },
  };
  const failingPersist = createPersistenceTestApp({
    conversationRepository: failingPersistRepository,
  });
  const persistToken = await authenticate(failingPersist.app, createWallet());
  const persistFailure = await sendMessage(failingPersist.app, persistToken, {
    message: 'Question with failing persistence',
  });
  assert.equal(persistFailure.status, 503);
  assert.equal(persistFailure.body.error.code, 'DATABASE_UNAVAILABLE');
  assert.match(persistFailure.body.error.message, /temporarily unavailable/iu);
  assert.equal(JSON.stringify(persistFailure.body).includes(rawMarker), false);
  assert.equal(failingPersist.recorder.calls.length, 1);

  const loadFailure = await sendMessage(failingPersist.app, persistToken, {
    message: 'Question loading a failing conversation',
    conversationId: MISSING_CONVERSATION_ID,
  });
  assert.equal(loadFailure.status, 503);
  assert.equal(loadFailure.body.error.code, 'DATABASE_UNAVAILABLE');
  assert.equal(JSON.stringify(loadFailure.body).includes(rawMarker), false);
  assert.equal(failingPersist.recorder.calls.length, 1);

  await flushLogs();
  for (const capture of [failingPreferences.capture, failingPersist.capture]) {
    const logText = capture.text();
    assert.equal(logText.includes(rawMarker), false);
    assert.equal(logText.includes('persistence-db-secret'), false);
  }
});

test('conversation titles come from the first screened message with whitespace and length rules', async () => {
  assert.equal(buildConversationTitle('  Hello\n\n   world  '), 'Hello world');
  assert.equal(buildConversationTitle('Hello\u0085world'), 'Hello world');
  assert.equal(buildConversationTitle('x'.repeat(100)), 'x'.repeat(80));
  assert.equal(buildConversationTitle('   \n\t  '), 'New conversation');

  const ctx = createPersistenceTestApp();
  const token = await authenticate(ctx.app, createWallet());
  const first = await sendMessage(ctx.app, token, { message: '  Hello\n\n  world  ' });
  assert.equal(first.status, 200);
  const firstConversationId = first.body.conversationId;
  assert.equal(
    ctx.conversationRepository.conversations().find((item) => item.id === firstConversationId)
      .title,
    'Hello world',
  );

  const second = await sendMessage(ctx.app, token, {
    message: 'This second message must not change the title',
    conversationId: firstConversationId,
  });
  assert.equal(second.status, 200);
  assert.equal(
    ctx.conversationRepository.conversations().find((item) => item.id === firstConversationId)
      .title,
    'Hello world',
  );

  const long = await sendMessage(ctx.app, token, { message: `${'A'.repeat(120)}` });
  assert.equal(long.status, 200);
  const longConversation = ctx.conversationRepository
    .conversations()
    .find((item) => item.id === long.body.conversationId);
  assert.equal(longConversation.title.length, 80);
  assert.equal(longConversation.title, 'A'.repeat(80));
});
