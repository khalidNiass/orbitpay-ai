import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest, getApiBaseUrl } from './client';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('API client', () => {
  it('uses http://localhost:4000 by default and trims trailing slashes', () => {
    expect(getApiBaseUrl({} as ImportMetaEnv)).toBe('http://localhost:4000');
    expect(
      getApiBaseUrl({ VITE_API_BASE_URL: 'https://api.example.test///' } as ImportMetaEnv),
    ).toBe('https://api.example.test');
  });

  it('sends credentials, JSON headers and bearer tokens', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await apiRequest<{ ok: boolean }>('/api/v1/example', {
      method: 'POST',
      body: { hello: 'world' },
      accessToken: 'token-123',
    });

    expect(result).toEqual({ ok: true, status: 200, data: { ok: true } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://localhost:4000/api/v1/example');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(init.body).toBe('{"hello":"world"}');
    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers.Authorization).toBe('Bearer token-123');
  });

  it('returns the standard error code and message from failed responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: { code: 'RATE_LIMITED', message: 'Too many requests.' },
            }),
            { status: 429, headers: { 'Content-Type': 'application/json' } },
          ),
      ),
    );

    await expect(apiRequest('/api/v1/auth/challenge', { method: 'POST' })).resolves.toEqual({
      ok: false,
      status: 429,
      code: 'RATE_LIMITED',
      message: 'Too many requests.',
    });
  });

  it('rejects a malformed success response instead of trusting it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('not-json', {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      ),
    );

    await expect(apiRequest('/api/v1/auth/refresh', { method: 'POST' })).resolves.toEqual({
      ok: false,
      status: 200,
      code: 'INVALID_RESPONSE',
      message: 'The server returned an invalid response.',
    });
  });

  it('maps network failures to a safe error code', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );

    await expect(apiRequest('/api/v1/auth/refresh', { method: 'POST' })).resolves.toEqual({
      ok: false,
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'Could not reach the OrbitPay AI API.',
    });
  });
});
