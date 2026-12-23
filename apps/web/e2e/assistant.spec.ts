import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectNoHorizontalOverflow, expectNoSeriousA11y, screenshotPath } from './helpers';

const TESTNET_ADDRESS = 'GB3KJPLFUYN5VL6R3GU3EGCGVCKFDSD7BEDX42HWG5BWFKB3KQGJJRMA';
const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
const CONVERSATION_A = '22222222-2222-4222-8222-222222222222';
const CONVERSATION_B = '33333333-3333-4333-8333-333333333333';
const MESSAGE_ID = '44444444-4444-4444-8444-444444444444';
const UA_002_TEXT =
  'This conversation is removed from active storage. On-chain transactions and payment records are not deleted. Backup copies may remain until the backup retention period ends.';

async function installFakeFreighter(page: Page): Promise<void> {
  await page.addInitScript(
    (options) => {
      let allowed = true;
      let signRequests = 0;
      (window as unknown as { __fakeWallet: { signRequests: () => number } }).__fakeWallet = {
        signRequests: () => signRequests,
      };
      window.addEventListener('message', (event) => {
        const data = event.data as {
          source?: string;
          type?: string;
          messageId?: number;
        } | null;
        if (event.source !== window || data?.source !== 'FREIGHTER_EXTERNAL_MSG_REQUEST') {
          return;
        }
        const respond = (payload: Record<string, unknown>) => {
          window.postMessage(
            {
              source: 'FREIGHTER_EXTERNAL_MSG_RESPONSE',
              messagedId: data.messageId,
              ...payload,
            },
            window.location.origin,
          );
        };
        switch (data.type) {
          case 'REQUEST_CONNECTION_STATUS':
            respond({ isConnected: true });
            break;
          case 'REQUEST_ALLOWED_STATUS':
            respond({ isAllowed: allowed });
            break;
          case 'REQUEST_PUBLIC_KEY':
            respond({ publicKey: allowed ? options.address : '' });
            break;
          case 'REQUEST_ACCESS':
            allowed = true;
            respond({ publicKey: options.address });
            break;
          case 'REQUEST_NETWORK_DETAILS':
            respond({
              networkDetails: {
                network: 'TESTNET',
                networkName: 'TESTNET',
                networkUrl: 'https://horizon-testnet.stellar.org',
                networkPassphrase: options.networkPassphrase,
              },
            });
            break;
          case 'SUBMIT_TRANSACTION':
            signRequests += 1;
            respond({ signedTransaction: '', signerAddress: '', apiError: { code: -4 } });
            break;
          case 'DISCONNECT':
            allowed = false;
            respond({});
            break;
          default:
            break;
        }
      });
    },
    { address: TESTNET_ADDRESS, networkPassphrase: TESTNET_PASSPHRASE },
  );
}

function makePreferences(saveConversations: boolean) {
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

function makeList(items: readonly ReturnType<typeof makeConversation>[]) {
  return {
    items,
    total: items.length,
    page: 1,
    limit: 20,
    totalPages: 1,
    hasMore: false,
  };
}

function makeMessageRecord(id: string, role: 'USER' | 'ASSISTANT', content: string) {
  return {
    id,
    role,
    content,
    structured: null,
    createdAt: '2026-12-19T10:00:00.000Z',
  };
}

function makeTextResponse(content: string, conversationId: string | null, id: string | null) {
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

function makeDraftResponse(conversationId: string) {
  const content = 'I prepared a payment draft for your review.';
  return {
    conversationId,
    message: {
      id: MESSAGE_ID,
      role: 'ASSISTANT',
      content,
      createdAt: '2026-12-19T10:00:02.000Z',
    },
    result: {
      type: 'PAYMENT_DRAFT',
      status: 'DRAFT',
      draft: {
        recipientType: 'ADDRESS',
        recipientAddress: 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H',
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

interface AiCall {
  readonly path: string;
  readonly method: string;
  readonly body: unknown;
}

interface MockOptions {
  readonly saveConversations?: boolean;
  readonly conversations?: ReturnType<typeof makeConversation>[];
  readonly onMessage?: (body: Record<string, unknown>) => { status: number; body: unknown };
}

async function mockApi(page: Page, options: MockOptions = {}) {
  const calls: AiCall[] = [];
  let saving = options.saveConversations ?? true;
  let items = [...(options.conversations ?? [])];
  const messageLog: Record<string, unknown>[] = [];

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const origin = request.headers()['origin'] ?? 'http://127.0.0.1:4173';
    const corsHeaders = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
      Vary: 'Origin',
    };
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: corsHeaders });
      return;
    }
    const url = new URL(request.url());
    const body = request.postData() === null ? undefined : request.postDataJSON();
    const call: AiCall = {
      path: url.pathname,
      method: request.method(),
      body,
    };
    calls.push(call);

    const json = async (status: number, payload: unknown) => {
      await route.fulfill({
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    };
    const empty = async (status: number) => {
      await route.fulfill({ status, headers: corsHeaders });
    };

    if (url.pathname.endsWith('/auth/refresh')) {
      await json(200, {
        accessToken: 'e2e-access-token',
        expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
        sessionExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        user: {
          id: '11111111-1111-4111-8111-111111111111',
          walletAddress: TESTNET_ADDRESS,
          network: 'testnet',
          createdAt: '2026-12-18T00:00:00.000Z',
        },
      });
      return;
    }
    if (url.pathname.endsWith('/auth/logout')) {
      await empty(204);
      return;
    }
    if (url.pathname === '/api/v1/users/me/preferences') {
      if (call.method === 'PATCH') {
        const updates = body as { saveConversations?: boolean };
        saving = updates.saveConversations ?? saving;
        await json(200, makePreferences(saving));
        return;
      }
      await json(200, makePreferences(saving));
      return;
    }
    if (url.pathname === '/api/v1/ai/messages' && call.method === 'POST') {
      const messageBody = (body ?? {}) as Record<string, unknown>;
      messageLog.push(messageBody);
      const reply = options.onMessage
        ? options.onMessage(messageBody)
        : { status: 200, body: makeTextResponse('Default reply', null, null) };
      await json(reply.status, reply.body);
      return;
    }
    if (url.pathname === '/api/v1/ai/conversations') {
      if (call.method === 'DELETE') {
        const deleted = items.length;
        items = [];
        await json(200, { deleted });
        return;
      }
      await json(200, makeList(items));
      return;
    }
    const detailMatch = /^\/api\/v1\/ai\/conversations\/([^/]+)$/u.exec(url.pathname);
    if (detailMatch) {
      const id = decodeURIComponent(detailMatch[1] ?? '');
      if (call.method === 'DELETE') {
        items = items.filter((item) => item.id !== id);
        await empty(204);
        return;
      }
      const conversation = items.find((item) => item.id === id);
      if (!conversation) {
        await json(404, { error: { code: 'NOT_FOUND', message: 'Conversation was not found.' } });
        return;
      }
      const messages =
        id === CONVERSATION_A
          ? [makeMessageRecord(MESSAGE_ID, 'USER', 'Hello from saved history')]
          : [makeMessageRecord(MESSAGE_ID, 'USER', 'Message from conversation B')];
      await json(200, {
        conversation,
        messages,
        total: messages.length,
        page: 1,
        limit: 100,
        totalPages: 1,
        hasMore: false,
      });
      return;
    }
    await json(404, { error: { code: 'NOT_FOUND', message: 'No test route.' } });
  });

  await page.route('https://horizon-testnet.stellar.org/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    const body =
      pathname === '/ledgers'
        ? { _embedded: { records: [{ base_reserve_in_stroops: 5_000_000 }] } }
        : {
            subentry_count: 0,
            num_sponsoring: 0,
            num_sponsored: 0,
            balances: [
              {
                asset_type: 'native',
                balance: '100.0000000',
                selling_liabilities: '0.0000000',
              },
            ],
          };
    await route.fulfill({
      status: 200,
      headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  });

  return { calls, messageLog };
}

test.describe('AI Assistant page', () => {
  test('loads saved history, renders a safe draft card, and confirms deletion', async ({
    page,
  }, testInfo) => {
    await installFakeFreighter(page);
    const api = await mockApi(page, {
      conversations: [
        makeConversation(CONVERSATION_A, 'Saved conversation A'),
        makeConversation(CONVERSATION_B, 'Saved conversation B'),
      ],
      onMessage: () => ({ status: 200, body: makeDraftResponse(CONVERSATION_A) }),
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/assistant');
    await expect(page.getByRole('heading', { level: 1, name: 'AI Assistant' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Saved conversation A/ })).toBeVisible();

    await page.getByRole('button', { name: /^Saved conversation A/ }).click();
    await expect(page.getByText('Hello from saved history')).toBeVisible();

    await page.getByRole('textbox', { name: 'Message' }).fill('Send 10 XLM');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('I prepared a payment draft for your review.')).toBeVisible();
    await expect(page.getByText('AI — verify before paying').first()).toBeVisible();

    await expect(page.getByText('Invoice 42')).toBeVisible();
    await expect(page.getByText('Default limits apply.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm and sign in Freighter' })).toBeVisible();
    expect(api.calls.some((call) => call.path.startsWith('/api/v1/payments'))).toBe(false);
    expect(
      await page.evaluate(() =>
        (
          window as unknown as { __fakeWallet: { signRequests: () => number } }
        ).__fakeWallet.signRequests(),
      ),
    ).toBe(0);

    await expectNoHorizontalOverflow(page);
    await expectNoSeriousA11y(page, 'assistant saved light');
    await page.screenshot({
      path: screenshotPath(testInfo, 'assistant-saved.png'),
      fullPage: true,
    });

    await page.getByRole('button', { name: 'Delete conversation: Saved conversation B' }).click();
    let dialog = page.getByRole('dialog', { name: 'Delete this conversation?' });
    await expect(dialog.getByText(UA_002_TEXT)).toBeVisible();
    await dialog.getByRole('button', { name: 'Delete conversation' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: /^Saved conversation B/ })).toHaveCount(0);

    await page.getByRole('button', { name: 'Clear all' }).click();
    dialog = page.getByRole('dialog', { name: 'Clear all conversations?' });
    await expect(dialog.getByText(UA_002_TEXT)).toBeVisible();
    await dialog.getByRole('button', { name: 'Clear all' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('No saved conversations')).toBeVisible();
  });

  test('runs stateless chat on mobile, disables the conversation list and omits secret history', async ({
    page,
  }, testInfo) => {
    await installFakeFreighter(page);
    let replyCount = 0;
    const api = await mockApi(page, {
      saveConversations: false,
      onMessage: (body) => {
        replyCount += 1;
        if (String(body.message).includes('secret')) {
          return {
            status: 200,
            body: {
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
            },
          };
        }
        return {
          status: 200,
          body: makeTextResponse(`Reply ${replyCount}`, null, null),
        };
      },
    });

    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/assistant');
    await expect(page.getByText('Saving is off. This chat is not stored.')).toBeVisible();
    await expect(page.locator('.assistant-sidebar')).toBeHidden();

    await page.getByRole('button', { name: 'Open conversations' }).click();
    const drawer = page.getByRole('dialog', { name: 'Conversations' });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText('Conversation list is disabled')).toBeVisible();
    await drawer.getByRole('button', { name: 'Close conversations' }).click();
    await expect(drawer).toBeHidden();

    await page.getByRole('textbox', { name: 'Message' }).fill('First question');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('Reply 1')).toBeVisible();

    await page.getByRole('textbox', { name: 'Message' }).fill('Second question');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('Reply 2')).toBeVisible();

    await page.getByRole('textbox', { name: 'Message' }).fill('my secret key');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('Secret information blocked')).toBeVisible();

    await page.getByRole('textbox', { name: 'Message' }).fill('After refusal');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('Reply 4')).toBeVisible();

    expect(api.messageLog[0]).toEqual({ message: 'First question' });
    expect(api.messageLog[1]).toEqual({
      message: 'Second question',
      ephemeralHistory: [
        { role: 'USER', content: 'First question' },
        { role: 'ASSISTANT', content: 'Reply 1' },
      ],
    });
    const lastHistory = (api.messageLog[3]?.ephemeralHistory ?? []) as { content: string }[];
    expect(lastHistory).toHaveLength(4);
    expect(lastHistory.some((item) => item.content.includes('secret'))).toBe(false);
    expect(
      api.calls.some((call) => call.path === '/api/v1/ai/conversations' && call.method === 'GET'),
    ).toBe(false);

    await expectNoHorizontalOverflow(page);
    await expectNoSeriousA11y(page, 'assistant stateless mobile light');
    await page.screenshot({
      path: screenshotPath(testInfo, 'assistant-stateless-mobile.png'),
      fullPage: true,
    });
  });

  test('stays responsive and accessible at 320, 768 and 1440 in light and dark themes', async ({
    page,
  }) => {
    await installFakeFreighter(page);
    await mockApi(page, { saveConversations: false });

    for (const width of [320, 768, 1440] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/assistant');
      await expect(page.getByText('Saving is off. This chat is not stored.')).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }

    for (const theme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto('/assistant');
      await page.evaluate((value) => localStorage.setItem('orbitpay.theme', value), theme);
      await page.reload();
      await expect(page.getByText('Saving is off. This chat is not stored.')).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expectNoSeriousA11y(page, `assistant stateless ${theme}`);
    }
  });
});
