import test from 'node:test';
import assert from 'node:assert/strict';
import { createGeminiProvider } from '../dist/modules/ai/providers/gemini.js';
import { createGroqProvider } from '../dist/modules/ai/providers/groq.js';
import {
  createProviderRegistry,
  generateValidatedOutput,
} from '../dist/modules/ai/providers/registry.js';

const PRIMARY_KEY = 'test-primary-key-value';
const FALLBACK_KEY = 'test-fallback-key-value';

function geminiPayload(output) {
  return {
    candidates: [{ content: { parts: [{ text: JSON.stringify(output) }] } }],
    usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 7 },
  };
}

function groqPayload(output) {
  return {
    choices: [{ message: { content: JSON.stringify(output) } }],
    usage: { prompt_tokens: 11, completion_tokens: 7 },
  };
}

function fakeJsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return data;
    },
  };
}

function makeAiConfig(overrides = {}) {
  return {
    primary: { provider: 'gemini', model: 'gemini-3.5-flash-lite', apiKey: PRIMARY_KEY },
    fallback: { provider: 'groq', model: 'openai/gpt-oss-20b', apiKey: FALLBACK_KEY },
    timeoutMs: 1000,
    dailyMessageCap: 100,
    ...overrides,
  };
}

test('Gemini adapter sends direct HTTP request with header key and parses structured output', async () => {
  const calls = [];
  const output = {
    reply: 'Hello',
    intent: 'INFO',
    draft: null,
    clarificationQuestion: null,
    safetyNotice: null,
  };
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    return fakeJsonResponse(geminiPayload(output));
  };
  const provider = createGeminiProvider(
    { provider: 'gemini', model: 'gemini-3.5-flash-lite', apiKey: PRIMARY_KEY },
    fetchImpl,
  );
  const result = await provider.chat({
    systemPrompt: 'system',
    userPrompt: 'user',
    timeoutMs: 1000,
  });

  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.origin, 'https://generativelanguage.googleapis.com');
  assert.equal(url.pathname, '/v1beta/models/gemini-3.5-flash-lite:generateContent');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers['x-goog-api-key'], PRIMARY_KEY);
  assert.equal(String(calls[0].init.headers.authorization ?? '').includes(PRIMARY_KEY), false);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.systemInstruction.parts[0].text, 'system');
  assert.equal(body.contents[0].parts[0].text, 'user');
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.equal(body.generationConfig.responseSchema.type, 'OBJECT');
  assert.equal(result.text, JSON.stringify(output));
  assert.deepEqual(result.usage, { inputTokens: 11, outputTokens: 7 });
});

test('Groq adapter sends direct HTTP request with bearer key and strict JSON schema', async () => {
  const calls = [];
  const output = {
    reply: 'Hello',
    intent: 'INFO',
    draft: null,
    clarificationQuestion: null,
    safetyNotice: null,
  };
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    return fakeJsonResponse(groqPayload(output));
  };
  const provider = createGroqProvider(
    { provider: 'groq', model: 'openai/gpt-oss-20b', apiKey: FALLBACK_KEY },
    fetchImpl,
  );
  const result = await provider.chat({
    systemPrompt: 'system',
    userPrompt: 'user',
    timeoutMs: 1000,
  });

  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.origin, 'https://api.groq.com');
  assert.equal(url.pathname, '/openai/v1/chat/completions');
  assert.equal(calls[0].init.headers.authorization, `Bearer ${FALLBACK_KEY}`);
  assert.equal('x-goog-api-key' in calls[0].init.headers, false);
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.model, 'openai/gpt-oss-20b');
  assert.equal(body.messages[0].role, 'system');
  assert.equal(body.messages[1].role, 'user');
  assert.equal(body.response_format.type, 'json_schema');
  assert.equal(body.response_format.json_schema.strict, true);
  assert.equal(body.response_format.json_schema.schema.additionalProperties, false);
  assert.equal(result.text, JSON.stringify(output));
  assert.deepEqual(result.usage, { inputTokens: 11, outputTokens: 7 });
});

test('provider adapters return safe error codes without keys or response bodies', async () => {
  const provider = createGeminiProvider(
    { provider: 'gemini', model: 'gemini-3.5-flash-lite', apiKey: PRIMARY_KEY },
    async () => fakeJsonResponse({ error: `echo ${PRIMARY_KEY}` }, 403),
  );
  await assert.rejects(
    () => provider.chat({ systemPrompt: 's', userPrompt: 'u', timeoutMs: 1000 }),
    (error) => {
      assert.equal(error.message, 'provider_http_403');
      assert.equal(error.message.includes(PRIMARY_KEY), false);
      return true;
    },
  );
});

test('provider timeout aborts the HTTP request and yields provider_timeout', async () => {
  const provider = createGroqProvider(
    { provider: 'groq', model: 'openai/gpt-oss-20b', apiKey: FALLBACK_KEY },
    async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      }),
  );
  await assert.rejects(
    () => provider.chat({ systemPrompt: 's', userPrompt: 'u', timeoutMs: 20 }),
    (error) => error.message === 'provider_timeout',
  );
});

test('provider timeout stays active while reading the response body', async () => {
  const makeStalledFetch = () => async (_url, init) => ({
    ok: true,
    status: 200,
    async json() {
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      });
    },
  });
  const gemini = createGeminiProvider(
    { provider: 'gemini', model: 'gemini-3.5-flash-lite', apiKey: PRIMARY_KEY },
    makeStalledFetch(),
  );
  await assert.rejects(
    () => gemini.chat({ systemPrompt: 's', userPrompt: 'u', timeoutMs: 20 }),
    (error) => error.message === 'provider_timeout',
  );
  const groq = createGroqProvider(
    { provider: 'groq', model: 'openai/gpt-oss-20b', apiKey: FALLBACK_KEY },
    makeStalledFetch(),
  );
  await assert.rejects(
    () => groq.chat({ systemPrompt: 's', userPrompt: 'u', timeoutMs: 20 }),
    (error) => error.message === 'provider_timeout',
  );
});

test('registry enforces a bounded total deadline while still trying fallback', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(String(url));
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 90);
      init.signal.addEventListener('abort', () => {
        clearTimeout(timer);
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      });
    });
    return String(url).includes('generativelanguage')
      ? fakeJsonResponse(geminiPayload({ invalid: true }))
      : fakeJsonResponse(groqPayload({ invalid: true }));
  };
  const registry = createProviderRegistry(makeAiConfig({ timeoutMs: 100 }), { fetchImpl });
  const started = Date.now();
  await assert.rejects(
    () =>
      generateValidatedOutput(registry, { systemPrompt: 's', userPrompt: 'u' }, () => ({
        ok: false,
        issues: ['invalid'],
      })),
    (error) => error.code === 'AI_UNAVAILABLE',
  );
  const elapsed = Date.now() - started;
  assert.ok(
    calls.some((url) => url.includes('api.groq.com')),
    'fallback must still be tried',
  );
  // The provider budget is 300ms. Leave scheduler margin so the assertion is
  // stable on loaded CI machines while still proving the deadline is bounded.
  assert.ok(elapsed < 500, `total deadline should bound latency; got ${elapsed}ms`);
});

test('registry falls back from primary failure to approved Groq fallback', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    if (String(url).includes('generativelanguage')) return fakeJsonResponse({}, 503);
    return fakeJsonResponse(groqPayload({ ok: true }));
  };
  const registry = createProviderRegistry(makeAiConfig(), { fetchImpl });
  const attempts = [];
  const generated = await generateValidatedOutput(
    registry,
    { systemPrompt: 's', userPrompt: 'u' },
    (raw) => ({ ok: true, value: raw }),
    { onProviderAttempt: (info) => attempts.push(info) },
  );
  assert.equal(calls.length, 2);
  assert.ok(calls[0].includes('generativelanguage'));
  assert.ok(calls[1].includes('api.groq.com'));
  assert.equal(generated.provider, 'groq');
  assert.equal(generated.model, 'openai/gpt-oss-20b');
  assert.equal(generated.repairs, 0);
  assert.equal(attempts[0].outcome, 'PROVIDER_ERROR');
  assert.equal(attempts[0].errorCode, 'provider_http_503');
  assert.equal(attempts[1].outcome, 'SUCCESS');
});

test('registry falls back when primary times out', async () => {
  const fetchImpl = async (url, init) => {
    if (String(url).includes('generativelanguage')) {
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
    return fakeJsonResponse(groqPayload({ ok: true }));
  };
  const registry = createProviderRegistry(makeAiConfig({ timeoutMs: 25 }), { fetchImpl });
  const generated = await generateValidatedOutput(
    registry,
    { systemPrompt: 's', userPrompt: 'u' },
    (raw) => ({ ok: true, value: raw }),
  );
  assert.equal(generated.provider, 'groq');
});

test('invalid structured output gets at most one repair attempt on the same provider', async () => {
  const calls = [];
  let first = true;
  const fetchImpl = async (url, init) => {
    calls.push(JSON.parse(init.body));
    if (first) {
      first = false;
      return fakeJsonResponse(geminiPayload({ invalid: true }));
    }
    return fakeJsonResponse(geminiPayload({ valid: true }));
  };
  const registry = createProviderRegistry(makeAiConfig(), { fetchImpl });
  const rejected = [];
  const generated = await generateValidatedOutput(
    registry,
    { systemPrompt: 's', userPrompt: 'user prompt' },
    (raw) =>
      raw && raw.valid === true
        ? { ok: true, value: raw }
        : { ok: false, issues: ['reply:invalid_type'] },
    { onOutputRejected: (info) => rejected.push(info) },
  );
  assert.equal(calls.length, 2);
  assert.equal(generated.provider, 'gemini');
  assert.equal(generated.repairs, 1);
  const secondText = calls[1].contents[0].parts[0].text;
  assert.match(secondText, /<repair>/u);
  assert.match(secondText, /reply:invalid_type/u);
  assert.equal(rejected.length, 0);
});

test('provider with invalid output after one repair is rejected and fallback is tried', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    if (String(url).includes('generativelanguage')) {
      return fakeJsonResponse(geminiPayload({ valid: false }));
    }
    return fakeJsonResponse(groqPayload({ valid: true }));
  };
  const registry = createProviderRegistry(makeAiConfig(), { fetchImpl });
  const rejected = [];
  const generated = await generateValidatedOutput(
    registry,
    { systemPrompt: 's', userPrompt: 'u' },
    (raw) =>
      raw && raw.valid === true
        ? { ok: true, value: raw }
        : { ok: false, issues: ['draft:unrecognized_keys'] },
    { onOutputRejected: (info) => rejected.push(info) },
  );
  assert.equal(calls.length, 3);
  assert.equal(generated.provider, 'groq');
  assert.equal(generated.repairs, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].provider, 'gemini');
  assert.deepEqual(rejected[0].issues, ['draft:unrecognized_keys']);
});

test('all providers failing returns safe AI_UNAVAILABLE without raw errors', async () => {
  const fetchImpl = async () => fakeJsonResponse({ secret: 'raw-provider-body' }, 500);
  const registry = createProviderRegistry(makeAiConfig(), { fetchImpl });
  await assert.rejects(
    () =>
      generateValidatedOutput(registry, { systemPrompt: 's', userPrompt: 'u' }, (raw) => ({
        ok: true,
        value: raw,
      })),
    (error) => {
      assert.equal(error.code, 'AI_UNAVAILABLE');
      assert.equal(error.message.includes('raw-provider-body'), false);
      assert.equal(error.message.includes(PRIMARY_KEY), false);
      return true;
    },
  );
});

test('registry without configured providers returns AI_UNAVAILABLE', async () => {
  const registry = createProviderRegistry(undefined);
  assert.equal(registry.providers.length, 0);
  await assert.rejects(
    () =>
      generateValidatedOutput(registry, { systemPrompt: 's', userPrompt: 'u' }, (raw) => ({
        ok: true,
        value: raw,
      })),
    (error) => error.code === 'AI_UNAVAILABLE',
  );
});
