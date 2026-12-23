import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { expectNoHorizontalOverflow, expectNoSeriousA11y, screenshotPath } from './helpers';

const TESTNET_ADDRESS = 'GB3KJPLFUYN5VL6R3GU3EGCGVCKFDSD7BEDX42HWG5BWFKB3KQGJJRMA';
const RECIPIENT_ADDRESS = 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H';
const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
const USDC_ISSUER = TESTNET_ADDRESS;

const HASH_IN = '1'.repeat(64);
const HASH_OUT = '2'.repeat(64);
const HASH_PENDING = '3'.repeat(64);
const HASH_UNVERIFIED = '4'.repeat(64);

async function installFakeFreighter(
  page: Page,
  config: { allowed?: boolean; network?: 'TESTNET' | 'PUBLIC' } = {},
): Promise<void> {
  await page.addInitScript(
    (options) => {
      let allowed = options.allowed;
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
                network: options.network,
                networkName: options.network,
                networkUrl:
                  options.network === 'TESTNET'
                    ? 'https://horizon-testnet.stellar.org'
                    : 'https://horizon.stellar.org',
                networkPassphrase:
                  options.network === 'TESTNET'
                    ? options.testnetPassphrase
                    : 'Public Global Stellar Network ; September 2015',
              },
            });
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
    {
      address: TESTNET_ADDRESS,
      allowed: config.allowed ?? true,
      network: config.network ?? 'TESTNET',
      testnetPassphrase: TESTNET_PASSPHRASE,
    },
  );
}

interface TransactionFixture {
  readonly id: string;
  readonly network: 'testnet';
  readonly txHash: string;
  readonly operationIndex: number;
  readonly direction: 'SENT' | 'RECEIVED';
  readonly source: 'ORBITPAY_AI' | 'EXTERNAL';
  readonly isOrbitPayAi: boolean;
  readonly orbitPayVerified: boolean;
  readonly status: 'SUCCESSFUL' | 'FAILED' | 'PENDING' | 'UNVERIFIED';
  readonly confirmation: 'LEDGER' | 'PENDING' | 'UNVERIFIED';
  readonly sender: string;
  readonly recipient: string;
  readonly counterparty: string;
  readonly assetCode: 'XLM' | 'USDC';
  readonly assetIssuer: string | null;
  readonly amount: string;
  readonly ledger: number | null;
  readonly feeStroops: number;
  readonly feeXlm: string;
  readonly memo: string | null;
  readonly createdAt: string;
  readonly explorerUrl: string | null;
}

function makeEntry(
  overrides: Partial<TransactionFixture> & { txHash: string },
): TransactionFixture {
  const txHash = overrides.txHash;
  return {
    id: `${txHash}:0`,
    network: 'testnet',
    txHash,
    operationIndex: 0,
    direction: 'RECEIVED',
    source: 'EXTERNAL',
    isOrbitPayAi: false,
    orbitPayVerified: false,
    status: 'SUCCESSFUL',
    confirmation: 'LEDGER',
    sender: RECIPIENT_ADDRESS,
    recipient: TESTNET_ADDRESS,
    counterparty: RECIPIENT_ADDRESS,
    assetCode: 'XLM',
    assetIssuer: null,
    amount: '12.5000000',
    ledger: 1234567,
    feeStroops: 100,
    feeXlm: '0.0000100',
    memo: null,
    createdAt: '2026-12-18T10:15:00.000Z',
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
    ...overrides,
  };
}

const entries: readonly TransactionFixture[] = [
  makeEntry({ txHash: HASH_IN }),
  makeEntry({
    txHash: HASH_OUT,
    direction: 'SENT',
    source: 'ORBITPAY_AI',
    isOrbitPayAi: true,
    orbitPayVerified: true,
    sender: TESTNET_ADDRESS,
    recipient: RECIPIENT_ADDRESS,
    counterparty: RECIPIENT_ADDRESS,
    assetCode: 'USDC',
    assetIssuer: USDC_ISSUER,
    amount: '3.2500000',
    memo: 'Invoice 1042',
  }),
  makeEntry({
    txHash: HASH_PENDING,
    direction: 'SENT',
    source: 'ORBITPAY_AI',
    isOrbitPayAi: true,
    status: 'PENDING',
    confirmation: 'PENDING',
    sender: TESTNET_ADDRESS,
    recipient: RECIPIENT_ADDRESS,
    counterparty: RECIPIENT_ADDRESS,
    amount: '1.0000000',
    ledger: null,
    explorerUrl: null,
  }),
  makeEntry({
    txHash: HASH_UNVERIFIED,
    direction: 'RECEIVED',
    source: 'ORBITPAY_AI',
    isOrbitPayAi: true,
    status: 'UNVERIFIED',
    confirmation: 'UNVERIFIED',
    amount: '0.5000000',
    ledger: 1234570,
  }),
];

const supportedAssets = [
  { code: 'XLM', issuer: null, assetKey: 'XLM' },
  { code: 'USDC', issuer: USDC_ISSUER, assetKey: `USDC:${USDC_ISSUER}` },
];

function listBody(
  items: readonly TransactionFixture[],
  page: number,
  total: number,
  totalPages: number,
) {
  return {
    items,
    total,
    page,
    limit: 20,
    totalPages,
    hasMore: page < totalPages,
    summary: {
      total,
      sent: items.filter((item) => item.direction === 'SENT').length,
      received: items.filter((item) => item.direction === 'RECEIVED').length,
      successful: items.filter((item) => item.status === 'SUCCESSFUL').length,
      failed: items.filter((item) => item.status === 'FAILED').length,
      pending: items.filter((item) => item.status === 'PENDING').length,
      unverified: items.filter((item) => item.status === 'UNVERIFIED').length,
      confirmed: items.filter((item) => item.confirmation === 'LEDGER').length,
      orbitPay: items.filter((item) => item.source === 'ORBITPAY_AI').length,
      external: items.filter((item) => item.source === 'EXTERNAL').length,
    },
    supportedAssets,
    excludedUnsupportedCount: 0,
    meta: {
      horizonFetchedAt: '2026-12-18T12:00:00.000Z',
      windowLimit: 200,
      windowFilled: false,
    },
  };
}

interface MockApiOptions {
  readonly authenticated?: boolean;
  readonly listHandler?: (url: URL) => { status: number; body: unknown };
  readonly detailHandler?: (id: string) => { status: number; body: unknown };
}

async function mockApi(page: Page, options: MockApiOptions = {}): Promise<{ listRequests: URL[] }> {
  const listRequests: URL[] = [];
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const origin = request.headers()['origin'] ?? 'http://127.0.0.1:4173';
    const corsHeaders = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      Vary: 'Origin',
    };
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: corsHeaders });
      return;
    }
    const url = new URL(request.url());
    const json = async (status: number, body: unknown) => {
      await route.fulfill({
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    };
    if (url.pathname.endsWith('/auth/refresh')) {
      if (options.authenticated === false) {
        await json(401, {
          error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' },
        });
        return;
      }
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
      await route.fulfill({ status: 204, headers: corsHeaders });
      return;
    }
    if (url.pathname === '/api/v1/transactions') {
      listRequests.push(url);
      const reply = options.listHandler
        ? options.listHandler(url)
        : { status: 200, body: listBody(entries, 1, 24, 2) };
      await json(reply.status, reply.body);
      return;
    }
    const detailMatch = /^\/api\/v1\/transactions\/(.+)$/u.exec(url.pathname);
    if (detailMatch) {
      const id = decodeURIComponent(detailMatch[1] ?? '');
      if (options.detailHandler) {
        const reply = options.detailHandler(id);
        await json(reply.status, reply.body);
        return;
      }
      const entry = entries.find((item) => item.id === id);
      if (entry) {
        await json(200, { transaction: entry });
      } else {
        await json(404, { error: { code: 'NOT_FOUND', message: 'Transaction not found.' } });
      }
      return;
    }
    await json(404, { error: { code: 'NOT_FOUND', message: 'Not found.' } });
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
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  });

  return { listRequests };
}

test.describe('Transaction History page', () => {
  test('renders authenticated history responsively, opens verified details and supports pagination', async ({
    page,
  }, testInfo) => {
    await installFakeFreighter(page);
    const { listRequests } = await mockApi(page, {
      listHandler: (url) => {
        const requestedPage = url.searchParams.get('page') ?? '1';
        if (requestedPage === '2') {
          const secondPageEntry = makeEntry({
            txHash: '9'.repeat(64),
            amount: '4.0000000',
            createdAt: '2026-12-10T08:00:00.000Z',
          });
          return { status: 200, body: listBody([secondPageEntry], 2, 24, 2) };
        }
        return { status: 200, body: listBody(entries, 1, 24, 2) };
      },
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/transactions');
    await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible();

    await expect(
      page.getByRole('button', { name: new RegExp(`View details for transaction ${HASH_IN}$`) }),
    ).toBeVisible();
    await expect(page.getByText(/^Received from /).first()).toBeVisible();
    await expect(page.getByText(/^Sent to /).first()).toBeVisible();
    await expect(page.getByText('+12.5000000 XLM')).toBeVisible();
    await expect(page.getByText('-3.2500000 USDC')).toBeVisible();
    await expect(page.getByText('Showing 1–4 of 24')).toBeVisible();
    const pendingRow = page.getByRole('button', {
      name: new RegExp(`View details for transaction ${HASH_PENDING}$`),
    });
    await expect(pendingRow).toContainText('Pending');
    await expect(pendingRow).not.toContainText('Successful');
    const unverifiedRow = page.getByRole('button', {
      name: new RegExp(`View details for transaction ${HASH_UNVERIFIED}$`),
    });
    await expect(unverifiedRow).toContainText('Unverified');
    await expect(unverifiedRow).not.toContainText('Successful');

    expect(listRequests[0]?.searchParams.get('wallet')).toBeNull();
    expect(listRequests[0]?.searchParams.get('network') ?? 'testnet').toBe('testnet');

    await page.screenshot({
      path: screenshotPath(testInfo, 'transactions-desktop-light.png'),
      fullPage: true,
    });
    await expectNoSeriousA11y(page, '/transactions list (1440)');

    for (const width of [768, 320] as const) {
      await page.setViewportSize({ width, height: width === 320 ? 760 : 900 });
      await expectNoHorizontalOverflow(page);
    }
    await expectNoSeriousA11y(page, '/transactions list (320)');
    await page.screenshot({
      path: screenshotPath(testInfo, 'transactions-mobile-light.png'),
      fullPage: true,
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    const outgoingRow = page.getByRole('button', {
      name: new RegExp(`View details for transaction ${HASH_OUT}$`),
    });
    await outgoingRow.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Transaction details' });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(
        'This OrbitPay AI payment was independently verified on a validated Stellar Testnet ledger.',
      ),
    ).toBeVisible();
    await expect(dialog.getByText('Invoice 1042')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Copy transaction hash' })).toBeVisible();
    await expect(dialog.getByRole('link', { name: /View on Stellar Explorer/ })).toHaveAttribute(
      'href',
      `https://stellar.expert/explorer/testnet/tx/${HASH_OUT}`,
    );
    await expectNoSeriousA11y(page, '/transactions detail dialog (1440)');
    await page.screenshot({
      path: screenshotPath(testInfo, 'transactions-detail-desktop-light.png'),
    });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByText('Showing 21–21 of 24')).toBeVisible();
    await expect(page.getByText('Page 2 of 2')).toBeVisible();
    await expect(
      page.getByRole('button', {
        name: new RegExp(`View details for transaction ${'9'.repeat(64)}$`),
      }),
    ).toBeVisible();
    expect(listRequests.map((url) => url.searchParams.get('page'))).toEqual(['1', '2']);
  });

  test('applies search and filters against the wallet-scoped API and recovers from errors', async ({
    page,
  }) => {
    await installFakeFreighter(page);
    let attempts = 0;
    const { listRequests } = await mockApi(page, {
      listHandler: (url) => {
        if (url.searchParams.get('q') !== null || url.searchParams.get('direction') !== null) {
          return { status: 200, body: listBody([], 1, 0, 1) };
        }
        attempts += 1;
        if (attempts === 1) {
          return {
            status: 503,
            body: { error: { code: 'NETWORK_UNAVAILABLE', message: 'Horizon is unavailable.' } },
          };
        }
        return { status: 200, body: listBody([entries[0]!], 1, 1, 1) };
      },
    });

    await page.setViewportSize({ width: 320, height: 760 });
    await page.goto('/transactions');
    await expect(
      page.getByRole('heading', { name: 'Could not load transaction history' }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(
      page.getByRole('button', { name: new RegExp(`View details for transaction ${HASH_IN}$`) }),
    ).toBeVisible();

    await page.getByLabel('Search transactions').fill(HASH_IN);
    await page.getByRole('button', { name: 'Received', exact: true }).click();
    await page.getByRole('button', { name: 'Apply filters' }).click();
    await expect(page.getByText('No results for these filters')).toBeVisible();
    const filteredRequest = listRequests[listRequests.length - 1];
    expect(filteredRequest?.searchParams.get('q')).toBe(HASH_IN);
    expect(filteredRequest?.searchParams.get('direction')).toBe('RECEIVED');
    expect(filteredRequest?.searchParams.get('wallet')).toBeNull();
    expect(filteredRequest?.searchParams.get('network') ?? 'testnet').toBe('testnet');
    await expect(page.getByRole('button', { name: 'Clear filters' }).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test('shows an empty history state for a wallet without transactions', async ({ page }) => {
    await installFakeFreighter(page);
    await mockApi(page, {
      listHandler: () => ({ status: 200, body: listBody([], 1, 0, 1) }),
    });
    await page.setViewportSize({ width: 768, height: 900 });
    await page.goto('/transactions');

    await expect(page.getByText('No transactions yet')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Send a payment' })).toHaveAttribute(
      'href',
      '/send',
    );
    await expectNoHorizontalOverflow(page);
    await expectNoSeriousA11y(page, '/transactions empty (768)');
  });

  test('requires an authenticated wallet session before requesting history', async ({ page }) => {
    await installFakeFreighter(page);
    const { listRequests } = await mockApi(page, { authenticated: false });
    await page.goto('/transactions');

    await expect(
      page.getByRole('heading', { name: 'Sign in to view transaction history' }),
    ).toBeVisible();
    expect(listRequests).toHaveLength(0);
    await expectNoHorizontalOverflow(page);
  });
});
