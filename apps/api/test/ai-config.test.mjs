import test from 'node:test';
import assert from 'node:assert/strict';
import { formatConfigErrors, parseConfig } from '../dist/config/env.js';
import { TEST_ENV } from './helpers.mjs';

const PRIMARY_KEY = 'test-primary-key-value';
const FALLBACK_KEY = 'test-fallback-key-value';

const PRIMARY = { AI_PRIMARY_PROVIDER: 'gemini', AI_PRIMARY_API_KEY: PRIMARY_KEY };
const FALLBACK = { AI_FALLBACK_PROVIDER: 'groq', AI_FALLBACK_API_KEY: FALLBACK_KEY };

test('AI configuration is optional; no provider keys keeps startup valid', () => {
  const parsed = parseConfig({ ...TEST_ENV });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.config.ai, undefined);
});

test('approved primary and fallback AI providers parse with fixed models and defaults', () => {
  const parsed = parseConfig({ ...TEST_ENV, ...PRIMARY, ...FALLBACK });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(parsed.config.ai, {
    primary: { provider: 'gemini', model: 'gemini-3.5-flash-lite', apiKey: PRIMARY_KEY },
    fallback: { provider: 'groq', model: 'openai/gpt-oss-20b', apiKey: FALLBACK_KEY },
    timeoutMs: 20000,
    dailyMessageCap: 100,
  });
});

test('primary-only AI configuration is valid and has no fallback', () => {
  const parsed = parseConfig({ ...TEST_ENV, ...PRIMARY });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.config.ai?.primary.provider, 'gemini');
  assert.equal(parsed.config.ai?.fallback, undefined);
});

test('AI timeout and daily message cap accept only bounded integers', () => {
  const valid = parseConfig({
    ...TEST_ENV,
    ...PRIMARY,
    AI_TIMEOUT_MS: '5000',
    AI_DAILY_MESSAGE_CAP: '25',
  });
  assert.equal(valid.ok, true);
  if (!valid.ok) return;
  assert.equal(valid.config.ai?.timeoutMs, 5000);
  assert.equal(valid.config.ai?.dailyMessageCap, 25);

  for (const value of ['0', '999', '60001', '20000.5', 'abc', '-1', ' 2000']) {
    const parsed = parseConfig({ ...TEST_ENV, ...PRIMARY, AI_TIMEOUT_MS: value });
    assert.equal(parsed.ok, false, `AI_TIMEOUT_MS should reject ${value}`);
    if (!parsed.ok) {
      assert.ok(parsed.errors.some((error) => error.variable === 'AI_TIMEOUT_MS'));
    }
  }
  for (const value of ['0', '10001', '1.5', 'abc', '-5']) {
    const parsed = parseConfig({ ...TEST_ENV, ...PRIMARY, AI_DAILY_MESSAGE_CAP: value });
    assert.equal(parsed.ok, false, `AI_DAILY_MESSAGE_CAP should reject ${value}`);
    if (!parsed.ok) {
      assert.ok(parsed.errors.some((error) => error.variable === 'AI_DAILY_MESSAGE_CAP'));
    }
  }
});

test('partial or unapproved AI provider configuration fails closed without leaking keys', () => {
  const missingKey = parseConfig({ ...TEST_ENV, AI_PRIMARY_PROVIDER: 'gemini' });
  assert.equal(missingKey.ok, false);
  if (!missingKey.ok) {
    assert.ok(
      missingKey.errors.some(
        ({ variable, reason }) => variable === 'AI_PRIMARY_API_KEY' && reason === 'missing',
      ),
    );
  }

  const missingProvider = parseConfig({
    ...TEST_ENV,
    AI_PRIMARY_API_KEY: PRIMARY_KEY,
  });
  assert.equal(missingProvider.ok, false);
  if (!missingProvider.ok) {
    assert.ok(
      missingProvider.errors.some(
        ({ variable, reason }) => variable === 'AI_PRIMARY_PROVIDER' && reason === 'missing',
      ),
    );
  }

  for (const provider of ['openai', 'groq', 'anthropic', 'GEMINI']) {
    const parsed = parseConfig({
      ...TEST_ENV,
      AI_PRIMARY_PROVIDER: provider,
      AI_PRIMARY_API_KEY: PRIMARY_KEY,
    });
    assert.equal(parsed.ok, false, `primary provider should reject ${provider}`);
    if (!parsed.ok) {
      assert.ok(
        parsed.errors.some(
          ({ variable, reason }) => variable === 'AI_PRIMARY_PROVIDER' && reason === 'invalid',
        ),
      );
      assert.equal(JSON.stringify(parsed).includes(PRIMARY_KEY), false);
    }
  }

  for (const provider of ['gemini', 'openai', 'GROQ']) {
    const parsed = parseConfig({
      ...TEST_ENV,
      ...PRIMARY,
      AI_FALLBACK_PROVIDER: provider,
      AI_FALLBACK_API_KEY: FALLBACK_KEY,
    });
    assert.equal(parsed.ok, false, `fallback provider should reject ${provider}`);
  }

  const fallbackOnly = parseConfig({ ...TEST_ENV, ...FALLBACK });
  assert.equal(fallbackOnly.ok, false);

  const partialFallback = parseConfig({
    ...TEST_ENV,
    ...PRIMARY,
    AI_FALLBACK_PROVIDER: 'groq',
  });
  assert.equal(partialFallback.ok, false);
  if (!partialFallback.ok) {
    assert.ok(
      partialFallback.errors.some(
        ({ variable, reason }) => variable === 'AI_FALLBACK_API_KEY' && reason === 'missing',
      ),
    );
  }
});

test('AI configuration errors never reveal API key values', () => {
  const parsed = parseConfig({
    ...TEST_ENV,
    ...PRIMARY,
    AI_FALLBACK_PROVIDER: 'paid-provider',
    AI_FALLBACK_API_KEY: FALLBACK_KEY,
  });
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  const formatted = formatConfigErrors(parsed.errors);
  assert.equal(formatted.includes(PRIMARY_KEY), false);
  assert.equal(formatted.includes(FALLBACK_KEY), false);
  assert.equal(JSON.stringify(parsed).includes(PRIMARY_KEY), false);
  assert.equal(JSON.stringify(parsed).includes(FALLBACK_KEY), false);
});
