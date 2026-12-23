// Live Prisma/Supabase authentication smoke test. Skipped unless RUN_LIVE_AUTH=1.
// Creates an ephemeral Testnet-only keypair, authenticates through the HTTP
// API, verifies the stored rows, revokes the session and removes all test rows.
// No real wallet, private key or credential is stored or printed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign as signWithKey } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../dist/app.js';
import { parseConfig } from '../dist/config/env.js';
import { createDatabaseService } from '../dist/lib/database.js';
import { createLogger } from '../dist/lib/logger.js';
import { createPrismaAuthRepository } from '../dist/modules/auth/repository.js';
import { createAuthService } from '../dist/modules/auth/service.js';
import { sep53MessageHash } from '../dist/modules/auth/signature.js';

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

function cookiePair(response) {
  const raw = response.headers['set-cookie'];
  const line = Array.isArray(raw) ? raw[0] : raw;
  assert.equal(typeof line, 'string');
  return line.split(';')[0];
}

test(
  'live database wallet authentication: challenge, SEP-53 verify, refresh, revocation and cleanup',
  { skip: process.env.RUN_LIVE_AUTH !== '1' },
  async () => {
    const parsed = parseConfig(process.env);
    assert.equal(parsed.ok, true, 'live auth requires valid process configuration');
    const { config } = parsed;
    const database = createDatabaseService(config.databaseUrl);
    const key = createTestKeypair();
    const requestMarker = `req_live_${randomUUID()}`.replace(/-/gu, '_').slice(0, 120);
    let userId = null;

    try {
      assert.equal(await database.check(), 'ok');
      const repository = createPrismaAuthRepository(database.client);
      const service = createAuthService({ config, repository });
      const app = createApp({
        config,
        logger: createLogger({ level: 'error', nodeEnv: config.nodeEnv }),
        auth: { service, rateLimitStore: memoryRateLimitStore() },
      });

      const challengeRes = await request(app)
        .post('/api/v1/auth/challenge')
        .set('X-Request-Id', requestMarker)
        .send({ publicKey: key.address, network: 'testnet' })
        .expect(200);
      assert.equal(challengeRes.body.purpose, 'LOGIN');
      assert.ok(challengeRes.body.message.includes(`Address: ${key.address}`));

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
      const session = verifyRes.body;
      userId = session.user.id;
      const cookie = cookiePair(verifyRes);
      assert.match(cookie, /^orbit_refresh=rt\.[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/u);
      assert.equal(session.user.walletAddress, key.address);
      assert.equal(session.user.network, 'testnet');

      const storedUser = await database.client.user.findUnique({ where: { id: userId } });
      const storedWallet = await database.client.wallet.findUnique({
        where: { address_network: { address: key.address, network: 'TESTNET' } },
      });
      const storedSession = await database.client.session.findFirst({
        where: { userId },
        orderBy: { createdAt: 'desc' },
      });
      assert.ok(storedUser);
      assert.ok(storedWallet);
      assert.ok(storedSession);
      assert.equal(storedWallet.userId, userId);
      const rawRefreshToken = cookie.slice('orbit_refresh='.length);
      assert.notEqual(storedSession.refreshTokenHash, rawRefreshToken);
      assert.equal(storedSession.refreshTokenHash.length, 64);
      assert.equal(
        storedSession.expiresAt.getTime() - storedSession.createdAt.getTime(),
        7 * 24 * 60 * 60 * 1000,
      );
      assert.equal(storedSession.revokedAt, null);

      const refreshed = await request(app)
        .post('/api/v1/auth/refresh')
        .set('X-Request-Id', requestMarker)
        .set('Origin', config.appOrigin)
        .set('Cookie', cookie)
        .expect(200);
      const newCookie = cookiePair(refreshed);
      assert.notEqual(newCookie, cookie);
      assert.equal(refreshed.body.user.id, userId);

      const sessions = await request(app)
        .get('/api/v1/auth/sessions')
        .set('X-Request-Id', requestMarker)
        .set('Authorization', `Bearer ${refreshed.body.accessToken}`)
        .expect(200);
      assert.equal(sessions.body.data.length, 1);
      assert.equal(sessions.body.data[0].current, true);

      const logout = await request(app)
        .post('/api/v1/auth/logout')
        .set('X-Request-Id', requestMarker)
        .set('Origin', config.appOrigin)
        .set('Cookie', newCookie)
        .expect(204);
      assert.match(String(logout.headers['set-cookie']), /Max-Age=0/u);

      const revokedSession = await database.client.session.findUnique({
        where: { id: storedSession.id },
      });
      assert.ok(revokedSession?.revokedAt);
      assert.equal(revokedSession.revokedReason, 'USER_DISCONNECT');

      const unauthorized = await request(app)
        .get('/api/v1/auth/sessions')
        .set('X-Request-Id', requestMarker)
        .set('Authorization', `Bearer ${refreshed.body.accessToken}`)
        .expect(401);
      assert.equal(unauthorized.body.error.code, 'SESSION_REVOKED');

      const revokedRefresh = await request(app)
        .post('/api/v1/auth/refresh')
        .set('X-Request-Id', requestMarker)
        .set('Origin', config.appOrigin)
        .set('Cookie', newCookie)
        .expect(401);
      assert.equal(revokedRefresh.body.error.code, 'SESSION_REVOKED');

      const eventCount = await database.client.securityEvent.count({
        where: { requestId: requestMarker },
      });
      assert.ok(eventCount >= 1, 'security events should be stored for the live flow');
    } finally {
      try {
        const filters = [{ requestId: { startsWith: requestMarker } }];
        if (userId !== null) filters.push({ userId });
        await database.client.securityEvent.deleteMany({ where: { OR: filters } });
        await database.client.authChallenge.deleteMany({
          where: { walletAddress: key.address },
        });
        if (userId !== null) {
          // Deleting the user cascades wallets and sessions.
          await database.client.user.deleteMany({ where: { id: userId } });
        }
      } finally {
        await database.close();
      }
    }
  },
);
