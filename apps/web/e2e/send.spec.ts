import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import {
  expectNoHorizontalOverflow,
  expectNoSeriousA11y,
  screenshotPath,
  setTheme,
} from './helpers';

const TESTNET_ADDRESS = 'GB3KJPLFUYN5VL6R3GU3EGCGVCKFDSD7BEDX42HWG5BWFKB3KQGJJRMA';
const RECIPIENT_ADDRESS = 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H';
const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
const TX_HASH = 'c'.repeat(64);

interface FakeWalletControls {
  set: (updates: { rejectSign?: boolean }) => void;
  stats: () => { signRequests: number };
}

async function installFakeFreighter(
  page: Page,
  config: { allowed?: boolean; rejectSign?: boolean } = {},
): Promise<void> {
  await page.addInitScript(
    (options) => {
      let allowed = options.allowed;
      let rejectSign = options.rejectSign;
      let signRequests = 0;
      (window as unknown as { __fakeWallet: FakeWalletControls }).__fakeWallet = {
        set(updates) {
          if (updates.rejectSign !== undefined) rejectSign = updates.rejectSign;
        },
        stats() {
          return { signRequests };
        },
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
            if (rejectSign) {
              respond({
                signedTransaction: '',
                signerAddress: '',
                apiError: { code: -4, message: 'User rejected the request.' },
              });
            } else if (!allowed) {
              respond({
                signedTransaction: '',
                signerAddress: '',
                apiError: { code: -1, message: 'Wallet access is not allowed.' },
              });
            } else {
              respond({ signedTransaction: 'signed-xdr', signerAddress: options.address });
            }
            break;
          case 'SUBMIT_BLOB':
            respond({ signedBlob: 'A'.repeat(88), signerAddress: options.address });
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
      rejectSign: config.rejectSign ?? false,
      networkPassphrase: TESTNET_PASSPHRASE,
    },
  );
}

async function getFakeWalletStats(page: Page): Promise<{ signRequests: number }> {
  return page.evaluate(() =>
    (window as unknown as { __fakeWallet: FakeWalletControls }).__fakeWallet.stats(),
  );
}

async function mockAuthApi(page: Page): Promise<void> {
  await page.route('**/api/v1/auth/**', async (route) => {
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
    const path = new URL(request.url()).pathname;
    const json = async (status: number, body: unknown) => {
      await route.fulfill({
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    };
    if (path.endsWith('/refresh')) {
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
    if (path.endsWith('/logout')) {
      await route.fulfill({ status: 204, headers: corsHeaders });
      return;
    }
    await json(404, { error: { code: 'NOT_FOUND', message: 'Not found.' } });
  });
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
    amount: '1.0000000',
    feeStroops: 100,
    feeXlm: '0.0000100',
    totalDebit: '1.0000100 XLM',
    sequence: null,
    createdAt: '2026-12-18T00:00:00.000Z',
    expiresAt: futureIso(),
    authorizationExpiresAt: null,
    txMaxTime: null,
    txHash: null,
    failureReason: null,
    warnings: [
      {
        code: 'DEFAULT_LIMIT_APPLIED',
        severity: 'INFO',
        message: 'Default Phase 7 spending limits were applied to this asset.',
      },
    ],
    explorerUrl: null,
    verifiedLedger: null,
    ...overrides,
  };
}

async function mockPaymentsApi(page: Page) {
  const log: string[] = [];
  const idempotencyKeys: string[] = [];
  const signedBodies: unknown[] = [];

  await page.route('**/api/v1/payments/**', async (route) => {
    const request = route.request();
    const origin = request.headers()['origin'] ?? 'http://127.0.0.1:4173';
    const corsHeaders = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept, Idempotency-Key',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      Vary: 'Origin',
    };
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: corsHeaders });
      return;
    }
    const path = new URL(request.url()).pathname;
    const json = async (status: number, body: unknown) => {
      await route.fulfill({
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    };
    if (path === '/api/v1/payments/options') {
      log.push('options');
      await json(200, {
        network: 'testnet',
        networkPassphrase: TESTNET_PASSPHRASE,
        paymentsEnabled: true,
        assets: [{ code: 'XLM', issuer: null, assetKey: 'XLM' }],
        usdcProblem: 'not_approved',
      });
      return;
    }
    if (path === '/api/v1/payments/intents' && request.method() === 'POST') {
      log.push('intents');
      const key = request.headers()['idempotency-key'];
      if (key) idempotencyKeys.push(key);
      const body = request.postDataJSON() as { recipient?: string; amount?: string };
      const amount = normalizeAmount(body.amount ?? '1');
      await json(201, {
        intent: intentBase({
          recipientAddress: body.recipient ?? RECIPIENT_ADDRESS,
          amount,
          totalDebit: '1.0000100 XLM',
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
    if (path.endsWith('/authorize')) {
      log.push('authorize');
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
    if (path.endsWith('/signed')) {
      log.push('signed');
      signedBodies.push(request.postDataJSON());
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
    if (path.endsWith('/submitted')) {
      log.push('submitted');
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
    if (path.endsWith('/reject')) {
      log.push('reject');
      await json(200, { intent: intentBase({ status: 'REJECTED_BY_USER' }) });
      return;
    }
    if (path.endsWith('/verify')) {
      log.push('verify');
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
    await json(404, { error: { code: 'NOT_FOUND', message: 'Not found.' } });
  });

  return { log, idempotencyKeys, signedBodies };
}

async function mockHorizon(page: Page) {
  const broadcasts: string[] = [];
  await page.route('https://horizon-testnet.stellar.org/**', async (route) => {
    const request = route.request();
    const origin = request.headers()['origin'] ?? 'http://127.0.0.1:4173';
    const url = new URL(request.url());
    if (url.pathname === '/transactions' && request.method() === 'POST') {
      broadcasts.push(request.postData() ?? '');
      await route.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ hash: TX_HASH, ledger: 999, successful: true }),
      });
      return;
    }
    if (url.pathname === '/ledgers') {
      await route.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          _embedded: { records: [{ base_reserve_in_stroops: 5_000_000 }] },
        }),
      });
      return;
    }
    if (url.pathname.startsWith('/accounts/')) {
      const accountAddress = url.pathname.split('/').pop() ?? TESTNET_ADDRESS;
      await route.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: accountAddress,
          account_id: accountAddress,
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
  return { broadcasts };
}

test.describe('Send Payment flow', () => {
  test('reviews, signs with the wallet, broadcasts and shows only verified success', async ({
    page,
  }, testInfo) => {
    test.setTimeout(60_000);
    await installFakeFreighter(page, { allowed: true });
    await mockAuthApi(page);
    const payments = await mockPaymentsApi(page);
    const horizon = await mockHorizon(page);
    await page.goto('/send');

    await expect(page.getByRole('heading', { name: 'Payment details' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Send Payment' })).toBeVisible();
    await expect(page.locator('.send-balance-row')).toContainText('99.0000000');
    await page.getByLabel('Recipient Stellar address').fill(RECIPIENT_ADDRESS);
    await page.getByLabel('Amount').fill('1');
    expect(await getFakeWalletStats(page)).toEqual({ signRequests: 0 });

    await page.getByRole('button', { name: 'Review payment' }).click();
    await expect(page.getByRole('heading', { name: 'Review payment' })).toBeVisible();
    await expect(page.getByText(RECIPIENT_ADDRESS)).toBeVisible();
    await expect(page.getByText('1.0000000 XLM')).toBeVisible();
    await expect(page.getByText('0.0000100 XLM')).toBeVisible();
    await expect(page.getByText('1.0000100 XLM').first()).toBeVisible();
    expect(await getFakeWalletStats(page)).toEqual({ signRequests: 0 });

    await page.getByRole('button', { name: 'Confirm and sign in Freighter' }).click();
    await expect(
      page.getByRole('heading', { name: 'Payment verified on Stellar Testnet' }),
    ).toBeVisible();
    await expect(page.getByText(TX_HASH)).toBeVisible();
    const explorerLink = page.getByRole('link', { name: 'View on Stellar Explorer' });
    await expect(explorerLink).toHaveAttribute(
      'href',
      `https://stellar.expert/explorer/testnet/tx/${TX_HASH}`,
    );
    await expect(explorerLink).toHaveAttribute('target', '_blank');
    await expect(explorerLink).toHaveAttribute('rel', 'noopener noreferrer');
    expect(await getFakeWalletStats(page)).toEqual({ signRequests: 1 });
    expect(payments.log).toEqual(['options', 'intents', 'authorize', 'signed', 'submitted']);
    expect(payments.idempotencyKeys).toHaveLength(1);
    expect(payments.idempotencyKeys[0]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );
    expect(payments.signedBodies).toEqual([{ signedXdr: 'signed-xdr' }]);
    expect(horizon.broadcasts).toHaveLength(1);
    expect(horizon.broadcasts[0]).toContain('tx=signed-xdr');

    const toastRegion = page.getByRole('region', { name: 'Notifications' });
    await expect(
      toastRegion.locator('.toast--success', { hasText: 'Payment verified on Stellar Testnet' }),
    ).toBeVisible();
    await toastRegion.getByRole('button', { name: 'Dismiss notification' }).last().click();
    await expect(
      toastRegion.locator('.toast--success', { hasText: 'Payment verified on Stellar Testnet' }),
    ).toBeHidden();

    await page.screenshot({
      path: screenshotPath(testInfo, 'send-success-desktop-light.png'),
      fullPage: true,
    });
  });

  test('shows wallet signing rejection and never broadcasts', async ({ page }) => {
    test.setTimeout(60_000);
    await installFakeFreighter(page, { allowed: true, rejectSign: true });
    await mockAuthApi(page);
    const payments = await mockPaymentsApi(page);
    const horizon = await mockHorizon(page);
    await page.goto('/send');

    await expect(page.getByRole('heading', { name: 'Payment details' })).toBeVisible();
    await page.getByLabel('Recipient Stellar address').fill(RECIPIENT_ADDRESS);
    await page.getByLabel('Amount').fill('1');
    await page.getByRole('button', { name: 'Review payment' }).click();
    await page.getByRole('button', { name: 'Confirm and sign in Freighter' }).click();

    await expect(
      page.locator('.send-card').getByText('Wallet signing request rejected'),
    ).toBeVisible();
    await expect(page.locator('.send-card').getByText('Payment details')).toBeVisible();
    expect(await getFakeWalletStats(page)).toEqual({ signRequests: 1 });
    expect(payments.log).toContain('reject');
    expect(payments.log).not.toContain('signed');
    expect(horizon.broadcasts).toHaveLength(0);
    await expect(
      page.getByRole('heading', { name: 'Payment verified on Stellar Testnet' }),
    ).toHaveCount(0);
    const toastRegion = page.getByRole('region', { name: 'Notifications' });
    await expect(
      toastRegion.locator('.toast--warning', {
        hasText: 'Wallet signing was rejected. Nothing was broadcast.',
      }),
    ).toBeVisible();
  });

  test('stays responsive and accessible across mobile and desktop widths', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    await installFakeFreighter(page, { allowed: true });
    await mockAuthApi(page);
    await mockPaymentsApi(page);
    await mockHorizon(page);

    for (const width of [320, 768, 1440] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/send');
      await expect(page.getByRole('heading', { name: 'Payment details' })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expectNoSeriousA11y(page, `send form at ${width}px`);
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/send');
    await expect(page.getByRole('heading', { name: 'Payment details' })).toBeVisible();
    await setTheme(page, 'light');

    await page.setViewportSize({ width: 320, height: 760 });
    await page.goto('/send');
    await expect(page.getByRole('heading', { name: 'Payment details' })).toBeVisible();
    await page.screenshot({
      path: screenshotPath(testInfo, 'send-form-mobile-light.png'),
      fullPage: true,
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/send');
    await expect(page.getByRole('heading', { name: 'Payment details' })).toBeVisible();
    await page.getByLabel('Recipient Stellar address').fill(RECIPIENT_ADDRESS);
    await page.getByLabel('Amount').fill('1');
    await page.getByRole('button', { name: 'Review payment' }).click();
    await expect(page.getByRole('heading', { name: 'Review payment' })).toBeVisible();
    await setTheme(page, 'light');
    await expectNoHorizontalOverflow(page);
    await expectNoSeriousA11y(page, 'send review at 1440px');
    await page.screenshot({
      path: screenshotPath(testInfo, 'send-review-desktop-light.png'),
      fullPage: true,
    });
  });
});
