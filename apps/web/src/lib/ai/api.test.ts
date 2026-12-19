import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearAiConversations,
  deleteAiConversation,
  getAiConversation,
  listAiConversations,
  sendAiMessage,
} from './api';

const CONVERSATION_ID = '22222222-2222-4222-8222-222222222222';
const MESSAGE_ID = '33333333-3333-4333-8333-333333333333';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function textMessageResponse(overrides: Record<string, unknown> = {}) {
  return {
    conversationId: CONVERSATION_ID,
    message: {
      id: MESSAGE_ID,
      role: 'ASSISTANT',
      content: 'Here is the answer.',
      createdAt: '2026-12-19T10:00:00.000Z',
    },
    result: { type: 'TEXT', text: 'Here is the answer.' },
    ...overrides,
  };
}

function draftCard(overrides: Record<string, unknown> = {}) {
  return {
    recipientType: 'ADDRESS',
    recipientAddress: 'GB3KJPLFUYN5VL6R3GU3EGCGVCKFDSD7BEDX42HWG5BWFKB3KQGJJRMA',
    contactId: null,
    recipientName: null,
    assetCode: 'XLM',
    assetIssuer: null,
    amount: '10',
    memo: null,
    missingFields: [],
    warnings: [
      { code: 'DEFAULT_LIMIT_APPLIED', severity: 'INFO', message: 'Default limits apply.' },
    ],
    ...overrides,
  };
}

function conversationMetadata(overrides: Record<string, unknown> = {}) {
  return {
    id: CONVERSATION_ID,
    title: 'Send 10 XLM',
    createdAt: '2026-12-19T09:00:00.000Z',
    updatedAt: '2026-12-19T10:00:00.000Z',
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AI API client', () => {
  it('sends saved new messages without ephemeralHistory and uses bearer auth', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(textMessageResponse()));
    vi.stubGlobal('fetch', fetchMock);

    const result = await sendAiMessage('token-123', { message: 'Hello' });

    expect(result).toEqual({ ok: true, status: 200, data: textMessageResponse() });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://localhost:4000/api/v1/ai/messages');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('omit');
    expect(JSON.parse(String(init.body))).toEqual({ message: 'Hello' });
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer token-123');
  });

  it('sends conversationId and stateless ephemeralHistory only when supplied', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(textMessageResponse()));
    vi.stubGlobal('fetch', fetchMock);

    await sendAiMessage('token-123', {
      message: 'Continue',
      conversationId: CONVERSATION_ID,
      ephemeralHistory: [
        { role: 'USER', content: 'Hello' },
        { role: 'ASSISTANT', content: 'Hi' },
      ],
    });

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      message: 'Continue',
      conversationId: CONVERSATION_ID,
      ephemeralHistory: [
        { role: 'USER', content: 'Hello' },
        { role: 'ASSISTANT', content: 'Hi' },
      ],
    });
  });

  it('accepts all strict AI result shapes', async () => {
    const responses = [
      {
        conversationId: null,
        message: {
          id: null,
          role: 'ASSISTANT',
          content: 'Payment draft ready.',
          createdAt: '2026-12-19T10:00:00.000Z',
        },
        result: { type: 'PAYMENT_DRAFT', status: 'DRAFT', draft: draftCard() },
      },
      {
        conversationId: null,
        message: {
          id: null,
          role: 'ASSISTANT',
          content: 'Which asset?',
          createdAt: '2026-12-19T10:00:00.000Z',
        },
        result: {
          type: 'CLARIFICATION',
          status: 'AWAITING_CLARIFICATION',
          clarificationQuestion: 'Which asset?',
          draft: draftCard({ assetCode: null, missingFields: ['ASSET'] }),
          missingFields: ['ASSET'],
        },
      },
      {
        conversationId: null,
        message: {
          id: null,
          role: 'ASSISTANT',
          content: 'I cannot help with that.',
          createdAt: '2026-12-19T10:00:00.000Z',
        },
        result: {
          type: 'REFUSAL',
          status: 'REFUSED',
          reasonCode: 'SECRET_INPUT',
          safetyNotice: 'Never share secrets.',
        },
      },
    ];

    for (const response of responses) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => jsonResponse(response)),
      );
      const result = await sendAiMessage('token-123', { message: 'Hello' });
      expect(result.ok).toBe(true);
    }
  });

  it('rejects malformed message responses instead of trusting them', async () => {
    const cases = [
      textMessageResponse({ extra: true }),
      textMessageResponse({ result: { type: 'TEXT', text: '' } }),
      textMessageResponse({
        result: { type: 'PAYMENT_DRAFT', status: 'DRAFT', draft: draftCard({ contactId: 'x' }) },
      }),
      textMessageResponse({
        result: { type: 'REFUSAL', status: 'REFUSED', reasonCode: 'OTHER', safetyNotice: null },
      }),
      textMessageResponse({ conversationId: 'not-a-uuid' }),
    ];

    for (const body of cases) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => jsonResponse(body)),
      );
      const result = await sendAiMessage('token-123', { message: 'Hello' });
      expect(result).toMatchObject({
        ok: false,
        status: 200,
        code: 'INVALID_RESPONSE',
      });
    }
  });

  it('lists conversations with bounded pagination and validates metadata', async () => {
    const body = {
      items: [conversationMetadata()],
      total: 21,
      page: 1,
      limit: 20,
      totalPages: 2,
      hasMore: true,
    };
    const fetchMock = vi.fn(async () => jsonResponse(body));
    vi.stubGlobal('fetch', fetchMock);

    const result = await listAiConversations('token-123', { page: 1, limit: 20 });

    expect(result).toEqual({ ok: true, status: 200, data: body });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://localhost:4000/api/v1/ai/conversations?page=1&limit=20');
    expect(init.credentials).toBe('omit');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ ...body, items: [{ id: 'bad' }] })),
    );
    const invalid = await listAiConversations('token-123');
    expect(invalid).toMatchObject({ ok: false, code: 'INVALID_RESPONSE' });
  });

  it('loads conversation detail with pagination and validates message fields', async () => {
    const body = {
      conversation: conversationMetadata(),
      messages: [
        {
          id: MESSAGE_ID,
          role: 'USER',
          content: 'Send 10 XLM',
          structured: null,
          createdAt: '2026-12-19T09:59:00.000Z',
        },
        {
          id: '44444444-4444-4444-8444-444444444444',
          role: 'ASSISTANT',
          content: 'Payment draft ready.',
          structured: { type: 'PAYMENT_DRAFT', status: 'DRAFT', draft: draftCard() },
          createdAt: '2026-12-19T10:00:00.000Z',
        },
      ],
      total: 2,
      page: 1,
      limit: 100,
      totalPages: 1,
      hasMore: false,
    };
    const fetchMock = vi.fn(async () => jsonResponse(body));
    vi.stubGlobal('fetch', fetchMock);

    const result = await getAiConversation('token-123', CONVERSATION_ID, { page: 1, limit: 100 });
    expect(result).toEqual({ ok: true, status: 200, data: body });
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toBe(
      `http://localhost:4000/api/v1/ai/conversations/${CONVERSATION_ID}?page=1&limit=100`,
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ ...body, messages: [{ ...body.messages[0], role: 'TOOL' }] }),
      ),
    );
    const invalid = await getAiConversation('token-123', CONVERSATION_ID);
    expect(invalid).toMatchObject({ ok: false, code: 'INVALID_RESPONSE' });
  });

  it('deletes one conversation and clears all conversations', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/conversations') && init?.method === 'DELETE') {
        return jsonResponse({ deleted: 3 });
      }
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(deleteAiConversation('token-123', CONVERSATION_ID)).resolves.toEqual({
      ok: true,
      status: 204,
    });
    await expect(clearAiConversations('token-123')).resolves.toEqual({
      ok: true,
      status: 200,
      data: { deleted: 3 },
    });
    const calls = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]?.[0]).toBe(`http://localhost:4000/api/v1/ai/conversations/${CONVERSATION_ID}`);
    expect(calls[0]?.[1].method).toBe('DELETE');
    expect(calls[1]?.[0]).toBe('http://localhost:4000/api/v1/ai/conversations');
    expect(calls[1]?.[1].method).toBe('DELETE');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ deleted: -1 })),
    );
    await expect(clearAiConversations('token-123')).resolves.toMatchObject({
      ok: false,
      code: 'INVALID_RESPONSE',
    });
  });

  it('passes through safe API error codes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(
          {
            error: {
              code: 'AI_UNAVAILABLE',
              message: 'The AI Assistant is temporarily unavailable.',
            },
          },
          503,
        ),
      ),
    );
    const result = await sendAiMessage('token-123', { message: 'Hello' });
    expect(result).toEqual({
      ok: false,
      status: 503,
      code: 'AI_UNAVAILABLE',
      message: 'The AI Assistant is temporarily unavailable.',
    });
  });
});
