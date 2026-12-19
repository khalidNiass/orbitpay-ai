import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign as signWithKey } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../dist/app.js';
import { createAuthService } from '../dist/modules/auth/service.js';
import { createInMemoryAuthRepository } from '../dist/modules/auth/memory-repository.js';
import { buildChallengeMessage } from '../dist/modules/auth/challenge.js';
import {
  decodeEd25519Signature,
  sep53MessageHash,
  verifySep53Signature,
} from '../dist/modules/auth/signature.js';
import { createLogCapture, getTestConfig } from './helpers.mjs';

const APP_ORIGIN = 'http://localhost:5173';
const SEP53_VECTOR = {
  message: 'Hello, World!',
  publicKey: 'GBXFXNDLV4LSWA4VB7YIL5GBD7BVNR22SGBTDKMO2SBZZHDXSKZYCP7L',
  signature:
    'fO5dbYhXUhBMhe6kId/cuVq/AfEnHRHEvsP8vXh03M1uLpi5e46yO2Q8rEBzu3feXQewcQE5GArp88u6ePK6BA==',
};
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

function encodeStellarPublicKey(rawPublicKey) {
  const body = Buffer.concat([Buffer.from([6 << 3]), rawPublicKey]);
  const checksum = Buffer.alloc(2);
  checksum.writeUInt16LE(crc16Xmodem(body), 0);
  return encodeBase32(Buffer.concat([body, checksum]));
}

function createTestKeypair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const spki = publicKey.export({ format: 'der', type: 'spki' });
  const raw = spki.subarray(spki.length - 32);
  const address = encodeStellarPublicKey(raw);
  return {
    address,
    signMessage(message) {
      return signWithKey(null, sep53MessageHash(message), privateKey).toString('base64');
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

function createTestClock(initial = new Date('2026-12-18T12:00:00.000Z')) {
  let current = new Date(initial.getTime());
  return {
    now: () => new Date(current.getTime()),
    advance(ms) {
      current = new Date(current.getTime() + ms);
    },
  };
}

function createAuthTestApp(options = {}) {
  const clock = options.clock ?? createTestClock();
  const repository = options.repository ?? createInMemoryAuthRepository();
  const rateLimitStore =
    options.rateLimitStore === undefined ? createMemoryRateLimitStore() : options.rateLimitStore;
  const capture = createLogCapture();
  const config = getTestConfig({ APP_ORIGIN, ...(options.config ?? {}) });
  const service = createAuthService({ config, repository, now: clock.now });
  const app = createApp({
    config,
    logger: capture.logger,
    auth: { service, rateLimitStore },
  });
  return { app, clock, repository, rateLimitStore, service, config, capture };
}

function issueChallenge(app, address, overrides = {}) {
  return request(app)
    .post('/api/v1/auth/challenge')
    .send({ publicKey: address, network: 'testnet', ...overrides });
}

function verifyChallenge(app, challenge, key, overrides = {}) {
  const signedMessage = overrides.signedMessage ?? key.signMessage(challenge.message);
  return request(app)
    .post('/api/v1/auth/verify')
    .send({
      challengeId: challenge.challengeId,
      publicKey: key.address,
      network: 'testnet',
      purpose: 'LOGIN',
      signedMessage,
      ...overrides,
    });
}

async function authenticate(app, key) {
  const challengeRes = await issueChallenge(app, key.address).expect(200);
  const verifyRes = await verifyChallenge(app, challengeRes.body, key).expect(200);
  return { challenge: challengeRes.body, verify: verifyRes };
}

function cookieFrom(response) {
  const raw = response.headers['set-cookie'];
  const line = Array.isArray(raw) ? raw[0] : raw;
  assert.equal(typeof line, 'string');
  return { line, pair: line.split(';')[0] };
}

function bearer(token) {
  return { Authorization: `Bearer ${token}` };
}

test('SEP-53 verifier accepts the public test vector and rejects raw-message signatures', () => {
  assert.equal(
    verifySep53Signature(SEP53_VECTOR.message, SEP53_VECTOR.signature, SEP53_VECTOR.publicKey),
    true,
  );
  assert.equal(
    verifySep53Signature('Hello, World?', SEP53_VECTOR.signature, SEP53_VECTOR.publicKey),
    false,
  );

  const key = createTestKeypair();
  const other = createTestKeypair();
  const signature = key.signMessage(SEP53_VECTOR.message);
  assert.equal(verifySep53Signature(SEP53_VECTOR.message, signature, key.address), true);
  assert.equal(verifySep53Signature(SEP53_VECTOR.message, signature, other.address), false);

  // A signature over the raw message bytes must not pass SEP-53 verification.
  const { privateKey } = generateKeyPairSync('ed25519');
  const rawSignature = signWithKey(null, Buffer.from(SEP53_VECTOR.message), privateKey);
  assert.equal(
    verifySep53Signature(SEP53_VECTOR.message, rawSignature.toString('base64'), key.address),
    false,
  );
});

test('signature and public key decoding reject malformed values', () => {
  assert.equal(decodeEd25519Signature(''), null);
  assert.equal(decodeEd25519Signature('not base64!'), null);
  assert.equal(decodeEd25519Signature(Buffer.alloc(63).toString('base64')), null);
  assert.equal(decodeEd25519Signature(Buffer.alloc(65).toString('base64')), null);
  assert.equal(
    decodeEd25519Signature(Buffer.alloc(64).toString('base64').replace(/=+$/u, '')),
    null,
  );
  assert.equal(decodeEd25519Signature(`${Buffer.alloc(64).toString('base64')}\n`), null);
  assert.equal(
    verifySep53Signature('message', Buffer.alloc(64).toString('base64'), 'GINVALID'),
    false,
  );
  assert.equal(verifySep53Signature('message', 'bad-signature', SEP53_VECTOR.publicKey), false);
  assert.equal(
    verifySep53Signature(
      'message',
      SEP53_VECTOR.signature,
      'GBXFXNDLV4LSWA4VB7YIL5GBD7BVNR22SGBTDKMO2SBZZHDXSKZYCP7K',
    ),
    false,
  );
});

test('challenge message is human-readable, bound to the wallet, network and five-minute expiry', async () => {
  const { app, clock, repository } = createAuthTestApp();
  const key = createTestKeypair();
  const first = await issueChallenge(app, key.address).expect(200);
  const second = await issueChallenge(app, key.address).expect(200);

  assert.equal(first.body.purpose, 'LOGIN');
  assert.match(first.body.challengeId, /^[0-9a-f-]{36}$/u);
  assert.ok(
    first.body.message.includes('localhost:5173 wants you to sign in with your Stellar account.'),
  );
  assert.ok(first.body.message.includes(`Address: ${key.address}`));
  assert.ok(first.body.message.includes('Network: Testnet'));
  assert.ok(first.body.message.includes('Purpose: LOGIN'));
  assert.match(first.body.message, /Nonce: [A-Za-z0-9_-]{43}/u);
  assert.ok(first.body.message.includes('Issued At: 2026-12-18T12:00:00.000Z'));
  assert.ok(first.body.message.includes('Expiration: 2026-12-18T12:05:00.000Z'));
  assert.ok(first.body.message.endsWith('This request does not move funds.'));

  const expiresIn = Date.parse(first.body.expiresAt) - clock.now().getTime();
  assert.equal(expiresIn, 5 * 60 * 1000);
  assert.notEqual(first.body.challengeId, second.body.challengeId);
  assert.notEqual(first.body.message, second.body.message);
  assert.equal(repository.challenges().length, 2);

  const nonce = /Nonce: ([A-Za-z0-9_-]+)/u.exec(first.body.message)?.[1] ?? '';
  assert.equal(
    first.body.message,
    buildChallengeMessage({
      appOrigin: APP_ORIGIN,
      address: key.address,
      networkLabel: 'Testnet',
      purpose: 'LOGIN',
      nonce,
      issuedAt: new Date('2026-12-18T12:00:00.000Z'),
      expiresAt: new Date('2026-12-18T12:05:00.000Z'),
    }),
  );
});

test('successful authentication creates one account, a seven-day session and a secure refresh cookie', async () => {
  const { app, clock, repository, capture } = createAuthTestApp();
  const key = createTestKeypair();

  const challengeRes = await issueChallenge(app, key.address).expect(200);
  const { body: challenge } = challengeRes;
  const verifyRes = await verifyChallenge(app, challenge, key).expect(200);
  const { body: session, ...response } = verifyRes;
  const cookie = cookieFrom(response);

  assert.equal(typeof session.accessToken, 'string');
  assert.equal(session.user.walletAddress, key.address);
  assert.equal(session.user.network, 'testnet');
  assert.equal(
    Date.parse(session.sessionExpiresAt) - clock.now().getTime(),
    7 * 24 * 60 * 60 * 1000,
  );
  assert.ok(Date.parse(session.expiresAt) > clock.now().getTime());
  assert.ok(Date.parse(session.expiresAt) <= Date.parse(session.sessionExpiresAt));

  assert.match(cookie.line, /^orbit_refresh=[A-Za-z0-9_-]{43}; /u);
  for (const part of [
    'HttpOnly',
    'Secure',
    'SameSite=Strict',
    'Path=/api/v1/auth',
    'Max-Age=604800',
  ]) {
    assert.ok(cookie.line.includes(part), `cookie should include ${part}`);
  }

  assert.equal(repository.users().length, 1);
  assert.equal(repository.wallets().length, 1);
  assert.equal(repository.sessions().length, 1);
  const stored = repository.sessions()[0];
  assert.equal(stored.refreshTokenHash.length, 64);
  assert.notEqual(stored.refreshTokenHash, cookie.pair.split('=')[1]);
  assert.equal(stored.expiresAt.getTime() - stored.createdAt.getTime(), 7 * 24 * 60 * 60 * 1000);
  assert.notEqual(stored.refreshTokenHash, session.accessToken);
  assert.equal(repository.challenges()[0].consumedAt?.getTime(), clock.now().getTime());
  assert.ok(repository.securityEvents.some((event) => event.type === 'AUTH_CHALLENGE_ISSUED'));
  assert.ok(repository.securityEvents.some((event) => event.type === 'AUTH_VERIFY_SUCCESS'));
  assert.ok(repository.securityEvents.some((event) => event.type === 'SESSION_CREATED'));

  const sessionsRes = await request(app)
    .get('/api/v1/auth/sessions')
    .set(bearer(session.accessToken))
    .expect(200);
  assert.equal(sessionsRes.body.data.length, 1);
  assert.equal(sessionsRes.body.data[0].current, true);
  assert.equal(sessionsRes.body.data[0].id.length, 8);
  assert.equal(JSON.stringify(sessionsRes.body).includes(session.accessToken), false);
  assert.equal(JSON.stringify(sessionsRes.body).includes(cookie.pair.split('=')[1]), false);

  // A second sign-in reuses the same user and wallet, but creates a new session.
  clock.advance(1000);
  const second = await authenticate(app, key);
  assert.equal(second.verify.body.user.id, session.user.id);
  assert.equal(repository.users().length, 1);
  assert.equal(repository.wallets().length, 1);
  assert.equal(repository.sessions().length, 2);

  const logs = capture.text();
  for (const secret of [
    cookie.pair.split('=')[1],
    session.accessToken,
    key.signMessage(challenge.message),
  ]) {
    assert.equal(logs.includes(secret), false, 'auth logs must not contain tokens or signatures');
  }
});

test('invalid signature is rejected, consumes the challenge and never creates a session', async () => {
  const { app, repository } = createAuthTestApp();
  const key = createTestKeypair();
  const other = createTestKeypair();
  const challenge = (await issueChallenge(app, key.address).expect(200)).body;

  const invalid = await verifyChallenge(app, challenge, key, {
    signedMessage: other.signMessage(challenge.message),
  }).expect(401);
  assert.equal(invalid.body.error.code, 'INVALID_SIGNATURE');
  assert.equal(JSON.stringify(invalid.body).includes('signature'), true);
  assert.equal(JSON.stringify(invalid.body).includes('invalid base64'), false);
  assert.equal(repository.sessions().length, 0);
  assert.equal(repository.users().length, 0);
  assert.equal(repository.challenges()[0].consumedAt !== null, true);
  assert.ok(repository.securityEvents.some((event) => event.type === 'AUTH_VERIFY_FAILED'));

  const retry = await verifyChallenge(app, challenge, key).expect(401);
  assert.equal(retry.body.error.code, 'INVALID_SIGNATURE');
  assert.equal(repository.sessions().length, 0);
});

test('wrong wallet address, purpose, network and expired or reused challenges are rejected', async () => {
  const { app, clock, repository } = createAuthTestApp();
  const key = createTestKeypair();
  const other = createTestKeypair();

  const wrongAddressChallenge = (await issueChallenge(app, key.address).expect(200)).body;
  const wrongAddress = await verifyChallenge(app, wrongAddressChallenge, other, {
    publicKey: other.address,
    signedMessage: other.signMessage(wrongAddressChallenge.message),
  }).expect(401);
  assert.equal(wrongAddress.body.error.code, 'INVALID_SIGNATURE');

  const wrongNetworkChallenge = (await issueChallenge(app, key.address).expect(200)).body;
  const wrongNetwork = await verifyChallenge(app, wrongNetworkChallenge, key, {
    network: 'mainnet',
  }).expect(401);
  assert.equal(wrongNetwork.body.error.code, 'INVALID_SIGNATURE');

  const wrongPurposeChallenge = (await issueChallenge(app, key.address).expect(200)).body;
  const wrongPurpose = await verifyChallenge(app, wrongPurposeChallenge, key, {
    purpose: 'ACCOUNT_DELETE',
  });
  assert.equal(wrongPurpose.status, 400);
  assert.equal(wrongPurpose.body.error.code, 'VALIDATION_ERROR');

  const expiredChallenge = (await issueChallenge(app, key.address).expect(200)).body;
  clock.advance(5 * 60 * 1000 + 1);
  const expired = await verifyChallenge(app, expiredChallenge, key).expect(401);
  assert.equal(expired.body.error.code, 'INVALID_SIGNATURE');

  clock.advance(-(5 * 60 * 1000 + 1));
  const reusedChallenge = (await issueChallenge(app, key.address).expect(200)).body;
  await verifyChallenge(app, reusedChallenge, key).expect(200);
  const reused = await verifyChallenge(app, reusedChallenge, key).expect(401);
  assert.equal(reused.body.error.code, 'INVALID_SIGNATURE');

  const mainnet = await issueChallenge(app, key.address, { network: 'mainnet' }).expect(400);
  assert.equal(mainnet.body.error.code, 'WRONG_NETWORK');
  const badPurpose = await issueChallenge(app, key.address, {
    purpose: 'ACCOUNT_DELETE',
  }).expect(400);
  assert.equal(badPurpose.body.error.code, 'VALIDATION_ERROR');

  // Only the one valid attempt above created a session.
  assert.equal(repository.sessions().length, 1);
  assert.equal(repository.wallets().length, 1);
});

test('missing or malformed signatures are rejected without creating a session', async () => {
  const { app, repository } = createAuthTestApp();
  const key = createTestKeypair();

  const missingChallenge = (await issueChallenge(app, key.address).expect(200)).body;
  const missing = await request(app)
    .post('/api/v1/auth/verify')
    .send({
      challengeId: missingChallenge.challengeId,
      publicKey: key.address,
      network: 'testnet',
    })
    .expect(400);
  assert.equal(missing.body.error.code, 'VALIDATION_ERROR');

  for (const signedMessage of [
    'not-base64!',
    Buffer.alloc(32).toString('base64'),
    'A'.repeat(88),
    'extra-field-test',
  ]) {
    const challenge = (await issueChallenge(app, key.address).expect(200)).body;
    const response = await verifyChallenge(app, challenge, key, { signedMessage });
    assert.equal(response.status, 401, `malformed signature should fail: ${signedMessage}`);
    assert.equal(response.body.error.code, 'INVALID_SIGNATURE');
  }

  const secondKey = createTestKeypair();
  const unknownChallenge = await request(app)
    .post('/api/v1/auth/verify')
    .send({
      challengeId: '11111111-1111-4111-8111-111111111111',
      publicKey: secondKey.address,
      network: 'testnet',
      signedMessage: Buffer.alloc(64).toString('base64'),
    })
    .expect(401);
  assert.equal(unknownChallenge.body.error.code, 'INVALID_SIGNATURE');

  const strictChallenge = (await issueChallenge(app, secondKey.address).expect(200)).body;
  const extra = await verifyChallenge(app, strictChallenge, secondKey, { unexpected: 'field' });
  assert.equal(extra.status, 400);
  assert.equal(extra.body.error.code, 'VALIDATION_ERROR');
  assert.equal(repository.sessions().length, 0);
});

test('concurrent verification of one challenge allows exactly one success', async () => {
  const { app, repository } = createAuthTestApp();
  const key = createTestKeypair();
  const challenge = (await issueChallenge(app, key.address).expect(200)).body;
  const signature = key.signMessage(challenge.message);

  const responses = await Promise.all([
    verifyChallenge(app, challenge, key, { signedMessage: signature }),
    verifyChallenge(app, challenge, key, { signedMessage: signature }),
    verifyChallenge(app, challenge, key, { signedMessage: signature }),
  ]);
  const statuses = responses.map((response) => response.status).sort();
  assert.deepEqual(statuses, [200, 401, 401]);
  assert.equal(repository.sessions().length, 1);
  assert.equal(repository.wallets().length, 1);
});

test('sessions expire after seven days on the server and refresh tokens rotate', async () => {
  const { app, clock, repository } = createAuthTestApp();
  const key = createTestKeypair();
  const { verify } = await authenticate(app, key);
  const cookie = cookieFrom(verify);

  clock.advance(6 * 24 * 60 * 60 * 1000);
  const refreshed = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Origin', APP_ORIGIN)
    .set('Cookie', cookie.pair)
    .expect(200);
  const newCookie = cookieFrom(refreshed);
  assert.equal(refreshed.body.user.walletAddress, key.address);
  assert.equal(refreshed.body.sessionExpiresAt, verify.body.sessionExpiresAt);
  assert.notEqual(newCookie.pair, cookie.pair);
  assert.match(newCookie.line, /Max-Age=86400/u);

  // The old refresh token is single-use and no longer works.
  const oldToken = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Origin', APP_ORIGIN)
    .set('Cookie', cookie.pair)
    .expect(401);
  assert.equal(oldToken.body.error.code, 'SESSION_REVOKED');
  assert.match(String(oldToken.headers['set-cookie']), /Max-Age=0/u);

  // The session's absolute expiry does not extend past seven days.
  clock.advance(24 * 60 * 60 * 1000 + 1);
  const expired = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Origin', APP_ORIGIN)
    .set('Cookie', newCookie.pair)
    .expect(401);
  assert.equal(expired.body.error.code, 'SESSION_REVOKED');
  assert.equal(repository.sessions().length, 1);
  assert.equal(
    repository.sessions()[0].expiresAt.getTime() - repository.sessions()[0].createdAt.getTime(),
    7 * 24 * 60 * 60 * 1000,
  );
});

test('logout revokes the session immediately and is idempotent', async () => {
  const { app, repository } = createAuthTestApp();
  const key = createTestKeypair();
  const { verify } = await authenticate(app, key);
  const cookie = cookieFrom(verify);
  assert.equal(
    (
      await request(app)
        .get('/api/v1/auth/sessions')
        .set(bearer(verify.body.accessToken))
        .expect(200)
    ).body.data.length,
    1,
  );

  const logout = await request(app)
    .post('/api/v1/auth/logout')
    .set('Origin', APP_ORIGIN)
    .set('Cookie', cookie.pair)
    .expect(204);
  assert.match(String(logout.headers['set-cookie']), /orbit_refresh=;/u);
  assert.match(String(logout.headers['set-cookie']), /Max-Age=0/u);
  assert.equal(repository.sessions()[0].revokedAt !== null, true);
  assert.equal(repository.sessions()[0].revokedReason, 'USER_DISCONNECT');

  const sessionsAfterLogout = await request(app)
    .get('/api/v1/auth/sessions')
    .set(bearer(verify.body.accessToken))
    .expect(401);
  assert.equal(sessionsAfterLogout.body.error.code, 'SESSION_REVOKED');

  const refreshAfterLogout = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Origin', APP_ORIGIN)
    .set('Cookie', cookie.pair)
    .expect(401);
  assert.equal(refreshAfterLogout.body.error.code, 'SESSION_REVOKED');

  await request(app)
    .post('/api/v1/auth/logout')
    .set('Origin', APP_ORIGIN)
    .set('Cookie', cookie.pair)
    .expect(204);
});

test('unauthorized API requests return 401 and invalid tokens do not reach sessions', async () => {
  const { app } = createAuthTestApp();
  const key = createTestKeypair();

  const missing = await request(app).get('/api/v1/auth/sessions').expect(401);
  assert.equal(missing.body.error.code, 'UNAUTHENTICATED');
  const malformed = await request(app)
    .get('/api/v1/auth/sessions')
    .set('Authorization', 'Bearer not-a-token')
    .expect(401);
  assert.equal(malformed.body.error.code, 'UNAUTHENTICATED');
  const basic = await request(app)
    .get('/api/v1/auth/sessions')
    .set('Authorization', 'Basic abc')
    .expect(401);
  assert.equal(basic.body.error.code, 'UNAUTHENTICATED');

  const { verify } = await authenticate(app, key);
  const tampered = `${verify.body.accessToken.slice(0, -1)}x`;
  const invalid = await request(app).get('/api/v1/auth/sessions').set(bearer(tampered)).expect(401);
  assert.equal(invalid.body.error.code, 'UNAUTHENTICATED');
});

test('cookie endpoints enforce the configured Origin and auth CORS allows credentials only for auth paths', async () => {
  const { app } = createAuthTestApp();
  const key = createTestKeypair();
  const { verify } = await authenticate(app, key);
  const cookie = cookieFrom(verify);

  const wrongOrigin = await request(app)
    .post('/api/v1/auth/refresh')
    .set('Origin', 'https://evil.example')
    .set('Cookie', cookie.pair)
    .expect(403);
  assert.equal(wrongOrigin.body.error.code, 'FORBIDDEN');

  const noOrigin = await request(app)
    .post('/api/v1/auth/logout')
    .set('Cookie', cookie.pair)
    .expect(403);
  assert.equal(noOrigin.body.error.code, 'FORBIDDEN');

  const authPreflight = await request(app)
    .options('/api/v1/auth/challenge')
    .set('Origin', APP_ORIGIN)
    .set('Access-Control-Request-Method', 'POST')
    .set('Access-Control-Request-Headers', 'Content-Type')
    .expect(204);
  assert.equal(authPreflight.headers['access-control-allow-origin'], APP_ORIGIN);
  assert.equal(authPreflight.headers['access-control-allow-credentials'], 'true');

  const healthPreflight = await request(app)
    .options('/api/v1/health')
    .set('Origin', APP_ORIGIN)
    .set('Access-Control-Request-Method', 'GET')
    .expect(204);
  assert.equal(healthPreflight.headers['access-control-allow-origin'], APP_ORIGIN);
  assert.equal(healthPreflight.headers['access-control-allow-credentials'], undefined);

  const rejectedPreflight = await request(app)
    .options('/api/v1/auth/challenge')
    .set('Origin', 'https://evil.example')
    .set('Access-Control-Request-Method', 'POST');
  assert.equal(rejectedPreflight.headers['access-control-allow-origin'], undefined);
  assert.equal(rejectedPreflight.headers['access-control-allow-credentials'], undefined);
});

test('challenge and verification endpoints are rate limited and fail closed without a store', async () => {
  const { app } = createAuthTestApp();
  const key = createTestKeypair();
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    await issueChallenge(app, key.address).expect(200);
  }
  const blocked = await issueChallenge(app, key.address).expect(429);
  assert.equal(blocked.body.error.code, 'RATE_LIMITED');
  assert.ok(Number(blocked.headers['retry-after']) >= 1);

  const verifyApp = createAuthTestApp().app;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const challenge = (await issueChallenge(verifyApp, key.address).expect(200)).body;
    const response = await verifyChallenge(verifyApp, challenge, key, {
      signedMessage: 'not-base64!',
    });
    assert.equal(response.status, 401);
  }
  const challenge = (await issueChallenge(verifyApp, key.address).expect(200)).body;
  const blockedVerify = await verifyChallenge(verifyApp, challenge, key);
  assert.equal(blockedVerify.status, 429);
  assert.equal(blockedVerify.body.error.code, 'RATE_LIMITED');

  const noStore = createAuthTestApp({ rateLimitStore: null }).app;
  const unavailable = await issueChallenge(noStore, key.address).expect(503);
  assert.equal(unavailable.body.error.code, 'RATE_LIMIT_UNAVAILABLE');
});

test('two wallet addresses create separate accounts and sessions', async () => {
  const { app, repository } = createAuthTestApp();
  const firstKey = createTestKeypair();
  const secondKey = createTestKeypair();
  const first = await authenticate(app, firstKey);
  const second = await authenticate(app, secondKey);

  assert.notEqual(first.verify.body.user.id, second.verify.body.user.id);
  assert.equal(repository.users().length, 2);
  assert.equal(repository.wallets().length, 2);
  assert.equal(repository.sessions().length, 2);
  assert.equal(
    repository.wallets().filter((wallet) => wallet.network === 'TESTNET' && wallet.isPrimary)
      .length,
    2,
  );
});
