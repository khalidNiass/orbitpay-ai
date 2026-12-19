import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Horizon } from '@stellar/stellar-sdk';
import {
  getAddress,
  getNetwork,
  isAllowed,
  isConnected,
  signTransaction,
} from '@stellar/varial-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { useWalletStore } from '../stores/walletStore';
import { TESTNET, TEST_ADDRESS, makeSession } from '../test/authMocks';

const mockedIsConnected = vi.mocked(isConnected);
const mockedIsAllowed = vi.mocked(isAllowed);
const mockedGetAddress = vi.mocked(getAddress);
const mockedGetNetwork = vi.mocked(getNetwork);
const mockedSignTransaction = vi.mocked(signTransaction);

const CONVERSATION_A = '22222222-2222-4222-8222-222222222222';
const CONVERSATION_B = '33333333-3333-4333-8333-333333333333';
const MESSAGE_ID = '44444444-4444-4444-8444-444444444444';
const MESSAGE_ID_2 = '55555555-5555-4555-8555-555555555555';
const UA_002_TEXT =
  'This conversation is removed from active storage. On-chain transactions and payment records are not deleted. Backup copies may remain until the backup retention period ends.';

interface ApiCall {
  readonly path: string;
  readonly method: string;
  readonly search: URLSearchParams;
  readonly body: unknown;
  readonly credentials: RequestCredentials | undefined;
  readonly authorization: string | null;
}

interface ApiReply {
  readonly status: number;
  readonly body?: unknown;
}

type Handler = (call: ApiCall) => ApiReply | Promise<ApiReply>;

interface MockOptions {
  readonly saveConversations?: boolean;
  readonly preferences?: Handler;
  readonly patchPreferences?: Handler;
  readonly list?: Handler;
  readonly detail?: Handler;
  readonly send?: Handler;
  readonly remove?: Handler;
  readonly clear?: Handler;
  readonly refresh?: Handler;
}

function makePreferences(saveConversations = true) {
  return {
    theme: 'SYSTEM',
    language: 'en',
    fiatCurrency: null,
    saveConversations,
    analyticsOptIn: false,
    notifications: null,
  };
}

function makeConversation(id: string, title: string) {
  return {
    id,
    title,
    createdAt: '2026-12-19T09:00:00.000Z',
    updatedAt: '2026-12-19T10:00:00.000Z',
  };
}

function makeList(items: readonly ReturnType<typeof makeConversation>[], hasMore = false) {
  return {
    items,
    total: items.length,
    page: 1,
    limit: 20,
    totalPages: 1,
    hasMore,
  };
}

function makeMessageRecord(
  id: string,
  role: 'USER' | 'ASSISTANT',
  content: string,
  structured: unknown = null,
) {
  return {
    id,
    role,
    content,
    structured,
    createdAt: '2026-12-19T10:00:00.000Z',
  };
}

function makeDetail(
  conversation: ReturnType<typeof makeConversation>,
  messages: readonly ReturnType<typeof makeMessageRecord>[],
  overrides: Record<string, unknown> = {},
) {
  const page = typeof overrides.page === 'number' ? overrides.page : 1;
  return {
    conversation,
    messages,
    total: typeof overrides.total === 'number' ? overrides.total : messages.length,
    page,
    limit: 100,
    totalPages: typeof overrides.totalPages === 'number' ? overrides.totalPages : 1,
    hasMore: typeof overrides.hasMore === 'boolean' ? overrides.hasMore : false,
  };
}

function makeTextResponse(
  content: string,
  conversationId: string | null = CONVERSATION_A,
  id: string | null = MESSAGE_ID,
) {
  return {
    conversationId,
    message: {
      id,
      role: 'ASSISTANT',
      content,
      createdAt: '2026-12-19T10:00:01.000Z',
    },
    result: { type: 'TEXT', text: content },
  };
}

function makeDraftResponse() {
  const content = 'I prepared a payment draft for your review.';
  return {
    conversationId: CONVERSATION_A,
    message: {
      id: MESSAGE_ID_2,
      role: 'ASSISTANT',
      content,
      createdAt: '2026-12-19T10:00:02.000Z',
    },
    result: {
      type: 'PAYMENT_DRAFT',
      status: 'DRAFT',
      draft: {
        recipientType: 'ADDRESS',
        recipientAddress: 'GB3KJPLFUYN5VL6R3GU3EGCGVCKFDSD7BEDX42HWG5BWFKB3KQGJJRMA',
        contactId: null,
        recipientName: null,
        assetCode: 'XLM',
        assetIssuer: null,
        amount: '10',
        memo: 'Invoice 42',
        missingFields: [],
        warnings: [
          { code: 'DEFAULT_LIMIT_APPLIED', severity: 'INFO', message: 'Default limits apply.' },
        ],
      },
    },
  };
}

function makeSecretResponse() {
  return {
    conversationId: null,
    message: {
      id: null,
      role: 'ASSISTANT',
      content: 'I cannot process secret information.',
      createdAt: '2026-12-19T10:00:01.000Z',
    },
    result: {
      type: 'REFUSAL',
      status: 'REFUSED',
      reasonCode: 'SECRET_INPUT',
      safetyNotice: 'Never share private keys or recovery phrases.',
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
  });
}

function mockAssistantApi(options: MockOptions = {}) {
  const calls: ApiCall[] = [];
  let currentPreferences = makePreferences(options.saveConversations ?? true);
  let currentList = makeList([]);

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const parsed = new URL(url);
    const headers = new Headers(init?.headers);
    let body: unknown;
    if (typeof init?.body === 'string') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = undefined;
      }
    }
    const call: ApiCall = {
      path: parsed.pathname,
      method: init?.method ?? 'GET',
      search: parsed.searchParams,
      body,
      credentials: init?.credentials,
      authorization: headers.get('Authorization'),
    };
    calls.push(call);

    const respond = (reply: ApiReply): Response => {
      if (reply.status === 204) return new Response(null, { status: 204 });
      return jsonResponse(reply.body, reply.status);
    };

    if (call.path === '/api/v1/auth/refresh') {
      return respond(
        await (options.refresh ?? (() => ({ status: 200, body: makeSession() })))(call),
      );
    }
    if (call.path === '/api/v1/auth/logout') return respond({ status: 204 });

    if (call.path === '/api/v1/users/me/preferences') {
      if (call.method === 'PATCH') {
        if (options.patchPreferences) return respond(await options.patchPreferences(call));
        const update = call.body as { saveConversations?: boolean };
        currentPreferences = {
          ...currentPreferences,
          saveConversations: update.saveConversations ?? currentPreferences.saveConversations,
        };
        return respond({ status: 200, body: currentPreferences });
      }
      return respond(
        await (options.preferences ?? (() => ({ status: 200, body: currentPreferences })))(call),
      );
    }

    if (call.path === '/api/v1/ai/messages' && call.method === 'POST') {
      return respond(
        await (options.send ?? (() => ({ status: 200, body: makeTextResponse('Default reply.') })))(
          call,
        ),
      );
    }

    if (call.path === '/api/v1/ai/conversations') {
      if (call.method === 'DELETE') {
        if (options.clear) return respond(await options.clear(call));
        currentList = makeList([]);
        return respond({ status: 200, body: { deleted: 1 } });
      }
      return respond(await (options.list ?? (() => ({ status: 200, body: currentList })))(call));
    }

    const conversationMatch = /^\/api\/v1\/ai\/conversations\/([^/]+)$/u.exec(call.path);
    if (conversationMatch) {
      const id = decodeURIComponent(conversationMatch[1] ?? '');
      if (call.method === 'DELETE') {
        if (options.remove) return respond(await options.remove({ ...call, path: id }));
        currentList = makeList(currentList.items.filter((item) => item.id !== id));
        return respond({ status: 204 });
      }
      return respond(
        await (
          options.detail ??
          (() => ({
            status: 404,
            body: { error: { code: 'NOT_FOUND', message: 'Conversation was not found.' } },
          }))
        )({ ...call, path: id }),
      );
    }

    return respond({
      status: 404,
      body: { error: { code: 'NOT_FOUND', message: 'No test route.' } },
    });
  });

  vi.stubGlobal('fetch', fetchMock);
  return {
    calls,
    fetchMock,
    setList: (items: readonly ReturnType<typeof makeConversation>[], hasMore = false) => {
      currentList = makeList(items, hasMore);
    },
  };
}

function renderAssistantPage() {
  window.history.pushState({}, '', '/assistant');
  render(<App />);
  return screen.getByRole('main');
}

function callsTo(calls: readonly ApiCall[], path: string, method = 'GET') {
  return calls.filter((call) => call.path === path && call.method === method);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedIsConnected.mockResolvedValue({ isConnected: true });
  mockedIsAllowed.mockResolvedValue({ isAllowed: true });
  mockedGetAddress.mockResolvedValue({ address: TEST_ADDRESS });
  mockedGetNetwork.mockResolvedValue(TESTNET);
  vi.spyOn(Horizon.Server.prototype, 'loadAccount').mockResolvedValue({
    balances: [{ asset_type: 'native', balance: '100.0000000' }],
  } as never);
});

describe('AI Assistant page', () => {
  it('creates and continues saved conversations, renders safe text and a collapsible draft card', async () => {
    let sent = 0;
    const api = mockAssistantApi({
      list: () =>
        sent > 0
          ? { status: 200, body: makeList([makeConversation(CONVERSATION_A, 'Send 10 XLM')]) }
          : { status: 200, body: makeList([]) },
      send: () => {
        sent += 1;
        if (sent === 1) {
          return {
            status: 200,
            body: makeTextResponse('<script>alert("x")</script> Here is information.'),
          };
        }
        return { status: 200, body: makeDraftResponse() };
      },
    });
    const main = renderAssistantPage();

    expect(await within(main).findByText('Start a conversation')).toBeInTheDocument();
    expect(
      within(main).queryByText('Saving is off. This chat is not stored.'),
    ).not.toBeInTheDocument();
    const textarea = await within(main).findByLabelText('Message');
    fireEvent.change(textarea, { target: { value: 'Hello' } });
    fireEvent.click(within(main).getByRole('button', { name: 'Send' }));

    expect(
      await within(main).findByText('<script>alert("x")</script> Here is information.'),
    ).toBeInTheDocument();
    expect(main.querySelector('script')).toBeNull();
    expect(sent).toBe(1);
    const firstSend = callsTo(api.calls, '/api/v1/ai/messages', 'POST')[0];
    expect(firstSend?.body).toEqual({ message: 'Hello' });
    expect(firstSend?.credentials).toBe('omit');
    expect(firstSend?.authorization).toBe('Bearer access-token-1');
    expect((await within(main).findAllByText('Send 10 XLM')).length).toBeGreaterThan(0);

    fireEvent.change(await within(main).findByLabelText('Message'), {
      target: { value: 'Send 10 XLM' },
    });
    fireEvent.click(within(main).getByRole('button', { name: 'Send' }));

    expect(
      await within(main).findByText('I prepared a payment draft for your review.'),
    ).toBeInTheDocument();
    expect(within(main).getAllByText('AI — verify before paying').length).toBeGreaterThanOrEqual(2);
    const secondSend = callsTo(api.calls, '/api/v1/ai/messages', 'POST')[1];
    expect(secondSend?.body).toEqual({ message: 'Send 10 XLM', conversationId: CONVERSATION_A });
    expect(secondSend?.body).not.toHaveProperty('ephemeralHistory');

    const draftToggle = within(main).getByRole('button', { name: /Payment draft/ });
    expect(draftToggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(draftToggle);
    expect(draftToggle).toHaveAttribute('aria-expanded', 'true');
    expect(within(main).getByText('Invoice 42')).toBeInTheDocument();
    expect(within(main).getByText('Default limits apply.')).toBeInTheDocument();
    expect(within(main).getByRole('link', { name: 'Review payment' })).toHaveAttribute(
      'href',
      '/send',
    );
    expect(api.calls.some((call) => call.path.startsWith('/api/v1/payments'))).toBe(false);
    expect(mockedSignTransaction).not.toHaveBeenCalled();
  });

  it('loads the latest page, loads older messages and switches conversations', async () => {
    const conversationA = makeConversation(CONVERSATION_A, 'Conversation A');
    const conversationB = makeConversation(CONVERSATION_B, 'Conversation B');
    const pageCalls: string[] = [];
    mockAssistantApi({
      list: () => ({ status: 200, body: makeList([conversationA, conversationB]) }),
      detail: (call) => {
        if (call.path === CONVERSATION_B) {
          return {
            status: 200,
            body: makeDetail(conversationB, [
              makeMessageRecord(MESSAGE_ID_2, 'USER', 'Message from B'),
            ]),
          };
        }
        const page = call.search.get('page') ?? '1';
        pageCalls.push(page);
        if (page === '2') {
          return {
            status: 200,
            body: makeDetail(
              conversationA,
              [makeMessageRecord(MESSAGE_ID, 'USER', 'Latest message from A')],
              { page: 2, total: 150, totalPages: 2, hasMore: false },
            ),
          };
        }
        return {
          status: 200,
          body: makeDetail(
            conversationA,
            [
              makeMessageRecord(MESSAGE_ID, 'USER', 'Latest message from A'),
              makeMessageRecord(MESSAGE_ID_2, 'USER', 'Old message from A'),
            ],
            { page: 1, total: 150, totalPages: 2, hasMore: true },
          ),
        };
      },
    });
    const main = renderAssistantPage();

    fireEvent.click(await within(main).findByRole('button', { name: /^Conversation A/ }));
    expect(await within(main).findByText('Latest message from A')).toBeInTheDocument();
    expect(pageCalls.slice(0, 2)).toEqual(['1', '2']);

    fireEvent.click(within(main).getByRole('button', { name: 'Load earlier messages' }));
    expect(await within(main).findByText('Old message from A')).toBeInTheDocument();
    expect(within(main).getByText('Latest message from A')).toBeInTheDocument();
    expect(pageCalls).toEqual(['1', '2', '1']);

    fireEvent.click(within(main).getByRole('button', { name: /^Conversation B/ }));
    expect(await within(main).findByText('Message from B')).toBeInTheDocument();
    expect(within(main).queryByText('Latest message from A')).not.toBeInTheDocument();
  });

  it('ignores a stale conversation response after the user switches chats', async () => {
    const conversationA = makeConversation(CONVERSATION_A, 'Conversation A');
    const conversationB = makeConversation(CONVERSATION_B, 'Conversation B');
    let resolveA: ((reply: ApiReply) => void) | null = null;
    let resolveB: ((reply: ApiReply) => void) | null = null;
    mockAssistantApi({
      list: () => ({ status: 200, body: makeList([conversationA, conversationB]) }),
      detail: (call) =>
        call.path === CONVERSATION_A
          ? new Promise<ApiReply>((resolve) => {
              resolveA = resolve;
            })
          : new Promise<ApiReply>((resolve) => {
              resolveB = resolve;
            }),
    });

    const main = renderAssistantPage();
    fireEvent.click(await within(main).findByRole('button', { name: /^Conversation A/ }));
    fireEvent.click(within(main).getByRole('button', { name: /^Conversation B/ }));

    await act(async () => {
      resolveB?.({
        status: 200,
        body: makeDetail(conversationB, [makeMessageRecord(MESSAGE_ID_2, 'USER', 'Reply from B')]),
      });
    });
    expect(await within(main).findByText('Reply from B')).toBeInTheDocument();

    await act(async () => {
      resolveA?.({
        status: 200,
        body: makeDetail(conversationA, [
          makeMessageRecord(MESSAGE_ID, 'USER', 'Stale reply from A'),
        ]),
      });
    });
    expect(within(main).getByText('Reply from B')).toBeInTheDocument();
    expect(within(main).queryByText('Stale reply from A')).not.toBeInTheDocument();
  });

  it('runs stateless chat when saving is off and never sends secret history', async () => {
    let sendCount = 0;
    const api = mockAssistantApi({
      saveConversations: false,
      list: () => {
        throw new Error('Conversation list must not load when saving is off.');
      },
      send: (call) => {
        sendCount += 1;
        const body = call.body as { message: string };
        if (body.message.includes('secret')) {
          return { status: 200, body: makeSecretResponse() };
        }
        return {
          status: 200,
          body: makeTextResponse(`Reply ${sendCount}`, null, null),
        };
      },
    });
    const main = renderAssistantPage();

    expect(
      await within(main).findByText('Saving is off. This chat is not stored.'),
    ).toBeInTheDocument();
    expect(within(main).getByText('Conversation list is disabled')).toBeInTheDocument();
    const textarea = await within(main).findByLabelText('Message');

    fireEvent.change(textarea, { target: { value: 'First message' } });
    fireEvent.click(within(main).getByRole('button', { name: 'Send' }));
    expect(await within(main).findByText('Reply 1')).toBeInTheDocument();

    fireEvent.change(within(main).getByLabelText('Message'), {
      target: { value: 'Second message' },
    });
    fireEvent.click(within(main).getByRole('button', { name: 'Send' }));
    expect(await within(main).findByText('Reply 2')).toBeInTheDocument();

    fireEvent.change(within(main).getByLabelText('Message'), {
      target: { value: 'my secret key' },
    });
    fireEvent.click(within(main).getByRole('button', { name: 'Send' }));
    expect(await within(main).findByText('Secret information blocked')).toBeInTheDocument();

    fireEvent.change(within(main).getByLabelText('Message'), {
      target: { value: 'After refusal' },
    });
    fireEvent.click(within(main).getByRole('button', { name: 'Send' }));
    expect(await within(main).findByText('Reply 4')).toBeInTheDocument();

    const sendCalls = callsTo(api.calls, '/api/v1/ai/messages', 'POST');
    expect(sendCalls).toHaveLength(4);
    expect(sendCalls[0]?.body).toEqual({ message: 'First message' });
    expect(sendCalls[1]?.body).toEqual({
      message: 'Second message',
      ephemeralHistory: [
        { role: 'USER', content: 'First message' },
        { role: 'ASSISTANT', content: 'Reply 1' },
      ],
    });
    const afterSecret = sendCalls[3]?.body as {
      ephemeralHistory?: { content: string }[];
    };
    expect(afterSecret.ephemeralHistory).toHaveLength(4);
    expect(afterSecret.ephemeralHistory?.some((item) => item.content.includes('secret'))).toBe(
      false,
    );
    expect(callsTo(api.calls, '/api/v1/ai/conversations', 'GET')).toHaveLength(0);
    const localValues = Array.from({ length: window.localStorage.length }, (_, index) =>
      window.localStorage.getItem(window.localStorage.key(index) ?? ''),
    );
    const sessionValues = Array.from({ length: window.sessionStorage.length }, (_, index) =>
      window.sessionStorage.getItem(window.sessionStorage.key(index) ?? ''),
    );
    expect(JSON.stringify(localValues)).not.toContain('First message');
    expect(JSON.stringify(sessionValues)).not.toContain('First message');
    expect(window.location.href).not.toContain('First message');
  });

  it('shows secret refusal without saving in saved mode', async () => {
    const api = mockAssistantApi({
      send: () => ({ status: 200, body: makeSecretResponse() }),
    });
    const main = renderAssistantPage();
    const textarea = await within(main).findByLabelText('Message');
    fireEvent.change(textarea, { target: { value: 'my recovery phrase' } });
    fireEvent.click(within(main).getByRole('button', { name: 'Send' }));

    expect(await within(main).findByText('Secret information blocked')).toBeInTheDocument();
    expect(
      within(main).getByText(
        'Do not share private keys, recovery phrases or passwords. This message was not saved.',
      ),
    ).toBeInTheDocument();
    expect(callsTo(api.calls, '/api/v1/ai/conversations', 'GET')).toHaveLength(1);
  });

  it('starts a new chat from saved history and omits the old conversationId', async () => {
    const conversation = makeConversation(CONVERSATION_A, 'Saved conversation A');
    const api = mockAssistantApi({
      list: () => ({ status: 200, body: makeList([conversation]) }),
      detail: () => ({
        status: 200,
        body: makeDetail(conversation, [
          makeMessageRecord(MESSAGE_ID, 'USER', 'Earlier question'),
          makeMessageRecord(MESSAGE_ID_2, 'ASSISTANT', 'Earlier answer', {
            type: 'TEXT',
            text: 'Earlier answer',
          }),
        ]),
      }),
      send: () => ({ status: 200, body: makeTextResponse('Fresh reply', CONVERSATION_B) }),
    });
    const main = renderAssistantPage();

    fireEvent.click(await within(main).findByRole('button', { name: /^Saved conversation A/ }));
    expect(await within(main).findByText('Earlier answer')).toBeInTheDocument();

    fireEvent.click(within(main).getAllByRole('button', { name: 'New chat' })[0]!);
    expect(await within(main).findByText('Start a conversation')).toBeInTheDocument();
    expect(within(main).queryByText('Earlier answer')).not.toBeInTheDocument();

    const textarea = within(main).getByLabelText('Message');
    fireEvent.change(textarea, { target: { value: 'Fresh question' } });
    fireEvent.click(within(main).getByRole('button', { name: 'Send' }));
    expect(await within(main).findByText('Fresh reply')).toBeInTheDocument();
    const sendCalls = callsTo(api.calls, '/api/v1/ai/messages', 'POST');
    expect(sendCalls.at(-1)?.body).toEqual({ message: 'Fresh question' });
  });

  it('restores saved conversation history after a page refresh', async () => {
    const conversation = makeConversation(CONVERSATION_A, 'Saved on server');
    const api = mockAssistantApi({
      list: () => ({ status: 200, body: makeList([conversation]) }),
      detail: () => ({
        status: 200,
        body: makeDetail(conversation, [
          makeMessageRecord(MESSAGE_ID, 'USER', 'Persisted question'),
          makeMessageRecord(MESSAGE_ID_2, 'ASSISTANT', 'Persisted answer', {
            type: 'TEXT',
            text: 'Persisted answer',
          }),
        ]),
      }),
    });
    let main = renderAssistantPage();
    expect(
      await within(main).findByRole('button', { name: /^Saved on server/ }),
    ).toBeInTheDocument();

    cleanup();
    main = renderAssistantPage();
    fireEvent.click(await within(main).findByRole('button', { name: /^Saved on server/ }));
    expect(await within(main).findByText('Persisted answer')).toBeInTheDocument();
    expect(
      callsTo(api.calls, `/api/v1/ai/conversations/${CONVERSATION_A}`, 'GET').length,
    ).toBeGreaterThan(0);
  });

  it('confirms deletion and clear all with exact UA-002 wording', async () => {
    const conversationA = makeConversation(CONVERSATION_A, 'Conversation A');
    const conversationB = makeConversation(CONVERSATION_B, 'Conversation B');
    let items = [conversationA, conversationB];
    const api = mockAssistantApi({
      list: () => ({ status: 200, body: makeList(items) }),
      remove: (call) => {
        items = items.filter((item) => item.id !== call.path);
        return { status: 204 };
      },
      clear: () => {
        items = [];
        return { status: 200, body: { deleted: 2 } };
      },
    });
    const main = renderAssistantPage();

    fireEvent.click(
      await within(main).findByRole('button', { name: 'Delete conversation: Conversation A' }),
    );
    let dialog = await screen.findByRole('dialog', { name: 'Delete this conversation?' });
    expect(within(dialog).getByText(UA_002_TEXT)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(
      screen.queryByRole('dialog', { name: 'Delete this conversation?' }),
    ).not.toBeInTheDocument();
    expect(callsTo(api.calls, `/api/v1/ai/conversations/${CONVERSATION_A}`, 'DELETE')).toHaveLength(
      0,
    );

    fireEvent.click(
      within(main).getByRole('button', { name: 'Delete conversation: Conversation A' }),
    );
    dialog = await screen.findByRole('dialog', { name: 'Delete this conversation?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete conversation' }));

    await waitFor(() =>
      expect(
        callsTo(api.calls, `/api/v1/ai/conversations/${CONVERSATION_A}`, 'DELETE'),
      ).toHaveLength(1),
    );
    expect(await screen.findByText('Conversation deleted')).toBeInTheDocument();
    await waitFor(() =>
      expect(
        within(main).queryByRole('button', { name: /^Conversation A/ }),
      ).not.toBeInTheDocument(),
    );

    fireEvent.click(within(main).getByRole('button', { name: 'Clear all' }));
    dialog = await screen.findByRole('dialog', { name: 'Clear all conversations?' });
    expect(within(dialog).getByText(UA_002_TEXT)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear all' }));

    await waitFor(() =>
      expect(callsTo(api.calls, '/api/v1/ai/conversations', 'DELETE')).toHaveLength(1),
    );
    expect(await screen.findByText('All conversations cleared')).toBeInTheDocument();
    expect(await within(main).findByText('No saved conversations')).toBeInTheDocument();
  });

  it('fails closed when preferences cannot load and retries safely', async () => {
    let attempts = 0;
    mockAssistantApi({
      preferences: () => {
        attempts += 1;
        return attempts === 1
          ? {
              status: 503,
              body: {
                error: {
                  code: 'DATABASE_UNAVAILABLE',
                  message: 'User preferences are temporarily unavailable.',
                },
              },
            }
          : { status: 200, body: makePreferences(true) };
      },
    });
    const main = renderAssistantPage();

    expect(await within(main).findByText('Chat preferences are unavailable')).toBeInTheDocument();
    expect(within(main).queryByLabelText('Message')).not.toBeInTheDocument();
    fireEvent.click(within(main).getByRole('button', { name: 'Try again' }));
    expect(await within(main).findByLabelText('Message')).toBeInTheDocument();
    expect(attempts).toBe(2);
  });

  it.each([
    [
      'AI_UNAVAILABLE',
      503,
      'The AI Assistant is temporarily unavailable. Your message was not sent.',
    ],
    [
      'RATE_LIMIT_UNAVAILABLE',
      503,
      'The AI Assistant cannot check rate limits right now. Try again later.',
    ],
    [
      'DATABASE_UNAVAILABLE',
      503,
      'Conversation storage is temporarily unavailable. Your message was not sent.',
    ],
    ['AI_RATE_LIMITED', 429, 'You have reached the AI message limit. Wait a moment and try again.'],
  ])('shows a safe error for %s and does not retry automatically', async (code, status, body) => {
    const api = mockAssistantApi({
      send: () => ({ status, body: { error: { code, message: 'Safe server message.' } } }),
    });
    const main = renderAssistantPage();
    fireEvent.change(await within(main).findByLabelText('Message'), { target: { value: 'Hello' } });
    fireEvent.click(within(main).getByRole('button', { name: 'Send' }));

    expect(await within(main).findByText(body)).toBeInTheDocument();
    expect(callsTo(api.calls, '/api/v1/ai/messages', 'POST')).toHaveLength(1);
    expect(within(main).getByLabelText('Message')).toHaveValue('Hello');
  });

  it('shows manual retry guidance after uncertain failures and allows a manual retry', async () => {
    let attempts = 0;
    mockAssistantApi({
      send: () => {
        attempts += 1;
        if (attempts === 1) {
          return {
            status: 200,
            body: { invalid: true },
          };
        }
        return { status: 200, body: makeTextResponse('Manual retry reply') };
      },
    });
    const main = renderAssistantPage();
    fireEvent.change(await within(main).findByLabelText('Message'), { target: { value: 'Hello' } });
    fireEvent.click(within(main).getByRole('button', { name: 'Send' }));

    expect(
      await within(main).findByText(
        'The AI service returned an unexpected response. Check your history before you retry.',
      ),
    ).toBeInTheDocument();
    expect(attempts).toBe(1);
    expect(within(main).getByLabelText('Message')).toHaveValue('Hello');

    fireEvent.click(within(main).getByRole('button', { name: 'Send' }));
    expect(await within(main).findByText('Manual retry reply')).toBeInTheDocument();
    expect(attempts).toBe(2);
  });

  it('handles keyboard send, Shift+Enter newlines and validates overlong messages', async () => {
    const user = userEvent.setup();
    const api = mockAssistantApi();
    const main = renderAssistantPage();
    const textarea = await within(main).findByLabelText('Message');

    fireEvent.change(textarea, { target: { value: 'a'.repeat(2001) } });
    await user.click(within(main).getByRole('button', { name: 'Send' }));
    expect(
      await within(main).findByText('Enter a message up to 2,000 characters.'),
    ).toBeInTheDocument();
    expect(callsTo(api.calls, '/api/v1/ai/messages', 'POST')).toHaveLength(0);

    await user.clear(textarea);
    await user.type(textarea, 'Line one{shift>}{enter}{/shift}Line two');
    expect(textarea).toHaveValue('Line one\nLine two');
    expect(callsTo(api.calls, '/api/v1/ai/messages', 'POST')).toHaveLength(0);

    await user.type(textarea, '{enter}');
    await waitFor(() => expect(callsTo(api.calls, '/api/v1/ai/messages', 'POST')).toHaveLength(1));
    expect(callsTo(api.calls, '/api/v1/ai/messages', 'POST')[0]?.body).toEqual({
      message: 'Line one\nLine two',
    });
  });

  it('expires the session on 401 and returns to the sign-in gate', async () => {
    let sendAttempts = 0;
    mockAssistantApi({
      send: () => {
        sendAttempts += 1;
        return {
          status: 401,
          body: { error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' } },
        };
      },
    });
    const main = renderAssistantPage();
    fireEvent.change(await within(main).findByLabelText('Message'), { target: { value: 'Hello' } });
    fireEvent.click(within(main).getByRole('button', { name: 'Send' }));

    expect(await within(main).findByText('Sign in to use the AI Assistant')).toBeInTheDocument();
    expect(useWalletStore.getState().authStatus).not.toBe('authenticated');
    expect(
      await screen.findByText('Session expired. Sign in again to continue.'),
    ).toBeInTheDocument();
    expect(sendAttempts).toBe(1);
  });
});
