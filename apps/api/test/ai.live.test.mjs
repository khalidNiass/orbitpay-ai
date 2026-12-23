// Live Gemini + Prisma/Supabase AI smoke test. Skipped unless RUN_LIVE_AI=1.
// Creates an ephemeral Testnet-only keypair and user, sends one synthetic
// informational message through the HTTP API using the configured live provider,
// verifies stored conversation rows, then deletes the conversation and user.
// No real wallet, private key or credential is stored or printed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign as signWithKey } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../dist/app.js';
import { parseConfig } from '../dist/config/env.js';
import { createDatabaseService } from '../dist/lib/database.js';
import { createLogger } from '../dist/lib/logger.js';
import { createAiConversationService } from '../dist/modules/ai/conversation-service.js';
import { createPrismaAiConversationRepository } from '../dist/modules/ai/conversation-repository.js';
import { createAiService } from '../dist/modules/ai/service.js';
import { createPrismaAuthRepository } from '../dist/modules/auth/repository.js';
import { createAuthService } from '../dist/modules/auth/service.js';
import { sep53MessageHash } from '../dist/modules/auth/signature.js';
import { createInMemoryPaymentRepository } from '../dist/modules/payments/memory-repository.js';
import { createPrismaUserPreferencesRepository } from '../dist/modules/users/preferences-repository.js';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function crc16Xmodem(bytes) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function encodeBase32(bytes) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      output += BASE32[(value >> bits) & 31];
    }
  }
  if (bits > 0) output += BASE32[(value << (5 - bits)) & 31];
  return output;
}

function createTestKeypair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  const body = Buffer.concat([Buffer.from([6 << 3]), spki.subarray(spki.length - 32)]);
  const checksum = Buffer.alloc(2);
  checksum.writeUInt16LE(crc16Xmodem(body), 0);
  const address = encodeBase32(Buffer.concat([body, checksum]));
  return {
    address,
    signMessage(message) {
      return signWithKey(null, sep53MessageHash(message), privateKey).toString('base64');
    },
  };
}

function memoryRateLimitStore() {
  const counts = new Map();
  return {
    async increment(key, windowSeconds) {
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return { count: next, ttlSeconds: windowSeconds };
    },
  };
}

function fakeHorizon() {
  return {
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
      return 1234;
    },
  };
}

test(
  'live Gemini and database AI conversation: message, persistence, read and delete with cleanup',
  { skip: process.env.RUN_LIVE_AI !== '1', timeout: 90_000 },
  async () => {
    const parsed = parseConfig(process.env);
    assert.equal(parsed.ok, true, 'live AI requires valid process configuration');
    const { config } = parsed;
    assert.ok(config.ai !== undefined, 'live AI requires configured AI provider settings');
    assert.equal(config.ai.primary.provider, 'gemini', 'primary provider must be Gemini');
    const primaryKey = config.ai.primary.apiKey;

    const database = createDatabaseService(config.databaseUrl);
    const key = createTestKeypair();
    const requestMarker = `req_live_ai_${randomUUID()}`.replace(/-/gu, '_').slice(0, 120);
    const logLines = [];
    const logger = createLogger({
      level: 'info',
      nodeEnv: config.nodeEnv,
      destination: {
        write(chunk) {
          logLines.push(typeof chunk === 'string' ? chunk : chunk.toString());
        },
      },
    });
    let userId = null;

    try {
      assert.equal(await database.check(), 'ok');
      const authService = createAuthService({
        config,
        repository: createPrismaAuthRepository(database.client),
      });
      const conversationRepository = createPrismaAiConversationRepository(database.client);
      const preferencesRepository = createPrismaUserPreferencesRepository(database.client);
      const rateLimitStore = memoryRateLimitStore();
      const aiService = createAiService({
        config,
        repository: createInMemoryPaymentRepository(),
        horizon: fakeHorizon(),
        logger,
        conversationRepository,
        preferencesRepository,
      });
      const conversationService = createAiConversationService({
        repository: conversationRepository,
      });
      const app = createApp({
        config,
        logger,
        auth: { service: authService, rateLimitStore },
        ai: {
          service: aiService,
          authService,
          rateLimitStore,
          dailyMessageCap: config.ai.dailyMessageCap,
          conversationService,
        },
      });

      const challengeRes = await request(app)
        .post('/api/v1/auth/challenge')
        .set('X-Request-Id', requestMarker)
        .send({ publicKey: key.address, network: 'testnet' })
        .expect(200);
      const verifyRes = await request(app)
        .post('/api/v1/auth/verify')
        .set('X-Request-Id', requestMarker)
        .set('Origin', config.appOrigin)
        .send({
          challengeId: challengeRes.body.challengeId,
          publicKey: key.address,
          network: 'testnet',
          purpose: 'LOGIN',
          signedMessage: key.signMessage(challengeRes.body.message),
        })
        .expect(200);
      userId = verifyRes.body.user.id;
      const accessToken = verifyRes.body.accessToken;
      assert.equal(typeof accessToken, 'string');

      const messageRes = await request(app)
        .post('/api/v1/ai/messages')
        .set('X-Request-Id', requestMarker)
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          message:
            'Hello. This is an automated connectivity test with synthetic data. Please reply with one short informational sentence and do not prepare a payment.',
        })
        .expect(200);
      assert.equal(messageRes.body.result.type, 'TEXT');
      assert.equal(typeof messageRes.body.conversationId, 'string');
      assert.equal(typeof messageRes.body.message.id, 'string');
      assert.ok(messageRes.body.message.content.length > 0);

      const conversationId = messageRes.body.conversationId;
      const storedConversation = await database.client.aiConversation.findFirst({
        where: { id: conversationId, userId },
      });
      assert.ok(storedConversation, 'conversation row should be stored');
      const storedMessages = await database.client.aiMessage.findMany({
        where: { conversationId },
        orderBy: { createdAt: 'asc' },
      });
      assert.equal(storedMessages.length, 2);
      assert.deepEqual(
        storedMessages.map((message) => message.role),
        ['USER', 'ASSISTANT'],
      );
      assert.equal(storedMessages[1]?.content, messageRes.body.message.content);
      assert.deepEqual(storedMessages[1]?.structured, messageRes.body.result);

      const listRes = await request(app)
        .get('/api/v1/ai/conversations')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      assert.ok(listRes.body.items.some((item) => item.id === conversationId));

      const detailRes = await request(app)
        .get(`/api/v1/ai/conversations/${conversationId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      assert.equal(detailRes.body.messages.length, 2);
      assert.equal(detailRes.body.messages[0].role, 'USER');

      await request(app)
        .delete(`/api/v1/ai/conversations/${conversationId}`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(204);
      assert.equal(
        await database.client.aiConversation.count({ where: { id: conversationId } }),
        0,
      );
      assert.equal(await database.client.aiMessage.count({ where: { conversationId } }), 0);

      const logText = logLines.join('');
      assert.equal(logText.includes(primaryKey), false, 'provider key must not be logged');
      const records = logText
        .split('\n')
        .filter((line) => line.trim() !== '')
        .map((line) => JSON.parse(line));
      const completed = records.find((record) => record.event === 'AI_MESSAGE_COMPLETED');
      assert.ok(completed, 'completion metadata log should exist');
      assert.equal(completed.provider, 'gemini');
      assert.equal(completed.model, 'gemini-3.5-flash-lite');
      assert.equal(logText.includes(messageRes.body.message.content), false);
      assert.equal(logText.includes(key.address), false);
    } finally {
      try {
        const filters = [{ requestId: { startsWith: requestMarker } }];
        if (userId !== null) filters.push({ userId });
        await database.client.securityEvent.deleteMany({ where: { OR: filters } });
        await database.client.authChallenge.deleteMany({
          where: { walletAddress: key.address },
        });
        if (userId !== null) {
          // Deleting the user cascades wallets, sessions, preferences and conversations.
          await database.client.user.deleteMany({ where: { id: userId } });
        }
      } finally {
        await database.close();
      }
    }
  },
);
