import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, createPrivateKey, sign as signWithKey } from 'node:crypto';
import request from 'supertest';
import { Keypair } from '@stellar/stellar-sdk';
import { createApp } from '../dist/app.js';
import { createPrismaAiConversationRepository } from '../dist/modules/ai/conversation-repository.js';
import { createAiConversationService } from '../dist/modules/ai/conversation-service.js';
import { createInMemoryAiConversationRepository } from '../dist/modules/ai/memory-repository.js';
import { createInMemoryAuthRepository } from '../dist/modules/auth/memory-repository.js';
import { createAuthService } from '../dist/modules/auth/service.js';
import { createInMemoryUserPreferencesRepository } from '../dist/modules/users/memory-repository.js';
import { createUserPreferencesService } from '../dist/modules/users/preferences-service.js';
import { createLogCapture, flushLogs, getTestConfig } from './helpers.mjs';

const APP_ORIGIN = 'http://localhost:5173';
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const MISSING_CONVERSATION_ID = '99999999-9999-4999-8999-999999999999';

const DUMMY_AI_SERVICE = {
  async handleMessage() {
    throw new Error('AI message endpoint must not be called by conversation tests');
  },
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

function createConversationTestApp(options = {}) {
  const authRepository = createInMemoryAuthRepository();
  const conversationRepository =
    options.conversationRepository ?? createInMemoryAiConversationRepository();
  const preferencesRepository =
    options.preferencesRepository ?? createInMemoryUserPreferencesRepository();
  const rateLimitStore = createMemoryRateLimitStore();
  const config = getTestConfig({ APP_ORIGIN });
  const authService = createAuthService({ config, repository: authRepository });
  const conversationService = createAiConversationService({
    repository: conversationRepository,
  });
  const preferencesService = createUserPreferencesService({
    repository: preferencesRepository,
    now: () => new Date('2026-12-19T12:00:00.000Z'),
  });
  const capture = createLogCapture();
  const app = createApp({
    config,
    logger: capture.logger,
    auth: { service: authService, rateLimitStore },
    users: { service: preferencesService, authService, rateLimitStore },
    ai: {
      service: DUMMY_AI_SERVICE,
      authService,
      rateLimitStore,
      dailyMessageCap: 100,
      conversationService,
    },
  });
  return { app, authService, conversationRepository, preferencesRepository, capture };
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

function textResult(text) {
  return { type: 'TEXT', text };
}

async function createConversation(repository, userId, title, timestamp) {
  return repository.createConversation({
    userId,
    title,
    now: new Date(timestamp),
  });
}

async function seedPair(repository, userId, options = {}) {
  const {
    conversationId = null,
    title = 'Seeded conversation',
    content = 'Hello',
    reply = 'Hello back',
    userTime = '2026-12-19T10:00:00.000Z',
    assistantTime = '2026-12-19T10:00:01.000Z',
  } = options;
  const userDate = new Date(userTime);
  const assistantDate = new Date(assistantTime);
  const input =
    conversationId === null
      ? {
          userId,
          conversationId: null,
          title,
          userMessage: { role: 'USER', content, createdAt: userDate },
          assistantMessage: {
            role: 'ASSISTANT',
            content: reply,
            structured: textResult(reply),
            createdAt: assistantDate,
          },
          updatedAt: assistantDate,
        }
      : {
          userId,
          conversationId,
          userMessage: { role: 'USER', content, createdAt: userDate },
          assistantMessage: {
            role: 'ASSISTANT',
            content: reply,
            structured: textResult(reply),
            createdAt: assistantDate,
          },
          updatedAt: assistantDate,
        };
  return repository.persistMessagePair(input);
}

test('conversation endpoints require authentication', async () => {
  const { app } = createConversationTestApp();
  const id = MISSING_CONVERSATION_ID;

  const responses = [
    await request(app).get('/api/v1/ai/conversations'),
    await request(app).get(`/api/v1/ai/conversations/${id}`),
    await request(app).delete(`/api/v1/ai/conversations/${id}`),
    await request(app).delete('/api/v1/ai/conversations'),
  ];
  for (const response of responses) {
    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'UNAUTHENTICATED');
  }

  const badToken = await request(app)
    .get('/api/v1/ai/conversations')
    .set(bearer('not-a-valid-token'));
  assert.equal(badToken.status, 401);
});

test('conversation list is owner-only, metadata-only and paginated newest first', async () => {
  const { app, authService, conversationRepository } = createConversationTestApp();
  const token = await authenticate(app, createWallet());
  const session = await authService.authenticateAccessToken(token);
  const otherToken = await authenticate(app, createWallet());
  const otherSession = await authService.authenticateAccessToken(otherToken);

  for (let index = 0; index < 22; index += 1) {
    const minute = String(index).padStart(2, '0');
    await createConversation(
      conversationRepository,
      session.userId,
      `Conversation ${index}`,
      `2026-12-19T10:${minute}:00.000Z`,
    );
  }
  await createConversation(
    conversationRepository,
    otherSession.userId,
    'Other user conversation',
    '2026-12-19T11:00:00.000Z',
  );

  const defaults = await request(app)
    .get('/api/v1/ai/conversations')
    .set(bearer(token))
    .expect(200);
  assert.equal(defaults.body.items.length, 20);
  assert.equal(defaults.body.total, 22);
  assert.equal(defaults.body.page, 1);
  assert.equal(defaults.body.limit, 20);
  assert.equal(defaults.body.totalPages, 2);
  assert.equal(defaults.body.hasMore, true);
  assert.equal(defaults.body.items[0].title, 'Conversation 21');
  assert.equal(defaults.body.items[19].title, 'Conversation 2');
  for (const item of defaults.body.items) {
    assert.deepEqual(Object.keys(item).sort(), ['createdAt', 'id', 'title', 'updatedAt']);
    assert.equal('messages' in item, false);
    assert.equal('userId' in item, false);
  }
  assert.equal(
    defaults.body.items.some((item) => item.title === 'Other user conversation'),
    false,
  );

  const secondPage = await request(app)
    .get('/api/v1/ai/conversations?page=2')
    .set(bearer(token))
    .expect(200);
  assert.equal(secondPage.body.items.length, 2);
  assert.equal(secondPage.body.items[0].title, 'Conversation 1');
  assert.equal(secondPage.body.items[1].title, 'Conversation 0');
  assert.equal(secondPage.body.hasMore, false);

  const custom = await request(app)
    .get('/api/v1/ai/conversations?page=1&limit=50')
    .set(bearer(token))
    .expect(200);
  assert.equal(custom.body.items.length, 22);
  assert.equal(custom.body.totalPages, 1);

  const otherList = await request(app)
    .get('/api/v1/ai/conversations')
    .set(bearer(otherToken))
    .expect(200);
  assert.equal(otherList.body.total, 1);
  assert.equal(otherList.body.items[0].title, 'Other user conversation');

  for (const query of ['page=0', 'limit=0', 'limit=51', 'page=1.5', 'userId=other']) {
    const response = await request(app).get(`/api/v1/ai/conversations?${query}`).set(bearer(token));
    assert.equal(response.status, 400, query);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  }
});

test('conversation detail returns ordered paginated messages and omits internal fields', async () => {
  const { app, authService, conversationRepository } = createConversationTestApp();
  const token = await authenticate(app, createWallet());
  const session = await authService.authenticateAccessToken(token);

  let timestamp = Date.parse('2026-12-19T10:00:00.000Z');
  const first = await seedPair(conversationRepository, session.userId, {
    title: 'Long conversation',
    content: 'Question 0',
    reply: 'Answer 0',
    userTime: new Date(timestamp).toISOString(),
    assistantTime: new Date(timestamp + 1000).toISOString(),
  });
  assert.ok(first);
  const conversationId = first.conversation.id;
  for (let index = 1; index < 28; index += 1) {
    timestamp += 2000;
    const saved = await seedPair(conversationRepository, session.userId, {
      conversationId,
      content: `Question ${index}`,
      reply: `Answer ${index}`,
      userTime: new Date(timestamp).toISOString(),
      assistantTime: new Date(timestamp + 1000).toISOString(),
    });
    assert.ok(saved);
  }

  const defaults = await request(app)
    .get(`/api/v1/ai/conversations/${conversationId}`)
    .set(bearer(token))
    .expect(200);
  assert.deepEqual(Object.keys(defaults.body.conversation).sort(), [
    'createdAt',
    'id',
    'title',
    'updatedAt',
  ]);
  assert.equal(defaults.body.conversation.id, conversationId);
  assert.equal(defaults.body.conversation.title, 'Long conversation');
  assert.equal(defaults.body.messages.length, 50);
  assert.equal(defaults.body.total, 56);
  assert.equal(defaults.body.page, 1);
  assert.equal(defaults.body.limit, 50);
  assert.equal(defaults.body.totalPages, 2);
  assert.equal(defaults.body.hasMore, true);

  for (const message of defaults.body.messages) {
    assert.deepEqual(Object.keys(message).sort(), [
      'content',
      'createdAt',
      'id',
      'role',
      'structured',
    ]);
    assert.equal('toolCalls' in message, false);
    assert.equal('tokenCount' in message, false);
    assert.equal('conversationId' in message, false);
    assert.ok(message.role === 'USER' || message.role === 'ASSISTANT');
  }
  assert.equal(defaults.body.messages[0].role, 'USER');
  assert.equal(defaults.body.messages[0].structured, null);
  assert.equal(defaults.body.messages[1].role, 'ASSISTANT');
  assert.deepEqual(defaults.body.messages[1].structured, textResult('Answer 0'));

  const pageTwo = await request(app)
    .get(`/api/v1/ai/conversations/${conversationId}?page=2`)
    .set(bearer(token))
    .expect(200);
  assert.equal(pageTwo.body.messages.length, 6);
  assert.equal(pageTwo.body.hasMore, false);
  assert.deepEqual(
    [...defaults.body.messages, ...pageTwo.body.messages].map((message) => message.content),
    Array.from({ length: 28 }, (_, index) => [`Question ${index}`, `Answer ${index}`]).flat(),
  );

  const max = await request(app)
    .get(`/api/v1/ai/conversations/${conversationId}?limit=100`)
    .set(bearer(token))
    .expect(200);
  assert.equal(max.body.messages.length, 56);
  assert.equal(max.body.totalPages, 1);

  for (let index = 1; index < max.body.messages.length; index += 1) {
    const previous = max.body.messages[index - 1];
    const current = max.body.messages[index];
    const previousTime = Date.parse(previous.createdAt);
    const currentTime = Date.parse(current.createdAt);
    assert.ok(
      currentTime > previousTime || (currentTime === previousTime && current.id >= previous.id),
      'messages must be ordered by createdAt ASC, id ASC',
    );
  }

  for (const query of ['page=0', 'limit=0', 'limit=101', 'userId=other']) {
    const response = await request(app)
      .get(`/api/v1/ai/conversations/${conversationId}?${query}`)
      .set(bearer(token));
    assert.equal(response.status, 400, query);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  }
});

test('foreign and missing conversations return identical 404 responses and invalid UUIDs return 400', async () => {
  const { app, authService, conversationRepository } = createConversationTestApp();
  const token = await authenticate(app, createWallet());
  const session = await authService.authenticateAccessToken(token);
  const otherToken = await authenticate(app, createWallet());

  const saved = await seedPair(conversationRepository, session.userId, {
    title: 'Owner conversation',
  });
  assert.ok(saved);
  const conversationId = saved.conversation.id;

  const foreignGet = await request(app)
    .get(`/api/v1/ai/conversations/${conversationId}`)
    .set(bearer(otherToken));
  const missingGet = await request(app)
    .get(`/api/v1/ai/conversations/${MISSING_CONVERSATION_ID}`)
    .set(bearer(otherToken));
  for (const response of [foreignGet, missingGet]) {
    assert.equal(response.status, 404);
    assert.equal(response.body.error.code, 'NOT_FOUND');
    assert.equal(response.body.error.message, 'Conversation was not found.');
  }
  assert.deepEqual(foreignGet.body.error.code, missingGet.body.error.code);
  assert.deepEqual(foreignGet.body.error.message, missingGet.body.error.message);

  const foreignDelete = await request(app)
    .delete(`/api/v1/ai/conversations/${conversationId}`)
    .set(bearer(otherToken));
  const missingDelete = await request(app)
    .delete(`/api/v1/ai/conversations/${MISSING_CONVERSATION_ID}`)
    .set(bearer(otherToken));
  for (const response of [foreignDelete, missingDelete]) {
    assert.equal(response.status, 404);
    assert.equal(response.body.error.code, 'NOT_FOUND');
    assert.equal(response.body.error.message, 'Conversation was not found.');
  }
  assert.ok(await conversationRepository.findConversation(session.userId, conversationId));

  for (const method of ['get', 'delete']) {
    const response = await request(app)
      [method]('/api/v1/ai/conversations/not-a-uuid')
      .set(bearer(token));
    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  }

  const queryRejected = await request(app)
    .delete(`/api/v1/ai/conversations/${conversationId}?userId=foreign`)
    .set(bearer(token));
  assert.equal(queryRejected.status, 400);
  assert.equal(queryRejected.body.error.code, 'VALIDATION_ERROR');
});

test('TOOL messages are excluded and corrupted stored structured data is returned as null', async () => {
  const base = createInMemoryAiConversationRepository();
  const conversationId = '11111111-1111-4111-8111-111111111111';
  const userId = '22222222-2222-4222-8222-222222222222';
  const baseRepo = {
    ...base,
    async findConversation(owner, id) {
      if (owner !== userId || id !== conversationId) return null;
      return {
        id: conversationId,
        userId,
        title: 'Corrupted conversation',
        createdAt: new Date('2026-12-19T10:00:00.000Z'),
        updatedAt: new Date('2026-12-19T10:00:01.000Z'),
      };
    },
    async listMessages() {
      return {
        items: [
          {
            id: '33333333-3333-4333-8333-333333333331',
            conversationId,
            role: 'USER',
            content: 'User question',
            structured: null,
            toolCalls: null,
            createdAt: new Date('2026-12-19T10:00:00.000Z'),
            tokenCount: null,
          },
          {
            id: '33333333-3333-4333-8333-333333333332',
            conversationId,
            role: 'ASSISTANT',
            content: 'Assistant reply',
            structured: {
              type: 'TEXT',
              text: 'valid text',
              extra: 'raw-corrupt-structured-marker',
            },
            toolCalls: null,
            createdAt: new Date('2026-12-19T10:00:01.000Z'),
            tokenCount: null,
          },
          {
            id: '33333333-3333-4333-8333-333333333333',
            conversationId,
            role: 'TOOL',
            content: 'raw-tool-message-marker',
            structured: null,
            toolCalls: null,
            createdAt: new Date('2026-12-19T10:00:02.000Z'),
            tokenCount: null,
          },
        ],
        total: 2,
        page: 1,
        limit: 50,
        totalPages: 1,
        hasMore: false,
      };
    },
  };
  const service = createAiConversationService({ repository: baseRepo });
  const result = await service.getConversation({ userId }, conversationId, { page: 1, limit: 50 });
  assert.equal(result.messages.length, 2);
  assert.deepEqual(
    result.messages.map((message) => message.role),
    ['USER', 'ASSISTANT'],
  );
  assert.equal(result.messages[1].structured, null);
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes('raw-corrupt-structured-marker'), false);
  assert.equal(serialized.includes('raw-tool-message-marker'), false);
  assert.equal(serialized.includes('toolCalls'), false);
});

test('deleting one conversation cascades messages and clear-all only removes the caller conversations', async () => {
  const { app, authService, conversationRepository } = createConversationTestApp();
  const token = await authenticate(app, createWallet());
  const session = await authService.authenticateAccessToken(token);
  const otherToken = await authenticate(app, createWallet());
  const otherSession = await authService.authenticateAccessToken(otherToken);

  const first = await seedPair(conversationRepository, session.userId, {
    title: 'Delete me',
  });
  const second = await seedPair(conversationRepository, session.userId, {
    title: 'Clear me',
  });
  const foreign = await seedPair(conversationRepository, otherSession.userId, {
    title: 'Other user history',
  });
  assert.ok(first && second && foreign);
  assert.equal(conversationRepository.messages().length, 6);

  const singleDelete = await request(app)
    .delete(`/api/v1/ai/conversations/${first.conversation.id}`)
    .set(bearer(token));
  assert.equal(singleDelete.status, 204);
  assert.equal(singleDelete.text, '');
  assert.equal(
    await conversationRepository.findConversation(session.userId, first.conversation.id),
    null,
  );
  assert.equal(
    (await conversationRepository.listMessages(session.userId, first.conversation.id)).total,
    0,
  );
  assert.equal(conversationRepository.messages().length, 4);

  const clear = await request(app)
    .delete('/api/v1/ai/conversations')
    .set(bearer(token))
    .send({ userId: otherSession.userId })
    .expect(200);
  assert.deepEqual(clear.body, { deleted: 1 });
  assert.equal(conversationRepository.conversations().length, 1);
  assert.equal(conversationRepository.messages().length, 2);
  assert.ok(
    await conversationRepository.findConversation(otherSession.userId, foreign.conversation.id),
  );

  const foreignList = await request(app)
    .get('/api/v1/ai/conversations')
    .set(bearer(otherToken))
    .expect(200);
  assert.equal(foreignList.body.total, 1);
});

test('existing conversations stay readable and deletable when saveConversations is false', async () => {
  const { app, authService, conversationRepository } = createConversationTestApp();
  const token = await authenticate(app, createWallet());
  const session = await authService.authenticateAccessToken(token);
  const saved = await seedPair(conversationRepository, session.userId, {
    title: 'Preference independent history',
  });
  assert.ok(saved);

  await request(app)
    .patch('/api/v1/users/me/preferences')
    .set(bearer(token))
    .send({ saveConversations: false })
    .expect(200);

  const list = await request(app).get('/api/v1/ai/conversations').set(bearer(token)).expect(200);
  assert.equal(list.body.total, 1);
  assert.equal(list.body.items[0].title, 'Preference independent history');

  const detail = await request(app)
    .get(`/api/v1/ai/conversations/${saved.conversation.id}`)
    .set(bearer(token))
    .expect(200);
  assert.equal(detail.body.messages.length, 2);

  const deleted = await request(app)
    .delete(`/api/v1/ai/conversations/${saved.conversation.id}`)
    .set(bearer(token));
  assert.equal(deleted.status, 204);

  await seedPair(conversationRepository, session.userId, { title: 'Clear while saving off' });
  const cleared = await request(app)
    .delete('/api/v1/ai/conversations')
    .set(bearer(token))
    .expect(200);
  assert.deepEqual(cleared.body, { deleted: 1 });
});

test('conversation deletes never delete payment records and rely on SET NULL references', async () => {
  const conversationId = '44444444-4444-4444-8444-444444444444';
  const userId = '55555555-5555-4555-8555-555555555555';
  const calls = { conversationDeletes: [], paymentCalls: 0 };
  const client = {
    aiConversation: {
      async deleteMany(args) {
        calls.conversationDeletes.push(args);
        return { count: args.where.id === undefined ? 2 : 1 };
      },
    },
    paymentIntent: {
      async delete() {
        calls.paymentCalls += 1;
        throw new Error('payment records must never be deleted');
      },
      async deleteMany() {
        calls.paymentCalls += 1;
        throw new Error('payment records must never be deleted');
      },
      async update() {
        calls.paymentCalls += 1;
        throw new Error('payment references are cleared by the database foreign key');
      },
      async updateMany() {
        calls.paymentCalls += 1;
        throw new Error('payment references are cleared by the database foreign key');
      },
    },
  };
  const repository = createPrismaAiConversationRepository(client);

  assert.equal(await repository.deleteConversation(userId, conversationId), true);
  assert.equal(await repository.clearConversations(userId), 2);
  assert.deepEqual(calls.conversationDeletes, [
    { where: { id: conversationId, userId } },
    { where: { userId } },
  ]);
  assert.equal(calls.paymentCalls, 0);

  const schema = readFileSync(new URL('../prisma/schema.prisma', import.meta.url), 'utf8');
  assert.match(
    schema,
    /conversation\s+AiConversation\?\s+@relation\(fields: \[conversationId\], references: \[id\], onDelete: SetNull\)/u,
  );
  const migration = readFileSync(
    new URL(
      '../prisma/migrations/20261219010000_phase9_ai_conversations/migration.sql',
      import.meta.url,
    ),
    'utf8',
  );
  assert.match(
    migration,
    /ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_conversation_id_fkey" FOREIGN KEY \("conversation_id"\) REFERENCES "ai_conversations"\("id"\) ON DELETE SET NULL ON UPDATE CASCADE;/u,
  );
  assert.match(
    migration,
    /ALTER TABLE "ai_messages" ADD CONSTRAINT "ai_messages_conversation_id_fkey" FOREIGN KEY \("conversation_id"\) REFERENCES "ai_conversations"\("id"\) ON DELETE CASCADE ON UPDATE CASCADE;/u,
  );
});

test('database failures on conversation endpoints return safe 503 responses without raw errors', async () => {
  const rawMarker = 'postgresql://user:conversation-db-secret@db.internal/orbitpay';
  const failingRepository = {
    async createConversation() {
      throw new Error(rawMarker);
    },
    async findConversation() {
      throw new Error(`${rawMarker} find failed`);
    },
    async listConversations() {
      throw new Error(`${rawMarker} list failed`);
    },
    async listMessages() {
      throw new Error(`${rawMarker} messages failed`);
    },
    async persistMessagePair() {
      throw new Error(rawMarker);
    },
    async deleteConversation() {
      throw new Error(`${rawMarker} delete failed`);
    },
    async clearConversations() {
      throw new Error(`${rawMarker} clear failed`);
    },
  };
  const { app, capture } = createConversationTestApp({
    conversationRepository: failingRepository,
  });
  const token = await authenticate(app, createWallet());
  const id = MISSING_CONVERSATION_ID;

  const responses = [
    await request(app).get('/api/v1/ai/conversations').set(bearer(token)),
    await request(app).get(`/api/v1/ai/conversations/${id}`).set(bearer(token)),
    await request(app).delete(`/api/v1/ai/conversations/${id}`).set(bearer(token)),
    await request(app).delete('/api/v1/ai/conversations').set(bearer(token)),
  ];
  for (const response of responses) {
    assert.equal(response.status, 503);
    assert.equal(response.body.error.code, 'DATABASE_UNAVAILABLE');
    assert.match(response.body.error.message, /temporarily unavailable/iu);
    assert.equal(JSON.stringify(response.body).includes(rawMarker), false);
  }

  await flushLogs();
  const logText = capture.text();
  assert.equal(logText.includes(rawMarker), false);
  assert.equal(logText.includes('conversation-db-secret'), false);
  assert.equal(logText.includes('Hello'), false);
});
