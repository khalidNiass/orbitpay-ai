import { afterEach, describe, expect, it, vi } from 'vitest';
import { getUserPreferences, updateUserPreferences } from './api';

function preferences(overrides: Record<string, unknown> = {}) {
  return {
    theme: 'SYSTEM',
    language: 'en',
    fiatCurrency: null,
    saveConversations: true,
    analyticsOptIn: false,
    notifications: null,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Preferences API client', () => {
  it('loads and validates exact preference fields with bearer auth', async () => {
    const body = preferences({
      notifications: {
        paymentResults: true,
        limitWarnings: true,
        securityAlerts: true,
        productNews: false,
      },
    });
    const fetchMock = vi.fn(async () => jsonResponse(body));
    vi.stubGlobal('fetch', fetchMock);

    const result = await getUserPreferences('token-123');

    expect(result).toEqual({ ok: true, status: 200, data: body });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://localhost:4000/api/v1/users/me/preferences');
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('omit');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token-123');
  });

  it('updates saveConversations with PATCH and validates the saved response', async () => {
    const body = preferences({ saveConversations: false });
    const fetchMock = vi.fn(async () => jsonResponse(body));
    vi.stubGlobal('fetch', fetchMock);

    const result = await updateUserPreferences('token-123', { saveConversations: false });

    expect(result).toEqual({ ok: true, status: 200, data: body });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe('PATCH');
    expect(init.credentials).toBe('omit');
    expect(JSON.parse(String(init.body))).toEqual({ saveConversations: false });
  });

  it('rejects missing, extra or malformed preference fields', async () => {
    const badBodies = [
      { ...preferences(), extra: true },
      preferences({ saveConversations: 'yes' }),
      preferences({ theme: 'BLUE' }),
      preferences({ notifications: { paymentResults: true } }),
      (() => {
        const copy: Record<string, unknown> = preferences();
        delete copy.language;
        return copy;
      })(),
    ];

    for (const body of badBodies) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => jsonResponse(body)),
      );
      const result = await getUserPreferences('token-123');
      expect(result).toMatchObject({ ok: false, status: 200, code: 'INVALID_RESPONSE' });
    }
  });

  it('passes through update errors without changing the request', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(
          { error: { code: 'DATABASE_UNAVAILABLE', message: 'Preferences unavailable.' } },
          503,
        ),
      ),
    );
    const result = await updateUserPreferences('token-123', { saveConversations: false });
    expect(result).toEqual({
      ok: false,
      status: 503,
      code: 'DATABASE_UNAVAILABLE',
      message: 'Preferences unavailable.',
    });
  });
});
