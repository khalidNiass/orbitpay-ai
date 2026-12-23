import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectNoHorizontalOverflow, expectNoSeriousA11y, screenshotPath } from './helpers';

const TESTNET_ADDRESS = 'GB3KJPLFUYN5VL6R3GU3EGCGVCKFDSD7BEDX42HWG5BWFKB3KQGJJRMA';
const RECIPIENT_ADDRESS = 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H';
const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
const TX_HASH = 'c'.repeat(64);
const MESSAGE_ID = '44444444-4444-4444-8444-444444444444';
const CONVERSATION_A = '22222222-2222-4222-8222-222222222222';

async function installFakeFreighter(page: Page): Promise<void> {
  await page.addInitScript(
    (options) => {
      let allowed = true;
      let signRequests = 0;
      (window as unknown as { __fakeWallet: { signRequests: () => number } }).__fakeWallet = {
        signRequests: () => signRequests,
      };
      window.addEventListener('message', (event) => {
        const data = event.data as { source?: string; type?: string; messageId?: number } | null;
        if (event.source !== window || data?.source !== 'FREIGHTER_EXTERNAL_MSG_REQUEST') return;
        const respond = (payload: Record<string, unknown>) => {
          window.postMessage(
            { source: 'FREIGHTER_EXTERNAL_MSG_RESPONSE', messagedId: data.messageId, ...payload },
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
            respond({ signedTransaction: 'signed-xdr', signerAddress: options.address });
            break;
          default:
            break;
        }
      });
    },
    { address: TESTNET_ADDRESS, networkPassphrase: TESTNET_PASSPHRASE },
  );
}

function futureIso(offsetMs = 5 * 60 * 1000): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

function normalizeAmount(value: string): string {
  const trimmed = value.trim();
  const match = /^(\d+)(?:\.(\d{0,7}))?$/u.exec(trimmed);
  if (!match) return '0.0000000';
  const fraction = ((match[2] ?? '') + '0000000').slice(0, 7);
  return `${BigInt(match[1] ?? '0')}.${fraction}`;
}

function intentBase(overrides: Record<string, unknown> = {}) {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    status: 'PREPARED',
    network: 'testnet',
    sourceAddress: TESTNET_ADDRESS,
    recipientAddress: RECIPIENT_ADDRESS,
    assetCode: 'XLM',
    assetIssuer: null,
    amount: '10.0000000',
    feeStroops: 100,
    feeXlm: '0.0000100',
    totalDebit: '10.0000100 XLM',
    sequence: null,
    createdAt: '2026-12-18T00:00:00.000Z',
    expiresAt: futureIso(),
    authorizationExpiresAt: null,
    txMaxTime: null,
    txHash: null,
    failureReason: null,
    warnings: [
      { code: 'DEFAULT_LIMIT_APPLIED', severity: 'INFO', message: 'Default limits apply.' },
    ],
    explorerUrl: null,
    verifiedLedger: null,
    ...overrides,
  };
}

test.describe('Assistant in-chat payment', () => {
  test('complete flow succeeds', async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    await installFakeFreighter(page);

    // AI + auth mock
    await page.route('**/api/v1/**', async (route) => {
      const request = route.request();
      const origin = request.headers()['origin'] ?? 'http://127.0.0.1:4173';
      const corsHeaders = {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept, Idempotency-Key',
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
        Vary: 'Origin',
      };
      if (request.method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }
      const url = new URL(request.url());
      const body = request.postData() === null ? undefined : request.postDataJSON();
      const json = async (status: number, payload: unknown) => {
        await route.fulfill({
          status,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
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
      if (url.pathname === '/api/v1/users/me/preferences') {
        await json(200, {
          theme: 'SYSTEM',
          language: 'en',
          fiatCurrency: null,
          saveConversations: true,
          analyticsOptIn: false,
          notifications: null,
        });
        return;
      }
      if (url.pathname === '/api/v1/ai/messages' && request.method() === 'POST') {
        await json(200, {
          conversationId: CONVERSATION_A,
          message: {
            id: MESSAGE_ID,
            role: 'ASSISTANT',
            content: 'I prepared a payment draft for your review.',
            createdAt: '2026-12-19T10:00:02.000Z',
          },
          result: {
            type: 'PAYMENT_DRAFT',
            status: 'DRAFT',
            draft: {
              recipientType: 'ADDRESS',
              recipientAddress: RECIPIENT_ADDRESS,
              contactId: null,
              recipientName: null,
              assetCode: 'XLM',
              assetIssuer: null,
              amount: '10',
              memo: 'Invoice 42',
              missingFields: [],
              warnings: [
                {
                  code: 'DEFAULT_LIMIT_APPLIED',
                  severity: 'INFO',
                  message: 'Default limits apply.',
                },
              ],
            },
          },
        });
        return;
      }
      // payments
      if (url.pathname === '/api/v1/payments/intents' && request.method() === 'POST') {
        const b = (body ?? {}) as { recipient?: string; amount?: string };
        await json(201, {
          intent: intentBase({
            recipientAddress: b.recipient ?? RECIPIENT_ADDRESS,
            amount: normalizeAmount(b.amount ?? '10'),
          }),
          limits: {
            maxPerTransaction: '100.0000000',
            dailyLimit: '500.0000000',
            remainingToday: '500.0000000',
          },
          expiresAt: futureIso(),
        });
        return;
      }
      if (url.pathname.endsWith('/authorize')) {
        const time = futureIso();
        await json(200, {
          authorizationExpiresAt: time,
          txMaxTime: time,
          networkPassphrase: TESTNET_PASSPHRASE,
          baseFeeStroops: 100,
          sequence: '1',
          intent: intentBase({
            status: 'AWAITING_APPROVAL',
            sequence: '1',
            authorizationExpiresAt: time,
            txMaxTime: time,
          }),
        });
        return;
      }
      if (url.pathname.endsWith('/signed')) {
        await json(200, {
          intent: intentBase({
            status: 'SIGNED',
            txHash: TX_HASH,
            txMaxTime: futureIso(),
            explorerUrl: `https://stellar.expert/explorer/testnet/tx/${TX_HASH}`,
          }),
        });
        return;
      }
      if (url.pathname.endsWith('/submitted')) {
        await json(200, {
          status: 'SUCCESSFUL',
          txHash: TX_HASH,
          ledger: 999,
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${TX_HASH}`,
          intent: intentBase({
            status: 'SUCCESSFUL',
            txHash: TX_HASH,
            explorerUrl: `https://stellar.expert/explorer/testnet/tx/${TX_HASH}`,
            verifiedLedger: 999,
          }),
        });
        return;
      }
      if (url.pathname.endsWith('/reject')) {
        await json(200, { intent: intentBase({ status: 'REJECTED_BY_USER' }) });
        return;
      }
      if (url.pathname.endsWith('/verify')) {
        await json(200, {
          status: 'SUCCESSFUL',
          txHash: TX_HASH,
          ledger: 999,
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${TX_HASH}`,
          intent: intentBase({
            status: 'SUCCESSFUL',
            txHash: TX_HASH,
            explorerUrl: `https://stellar.expert/explorer/testnet/tx/${TX_HASH}`,
            verifiedLedger: 999,
          }),
        });
        return;
      }
      await json(404, { error: { code: 'NOT_FOUND', message: 'No test route.' } });
    });

    await page.route('https://horizon-testnet.stellar.org/**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/transactions' && route.request().method() === 'POST') {
        await route.fulfill({
          status: 200,
          headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' },
          body: JSON.stringify({ hash: TX_HASH, ledger: 999, successful: true }),
        });
        return;
      }
      if (url.pathname === '/ledgers') {
        await route.fulfill({
          status: 200,
          headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            _embedded: { records: [{ base_reserve_in_stroops: 5_000_000 }] },
          }),
        });
        return;
      }
      if (url.pathname.startsWith('/accounts/')) {
        await route.fulfill({
          status: 200,
          headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: TESTNET_ADDRESS,
            account_id: TESTNET_ADDRESS,
            sequence: '1',
            subentry_count: 0,
            num_sponsoring: 0,
            num_sponsored: 0,
            balances: [
              {
                asset_type: 'native',
                balance: '100.0000000',
                buying_liabilities: '0.0000000',
                selling_liabilities: '0.0000000',
              },
            ],
          }),
        });
        return;
      }
      await route.fulfill({ status: 404, body: '{}' });
    });

    await page.goto('/assistant');
    await expect(page.getByRole('heading', { level: 1, name: 'AI Assistant' })).toBeVisible();
    await page.getByRole('textbox', { name: 'Message' }).fill('Send 10 XLM');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('I prepared a payment draft for your review.')).toBeVisible();
    await expect(page.getByText('Invoice 42')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Confirm and sign in Freighter' })).toBeVisible();

    await page.getByRole('button', { name: 'Confirm and sign in Freighter' }).click();
    await expect(
      page.getByRole('heading', { name: 'Payment verified on Stellar Testnet' }),
    ).toBeVisible();
    await expect(page.getByText(TX_HASH)).toBeVisible();

    await expectNoHorizontalOverflow(page);
    await expectNoSeriousA11y(page, 'assistant payment success');
    await page.screenshot({
      path: screenshotPath(testInfo, 'assistant-payment-success.png'),
      fullPage: true,
    });
  });
});
