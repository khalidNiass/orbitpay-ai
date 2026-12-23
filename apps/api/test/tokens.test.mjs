import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateRefreshToken,
  generateSessionId,
  hashRefreshToken,
  parseRefreshToken,
  refreshTokenHashMatches,
  signAccessToken,
  verifyAccessToken,
} from '../dist/modules/auth/tokens.js';

const ACCESS_SECRET = 'test-access-secret-0123456789abcdef0123456789';
const REFRESH_SECRET = 'test-refresh-secret-0123456789abcdef0123456789';

test('parseRefreshToken accepts the session-scoped format and rejects malformed values', () => {
  const sessionId = generateSessionId();
  const token = generateRefreshToken(sessionId);
  assert.deepEqual(parseRefreshToken(token), { sessionId });

  for (const value of [
    '',
    'not-a-token',
    'rt',
    'rt.',
    'rt.not-a-uuid.secret',
    `rt.${sessionId}.too-short`,
    `rt.${sessionId}.${'A'.repeat(42)}`,
    `rt.${sessionId}.${'A'.repeat(44)}`,
    `rt.${sessionId}.has.dot.extra`,
  ]) {
    assert.equal(parseRefreshToken(value), null);
  }
});

test('refreshTokenHashMatches compares hashes in constant time', () => {
  const sessionId = generateSessionId();
  const token = generateRefreshToken(sessionId);
  const hash = hashRefreshToken(token, REFRESH_SECRET);
  assert.equal(refreshTokenHashMatches(token, hash, REFRESH_SECRET), true);
  assert.equal(refreshTokenHashMatches(token, '0'.repeat(64), REFRESH_SECRET), false);
  assert.equal(
    refreshTokenHashMatches('rt.' + sessionId + '.' + 'B'.repeat(43), hash, REFRESH_SECRET),
    false,
  );
});

test('verifyAccessToken rejects malformed, expired and tampered tokens', () => {
  const now = new Date('2026-12-18T12:00:00.000Z');
  const sessionId = generateSessionId();
  const token = signAccessToken(
    {
      userId: 'user-1',
      sessionId,
      walletAddress: 'GABC',
      network: 'testnet',
      issuedAt: now,
      expiresAt: new Date(now.getTime() + 60_000),
    },
    ACCESS_SECRET,
  );

  assert.equal(typeof token, 'string');
  assert.equal(verifyAccessToken(token, ACCESS_SECRET, now)?.sessionId, sessionId);

  for (const value of ['', 'not-a-token', 'a.b', 'a.b.c.d', `${token}x`]) {
    assert.equal(verifyAccessToken(value, ACCESS_SECRET, now), null);
  }

  const expired = signAccessToken(
    {
      userId: 'user-1',
      sessionId,
      walletAddress: 'GABC',
      network: 'testnet',
      issuedAt: new Date(now.getTime() - 120_000),
      expiresAt: new Date(now.getTime() - 60_000),
    },
    ACCESS_SECRET,
  );
  assert.equal(verifyAccessToken(expired, ACCESS_SECRET, now), null);

  const futureIat = signAccessToken(
    {
      userId: 'user-1',
      sessionId,
      walletAddress: 'GABC',
      network: 'testnet',
      issuedAt: new Date(now.getTime() + 120_000),
      expiresAt: new Date(now.getTime() + 180_000),
    },
    ACCESS_SECRET,
  );
  assert.equal(verifyAccessToken(futureIat, ACCESS_SECRET, now), null);
});
