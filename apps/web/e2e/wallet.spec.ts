import { expect, test } from '@playwright/test';
import {
  expectNoHorizontalOverflow,
  expectNoSeriousA11y,
  screenshotPath,
  setTheme,
  waitForImages,
} from './helpers';

const TESTNET_ADDRESS = 'GB3KJPLFUYN5VL6R3GU3EGCGVCKFDSD7BEDX42HWG5BWFKB3KQGJJRMA';
const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
const MAINNET_PASSPHRASE = 'Public Global Stellar Network ; September 2015';

const SECOND_ADDRESS = 'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H';

interface FakeFreighterConfig {
  allowed: boolean;
  address: string;
  network: string;
  networkPassphrase: string;
  rejectAccess: boolean;
  rejectSign: boolean;
}

interface FakeWalletUpdates {
  address?: string;
  network?: string;
  networkPassphrase?: string;
  rejectSign?: boolean;
}

interface FakeWalletControls {
  set: (updates: FakeWalletUpdates) => void;
  stats: () => { signRequests: number };
}

async function installFakeFreighter(
  page: import('@playwright/test').Page,
  config: Partial<FakeFreighterConfig> = {},
): Promise<void> {
  await page.addInitScript(
    (options) => {
      let allowed = options.allowed;
      let address = options.address;
      let network = options.network;
      let networkPassphrase = options.networkPassphrase;
      let rejectSign = options.rejectSign;
      let signRequests = 0;
      (window as unknown as { __fakeWallet: FakeWalletControls }).__fakeWallet = {
        set(updates) {
          if (updates.address !== undefined) address = updates.address;
          if (updates.network !== undefined) network = updates.network;
          if (updates.networkPassphrase !== undefined)
            networkPassphrase = updates.networkPassphrase;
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
            respond({ publicKey: allowed ? address : '' });
            break;
          case 'REQUEST_ACCESS':
            if (options.rejectAccess) {
              respond({
                publicKey: '',
                apiError: { code: -4, message: 'User rejected the request.' },
              });
            } else {
              allowed = true;
              respond({ publicKey: address });
            }
            break;
          case 'REQUEST_NETWORK_DETAILS':
            respond({
              networkDetails: {
                network,
                networkName: network,
                networkUrl: 'https://horizon-testnet.stellar.org',
                networkPassphrase,
              },
            });
            break;
          case 'SUBMIT_BLOB':
            signRequests += 1;
            if (rejectSign) {
              respond({
                signedBlob: null,
                signerAddress: '',
                apiError: { code: -4, message: 'User rejected the request.' },
              });
            } else if (!allowed) {
              respond({
                signedBlob: null,
                signerAddress: '',
                apiError: { code: -1, message: 'Wallet access is not allowed.' },
              });
            } else {
              respond({ signedBlob: 'A'.repeat(88), signerAddress: address });
            }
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
      address: config.address ?? TESTNET_ADDRESS,
      allowed: config.allowed ?? false,
      network: config.network ?? 'TESTNET',
      networkPassphrase: config.networkPassphrase ?? TESTNET_PASSPHRASE,
      rejectAccess: config.rejectAccess ?? false,
      rejectSign: config.rejectSign ?? false,
    },
  );
}

async function setFakeWallet(
  page: import('@playwright/test').Page,
  updates: FakeWalletUpdates,
): Promise<void> {
  await page.evaluate((next) => {
    (window as unknown as { __fakeWallet: FakeWalletControls }).__fakeWallet.set(next);
  }, updates);
}

async function getFakeWalletStats(
  page: import('@playwright/test').Page,
): Promise<{ signRequests: number }> {
  return page.evaluate(() =>
    (window as unknown as { __fakeWallet: FakeWalletControls }).__fakeWallet.stats(),
  );
}

interface AuthApiLog {
  challenge: number;
  verify: number;
  refresh: number;
  logout: number;
}

interface AuthApiOptions {
  restoreSession?: boolean;
  rejectVerify?: boolean;
  address?: string;
}

async function mockAuthApi(
  page: import('@playwright/test').Page,
  options: AuthApiOptions = {},
): Promise<AuthApiLog> {
  const log: AuthApiLog = { challenge: 0, verify: 0, refresh: 0, logout: 0 };
  let sessionActive = options.restoreSession ?? false;
  let currentAddress = options.address ?? TESTNET_ADDRESS;
  const sessionFor = (address: string) => ({
    accessToken: 'e2e-access-token',
    expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    sessionExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    user: {
      id: '11111111-1111-4111-8111-111111111111',
      walletAddress: address,
      network: 'testnet',
      createdAt: '2026-12-18T00:00:00.000Z',
    },
  });

  await page.route('**/api/v1/transactions**', async (route) => {
    const origin = route.request().headers()['origin'] ?? 'http://127.0.0.1:4173';
    await route.fulfill({
      status: 200,
      headers: {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Content-Type': 'application/json',
        Vary: 'Origin',
      },
      body: JSON.stringify({
        items: [],
        total: 0,
        page: 1,
        limit: 5,
        totalPages: 1,
        hasMore: false,
        summary: {
          total: 0,
          sent: 0,
          received: 0,
          successful: 0,
          failed: 0,
          pending: 0,
          unverified: 0,
          confirmed: 0,
          orbitPay: 0,
          external: 0,
        },
        supportedAssets: [{ code: 'XLM', issuer: null, assetKey: 'XLM' }],
        excludedUnsupportedCount: 0,
        meta: {
          horizonFetchedAt: new Date().toISOString(),
          windowLimit: 200,
          windowFilled: false,
        },
      }),
    });
  });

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

    if (path.endsWith('/challenge')) {
      log.challenge += 1;
      const body = request.postDataJSON() as { publicKey?: string };
      currentAddress = body.publicKey ?? currentAddress;
      await json(200, {
        challengeId: '11111111-1111-4111-8111-111111111111',
        purpose: 'LOGIN',
        message: `OrbitPay AI wants you to sign in with your Stellar Testnet account.\nAddress: ${currentAddress}\nNonce: e2e-nonce`,
        expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      });
      return;
    }
    if (path.endsWith('/verify')) {
      log.verify += 1;
      const body = request.postDataJSON() as { publicKey?: string };
      if (options.rejectVerify) {
        await json(401, {
          error: { code: 'INVALID_SIGNATURE', message: 'Could not verify the signature.' },
        });
        return;
      }
      sessionActive = true;
      await json(200, sessionFor(body.publicKey ?? currentAddress));
      return;
    }
    if (path.endsWith('/refresh')) {
      log.refresh += 1;
      if (sessionActive) {
        await json(200, sessionFor(currentAddress));
      } else {
        await json(401, {
          error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' },
        });
      }
      return;
    }
    if (path.endsWith('/logout')) {
      log.logout += 1;
      sessionActive = false;
      await route.fulfill({ status: 204, headers: corsHeaders });
      return;
    }
    await json(404, { error: { code: 'NOT_FOUND', message: 'Not found.' } });
  });
  return log;
}

async function expectSignedIn(page: import('@playwright/test').Page): Promise<void> {
  await expect(
    page.locator('.wallet-account-details').getByText('Signed in', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Session details')).toBeVisible();
}

async function expectSignedOut(page: import('@playwright/test').Page): Promise<void> {
  await expect(
    page.locator('.wallet-account-details').getByText('Signed in', { exact: true }),
  ).toHaveCount(0);
}

async function mockHorizonAccount(
  page: import('@playwright/test').Page,
  balance: string,
): Promise<{ count: () => number }> {
  let requests = 0;
  await page.route('https://horizon-testnet.stellar.org/ledgers**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        _embedded: { records: [{ base_reserve_in_stroops: 5_000_000 }] },
      }),
    });
  });
  await page.route('https://horizon-testnet.stellar.org/accounts/**', async (route) => {
    requests += 1;
    const accountAddress =
      new URL(route.request().url()).pathname.split('/').pop() ?? TESTNET_ADDRESS;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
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
            balance,
            buying_liabilities: '0.0000000',
            selling_liabilities: '0.0000000',
          },
        ],
      }),
    });
  });
  return { count: () => requests };
}

test.describe('Freighter wallet integration', () => {
  test('connects through the official message API, verifies Testnet and shows the real-shaped XLM balance', async ({
    page,
  }) => {
    await installFakeFreighter(page);
    const auth = await mockAuthApi(page);
    const horizon = await mockHorizonAccount(page, '9000.1234567');
    await page.goto('/wallet');

    await expect(page.getByRole('heading', { level: 1, name: 'My Wallet' })).toBeVisible();
    await expect(page.locator('.wallet-network-badge')).toHaveText('Stellar Testnet');
    const connectButton = page.getByRole('button', { name: 'Connect Freighter' });
    await expect(connectButton).toBeVisible();
    await connectButton.click();

    await expect(page.getByText(TESTNET_ADDRESS)).toBeVisible();
    await expect(
      page
        .getByRole('group', { name: 'Wallet status' })
        .getByText('Wallet connected', { exact: true }),
    ).toBeVisible();
    await expectSignedIn(page);
    await expect(
      page.locator('.wallet-account-details').getByText('Verified', { exact: true }),
    ).toBeVisible();
    await expect(page.locator('.wallet-account-details').getByText('Sign-in')).toBeVisible();
    expect(auth.challenge).toBe(1);
    expect(auth.verify).toBe(1);
    expect((await getFakeWalletStats(page)).signRequests).toBe(1);
    await expect(page.getByText(/8999\.1234567/)).toBeVisible();
    await expect(page.getByText(/9000\.1234567/)).toBeVisible();
    await expect(page.getByText('USDC issuer not approved')).toBeVisible();
    await expect(page.getByText('Not configured', { exact: true })).toBeVisible();
    await expect(page.getByText('Freighter / Varial', { exact: true })).toBeVisible();
    const explorerLink = page.getByRole('link', { name: 'View on Stellar Explorer' });
    await expect(explorerLink).toHaveAttribute(
      'href',
      `https://stellar.expert/explorer/testnet/account/${TESTNET_ADDRESS}`,
    );
    await expect(explorerLink).toHaveAttribute('target', '_blank');
    await expect(explorerLink).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(page.getByRole('button', { name: 'Copy address' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Assets' })).toBeVisible();
    await expect(page.getByText('Failed to fetch')).toHaveCount(0);
    expect(horizon.count()).toBe(1);

    await page.getByRole('button', { name: 'Refresh balances' }).click();
    await expect.poll(() => horizon.count()).toBe(2);
    await expect(page.getByRole('button', { name: 'Refresh balances' })).toBeVisible();

    await expect(page.locator('.topbar__wallet')).toContainText('GB3K…JRMA');
    await page.getByRole('button', { name: 'Disconnect' }).click();
    await expect(page.getByText(TESTNET_ADDRESS)).toHaveCount(0);
    await expect(
      page
        .getByRole('group', { name: 'Wallet status' })
        .getByText('Not connected', { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Connect Freighter' })).toBeVisible();
    expect(auth.logout).toBe(1);
  });

  test('opens the connected wallet dialog inside the router without runtime errors', async ({
    page,
  }) => {
    await installFakeFreighter(page, { allowed: true });
    await mockAuthApi(page, { restoreSession: true });
    await mockHorizonAccount(page, '9000.1234567');
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto('/');

    await page.getByRole('button', { name: 'Connect Wallet' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Connect Freighter Wallet' });
    await expect(dialog).toBeVisible();
    const viewWallet = dialog.getByRole('link', { name: 'View Wallet' });
    await expect(viewWallet).toBeVisible();
    await expect(viewWallet).toHaveAttribute('href', '/wallet');
    expect(pageErrors).toEqual([]);

    await viewWallet.click();
    await expect(page).toHaveURL(/\/wallet$/);
    await expect(page.getByRole('heading', { level: 1, name: 'My Wallet' })).toBeVisible();
    await expect(dialog).toBeHidden();
    expect(pageErrors).toEqual([]);
  });

  test('shows user rejection without pretending a wallet is connected', async ({ page }) => {
    await installFakeFreighter(page, { rejectAccess: true });
    await page.goto('/wallet');

    await page.getByRole('button', { name: 'Connect Freighter' }).click();
    await expect(page.getByRole('main').getByText('Connection request rejected')).toBeVisible();
    await expect(page.getByText(TESTNET_ADDRESS)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Assets' })).toHaveCount(0);
    await expect(page.locator('.wallet-hero-card')).toHaveCount(0);
  });

  test('blocks a Mainnet wallet and does not request Testnet balances', async ({ page }) => {
    await installFakeFreighter(page, {
      allowed: true,
      network: 'PUBLIC',
      networkPassphrase: MAINNET_PASSPHRASE,
    });
    const horizon = await mockHorizonAccount(page, '9000.1234567');
    await page.goto('/wallet');

    await expect(page.getByRole('main').getByText('Testnet required')).toBeVisible();
    await expect(page.getByText('Stellar Mainnet', { exact: true })).toBeVisible();
    await expect(page.getByText(TESTNET_ADDRESS)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Check network' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Assets' })).toHaveCount(0);
    await expect(page.locator('.wallet-hero-card')).toHaveCount(0);
    await expect(page.locator('.wallet-balance-card')).toHaveCount(0);
    expect(horizon.count()).toBe(0);
  });

  test('keeps the connected wallet responsive at 320, 768 and 1440', async ({ page }) => {
    test.setTimeout(60_000);
    await installFakeFreighter(page, { allowed: true });
    await mockAuthApi(page, { restoreSession: true });
    await mockHorizonAccount(page, '9000.1234567');

    for (const width of [320, 768, 1440] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/wallet');
      await expect(page.getByText(/9000\.1234567/).first()).toBeVisible();
      await expect(page.getByText(TESTNET_ADDRESS)).toBeVisible();
      await expectSignedIn(page);
      await expectNoHorizontalOverflow(page);

      const boxes = await page.locator('.wallet-balance-card').evaluateAll((elements) =>
        elements.map((element) => {
          const rect = element.getBoundingClientRect();
          return { left: rect.left, right: rect.right, top: rect.top };
        }),
      );
      expect(boxes).toHaveLength(2);
      for (const box of boxes) {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width);
      }
      if (width === 320) {
        expect(boxes[1]?.top ?? 0).toBeGreaterThan(boxes[0]?.top ?? 0);
      } else {
        expect(Math.abs((boxes[0]?.top ?? 0) - (boxes[1]?.top ?? 0))).toBeLessThan(2);
        expect(boxes[1]?.left ?? 0).toBeGreaterThan(boxes[0]?.left ?? 0);
      }
    }

    await page.setViewportSize({ width: 320, height: 900 });
    await page.goto('/wallet');
    await expect(page.getByText(/9000\.1234567/).first()).toBeVisible();
    await expectNoSeriousA11y(page, '/wallet connected (320)');
  });

  test('captures the wallet page on desktop and mobile in light and dark', async ({
    page,
  }, testInfo) => {
    test.setTimeout(60_000);
    await installFakeFreighter(page, { allowed: true });
    await mockAuthApi(page, { restoreSession: true });
    await mockHorizonAccount(page, '9000.1234567');

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/wallet');
    await expect(page.getByText(/9000\.1234567/).first()).toBeVisible();
    await expectSignedIn(page);
    await setTheme(page, 'light');
    await waitForImages(page);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: screenshotPath(testInfo, 'wallet-desktop-light.png'),
      fullPage: true,
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/wallet');
    await expect(page.getByText(/9000\.1234567/).first()).toBeVisible();
    await expectSignedIn(page);
    await waitForImages(page);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: screenshotPath(testInfo, 'wallet-mobile-light.png'),
      fullPage: true,
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/wallet');
    await expect(page.getByText(/9000\.1234567/).first()).toBeVisible();
    await expectSignedIn(page);
    await setTheme(page, 'dark');
    await waitForImages(page);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: screenshotPath(testInfo, 'wallet-desktop-dark.png'),
      fullPage: true,
    });

    await page.setViewportSize({ width: 320, height: 760 });
    await page.goto('/wallet');
    await expect(page.getByText(/9000\.1234567/).first()).toBeVisible();
    await expectSignedIn(page);
    await waitForImages(page);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: screenshotPath(testInfo, 'wallet-mobile-dark.png'),
      fullPage: true,
    });
  });

  test('shows signature rejection and retries sign-in after the user approves', async ({
    page,
  }) => {
    await installFakeFreighter(page, { allowed: true, rejectSign: true });
    const auth = await mockAuthApi(page);
    await mockHorizonAccount(page, '9000.1234567');
    await page.goto('/wallet');

    const signIn = page.getByRole('button', { name: 'Sign in with wallet' });
    await expect(signIn).toBeVisible();
    await signIn.click();
    await expect(page.getByRole('main').getByText('Signature request rejected')).toBeVisible();
    const toastRegion = page.getByRole('region', { name: 'Notifications' });
    await expect(
      toastRegion.locator('.toast--warning', { hasText: 'Signature request rejected' }),
    ).toBeVisible();
    await expectSignedOut(page);
    expect(auth.verify).toBe(0);

    await setFakeWallet(page, { rejectSign: false });
    await page.getByRole('button', { name: 'Try sign-in again' }).click();
    await expectSignedIn(page);
    expect(auth.challenge).toBe(2);
    expect(auth.verify).toBe(1);
  });

  test('shows a server signature rejection without authenticating', async ({ page }) => {
    await installFakeFreighter(page, { allowed: true });
    const auth = await mockAuthApi(page, { rejectVerify: true });
    await mockHorizonAccount(page, '9000.1234567');
    await page.goto('/wallet');

    await page.getByRole('button', { name: 'Sign in with wallet' }).click();
    await expect(page.getByRole('main').getByText('Signature could not be verified')).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: 'Notifications' })
        .locator('.toast--error', { hasText: 'Signature could not be verified' }),
    ).toBeVisible();
    await expectSignedOut(page);
    expect(auth.verify).toBe(1);
    expect((await getFakeWalletStats(page)).signRequests).toBe(1);
  });

  test('restores the session on reload and revokes it on disconnect', async ({ page }) => {
    test.setTimeout(30_000);
    await installFakeFreighter(page, { allowed: true });
    const auth = await mockAuthApi(page, { restoreSession: true });
    await mockHorizonAccount(page, '9000.1234567');
    await page.goto('/wallet');

    await expectSignedIn(page);
    expect(auth.refresh).toBe(1);
    expect((await getFakeWalletStats(page)).signRequests).toBe(0);

    await page.reload();
    await expectSignedIn(page);
    expect(auth.refresh).toBe(2);
    expect((await getFakeWalletStats(page)).signRequests).toBe(0);

    await page.getByRole('button', { name: 'Disconnect' }).click();
    await expect(page.getByRole('button', { name: 'Connect Freighter' })).toBeVisible();
    expect(auth.logout).toBe(1);
    await expectSignedOut(page);

    await page.reload();
    await expect(
      page.locator('.wallet-auth-status').getByText('Sign-in required', { exact: true }),
    ).toBeVisible();
    await expectSignedOut(page);
    expect(auth.refresh).toBe(3);
  });

  test('detects a wallet account switch, revokes the session and signs in the new account', async ({
    page,
  }) => {
    test.setTimeout(30_000);
    await installFakeFreighter(page, { allowed: true });
    const auth = await mockAuthApi(page, { restoreSession: true });
    await mockHorizonAccount(page, '9000.1234567');
    await page.goto('/wallet');

    await expectSignedIn(page);
    await setFakeWallet(page, { address: SECOND_ADDRESS });

    await expect(
      page.getByRole('main').getByText('Wallet account changed', { exact: true }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(TESTNET_ADDRESS)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Connect Freighter' })).toBeVisible();
    expect(auth.logout).toBeGreaterThanOrEqual(1);
    await expectSignedOut(page);

    await page.getByRole('button', { name: 'Connect Freighter' }).click();
    await expect(page.getByText(SECOND_ADDRESS)).toBeVisible();
    await expectSignedIn(page);
    expect(auth.verify).toBe(1);
  });

  test('detects a wallet network switch, revokes the session and restores Testnet safely', async ({
    page,
  }) => {
    test.setTimeout(30_000);
    await installFakeFreighter(page, { allowed: true });
    const auth = await mockAuthApi(page, { restoreSession: true });
    await mockHorizonAccount(page, '9000.1234567');
    await page.goto('/wallet');

    await expectSignedIn(page);
    await setFakeWallet(page, { network: 'PUBLIC', networkPassphrase: MAINNET_PASSPHRASE });

    await expect(page.getByRole('main').getByText('Testnet required')).toBeVisible({
      timeout: 10_000,
    });
    await expect(
      page.getByRole('main').getByText('Wallet network changed', { exact: true }),
    ).toBeVisible();
    await expectSignedOut(page);
    expect(auth.logout).toBeGreaterThanOrEqual(1);

    await setFakeWallet(page, { network: 'TESTNET', networkPassphrase: TESTNET_PASSPHRASE });
    await expect(
      page.locator('.wallet-auth-status').getByText('Sign-in required', { exact: true }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(TESTNET_ADDRESS)).toBeVisible();
    await page.getByRole('button', { name: 'Sign in with wallet' }).click();
    await expectSignedIn(page);
    expect(auth.verify).toBe(1);
  });

  test('shows dismissible popups for new wallet events and does not repeat dismissed events', async ({
    page,
  }) => {
    await installFakeFreighter(page);
    await mockAuthApi(page);
    await mockHorizonAccount(page, '9000.1234567');
    await page.goto('/wallet');
    await page.getByRole('button', { name: 'Connect Freighter' }).click();
    await expectSignedIn(page);

    const toastRegion = page.getByRole('region', { name: 'Notifications' });
    const connectedToast = toastRegion.locator('.toast', { hasText: 'Wallet connected' });
    const signedInToast = toastRegion.locator('.toast', { hasText: 'Signed in with wallet' });
    await expect(connectedToast).toBeVisible();
    await expect(signedInToast).toBeVisible();
    await expect(connectedToast.locator('.toast__close')).toHaveAccessibleName(
      'Dismiss notification',
    );

    await connectedToast.getByRole('button', { name: 'Dismiss notification' }).focus();
    await page.keyboard.press('Enter');
    await expect(connectedToast).toHaveCount(0);
    await expect(signedInToast.getByRole('button', { name: 'Dismiss notification' })).toBeFocused();

    await signedInToast.getByRole('button', { name: 'Dismiss notification' }).click();
    await expect(signedInToast).toHaveCount(0);

    await page.getByRole('button', { name: 'Disconnect' }).click();
    const disconnectedToast = toastRegion.locator('.toast', { hasText: 'Wallet disconnected' });
    await expect(disconnectedToast).toBeVisible();
    await disconnectedToast.getByRole('button', { name: 'Dismiss notification' }).click();
    await expect(disconnectedToast).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('button', { name: 'Connect Freighter' })).toBeVisible();
    await expect(toastRegion.locator('.toast')).toHaveCount(0);
  });

  test('restores a session without showing redundant notifications', async ({ page }) => {
    await installFakeFreighter(page, { allowed: true });
    await mockAuthApi(page, { restoreSession: true });
    await mockHorizonAccount(page, '9000.1234567');
    await page.goto('/wallet');

    await expectSignedIn(page);
    await expect(page.getByRole('region', { name: 'Notifications' }).locator('.toast')).toHaveCount(
      0,
    );
  });

  test('keeps notification popups inside mobile and desktop viewports and accessible', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await installFakeFreighter(page, { allowed: true, rejectSign: true });
    await mockAuthApi(page);
    await mockHorizonAccount(page, '9000.1234567');

    for (const width of [320, 1440] as const) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/wallet');
      await page.getByRole('button', { name: 'Sign in with wallet' }).click();
      const toast = page
        .getByRole('region', { name: 'Notifications' })
        .locator('.toast--warning', { hasText: 'Signature request rejected' });
      await expect(toast).toBeVisible();
      const box = await toast.boundingBox();
      expect(box).not.toBeNull();
      if (box) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
      }
      await expectNoHorizontalOverflow(page);
      await expectNoSeriousA11y(page, `/wallet notification (${width})`);
    }
  });
});

async function expectDashboardSignedIn(page: import('@playwright/test').Page): Promise<void> {
  await expect(
    page.locator('.dashboard-account-details').getByText('Signed in', { exact: true }),
  ).toBeVisible();
  await expect(page.locator('.dashboard-account-card').getByText('Session details')).toBeVisible();
}

test.describe('Dashboard integration', () => {
  test('shows the authenticated overview with real balance, account status and empty activity', async ({
    page,
  }) => {
    await installFakeFreighter(page, { allowed: true });
    const auth = await mockAuthApi(page, { restoreSession: true });
    const horizon = await mockHorizonAccount(page, '9000.1234567');
    await page.goto('/dashboard');

    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
    await expect(page.getByText(TESTNET_ADDRESS)).toBeVisible();
    await expect(page.getByText(/8999\.1234567/)).toBeVisible();
    await expect(page.getByText(/9000\.1234567/)).toBeVisible();
    await expect(page.locator('.dashboard-network-badge')).toHaveText('Stellar Testnet');
    await expectDashboardSignedIn(page);
    await expect(
      page.locator('.dashboard-account-details').getByText('Verified', { exact: true }),
    ).toBeVisible();
    await expect(page.getByText('USDC issuer not approved')).toBeVisible();
    await expect(page.getByText('Not configured', { exact: true })).toBeVisible();
    await expect(page.getByText('No recent activity')).toBeVisible();
    await expect(
      page.getByText('Payments you send or receive on Stellar Testnet will appear here.'),
    ).toBeVisible();
    const quickActions = page.locator('.dashboard-actions');
    await expect(quickActions.getByRole('link', { name: /Send Payment/ })).toHaveAttribute(
      'href',
      '/send',
    );
    await expect(quickActions.getByRole('link', { name: /Transactions/ })).toHaveAttribute(
      'href',
      '/transactions',
    );
    await expect(quickActions.getByRole('link', { name: /Manage Wallet/ })).toHaveAttribute(
      'href',
      '/wallet',
    );
    await expect(page.getByText('Review and sign in Freighter')).toBeVisible();
    await expect(page.getByText('Show your Testnet address')).toBeVisible();
    await expect(page.getByText(/coming later|fake|sample|demo/i)).toHaveCount(0);
    await expect(page.getByText('Spendable balance')).toBeVisible();

    await quickActions.getByRole('button', { name: /Receive/ }).click();
    const receiveDialog = page.getByRole('dialog', { name: 'Receive on Stellar Testnet' });
    await expect(receiveDialog).toBeVisible();
    await expect(receiveDialog.getByText(TESTNET_ADDRESS)).toBeVisible();
    await expect(receiveDialog.getByRole('button', { name: 'Copy address' })).toBeVisible();
    await expect(receiveDialog.getByRole('img')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(receiveDialog).toBeHidden();
    expect(auth.refresh).toBe(1);
    expect(horizon.count()).toBe(1);
  });

  test('shows sign-in required when the session is expired or revoked', async ({ page }) => {
    await installFakeFreighter(page, { allowed: true });
    await mockAuthApi(page);
    await mockHorizonAccount(page, '9000.1234567');
    await page.goto('/dashboard');

    await expect(
      page.getByRole('heading', { name: 'Sign in to view your dashboard' }),
    ).toBeVisible();
    await expect(
      page.locator('.wallet-auth-status').getByText('Sign-in required', { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in with wallet' })).toBeVisible();
    await expect(page.getByText(/9000\.1234567/)).toHaveCount(0);
    await expect(page.getByText('No recent activity')).toHaveCount(0);
  });

  test('shows the disconnected wallet state with a connect action', async ({ page }) => {
    await installFakeFreighter(page);
    await page.goto('/dashboard');

    await expect(page.getByRole('heading', { name: 'Connect your Stellar wallet' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Connect Freighter' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Assets' })).toHaveCount(0);
    await expect(page.getByText(/9000\.1234567/)).toHaveCount(0);
  });

  test('shows a balance error state without fabricated values', async ({ page }) => {
    await installFakeFreighter(page, { allowed: true });
    await mockAuthApi(page, { restoreSession: true });
    await page.route('https://horizon-testnet.stellar.org/accounts/**', async (route) => {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Service unavailable' }),
      });
    });
    await page.goto('/dashboard');

    await expect(page.getByText('Could not reach Stellar Testnet')).toBeVisible();
    await expect(page.getByText('Balance unavailable')).toBeVisible();
    await expect(page.getByText(/9000\.1234567/)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  test('handles account switching by clearing the dashboard and showing a notice', async ({
    page,
  }) => {
    test.setTimeout(30_000);
    await installFakeFreighter(page, { allowed: true });
    const auth = await mockAuthApi(page, { restoreSession: true });
    await mockHorizonAccount(page, '9000.1234567');
    await page.goto('/dashboard');

    await expectDashboardSignedIn(page);
    await expect(page.getByText(/9000\.1234567/).first()).toBeVisible();
    await setFakeWallet(page, { address: SECOND_ADDRESS });

    await expect(
      page.getByRole('main').getByText('Wallet account changed', { exact: true }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(TESTNET_ADDRESS)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Connect Freighter' })).toBeVisible();
    await expect(page.getByText(/9000\.1234567/)).toHaveCount(0);
    expect(auth.logout).toBeGreaterThanOrEqual(1);
  });

  test('keeps the dashboard responsive at 320, 768 and 1440 and accessible', async ({ page }) => {
    test.setTimeout(60_000);
    await installFakeFreighter(page, { allowed: true });
    await mockAuthApi(page, { restoreSession: true });
    await mockHorizonAccount(page, '9000.1234567');

    for (const width of [320, 768, 1440] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/dashboard');
      await expect(page.getByText(/9000\.1234567/).first()).toBeVisible();
      await expect(page.getByText(TESTNET_ADDRESS)).toBeVisible();
      await expectDashboardSignedIn(page);
      await expectNoHorizontalOverflow(page);

      const boxes = await page
        .locator('.dashboard-hero-card, .dashboard-account-card')
        .evaluateAll((elements) =>
          elements.map((element) => {
            const rect = element.getBoundingClientRect();
            return { left: rect.left, right: rect.right, top: rect.top };
          }),
        );
      expect(boxes).toHaveLength(2);
      for (const box of boxes) {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(width);
      }
      // The balance card comes first and the wallet details card follows it.
      expect(boxes[1]?.top ?? 0).toBeGreaterThan(boxes[0]?.top ?? 0);
    }

    await page.setViewportSize({ width: 320, height: 900 });
    await page.goto('/dashboard');
    await expect(page.getByText(/9000\.1234567/).first()).toBeVisible();
    await expectNoSeriousA11y(page, '/dashboard connected (320)');

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard');
    await expect(page.getByText(/9000\.1234567/).first()).toBeVisible();
    await expectNoSeriousA11y(page, '/dashboard connected (1440)');
  });

  test('captures the dashboard on desktop and mobile in light and dark', async ({
    page,
  }, testInfo) => {
    test.setTimeout(60_000);
    await installFakeFreighter(page, { allowed: true });
    await mockAuthApi(page, { restoreSession: true });
    await mockHorizonAccount(page, '9000.1234567');

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard');
    await expect(page.getByText(/9000\.1234567/).first()).toBeVisible();
    await expectDashboardSignedIn(page);
    await setTheme(page, 'light');
    await waitForImages(page);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: screenshotPath(testInfo, 'dashboard-desktop-light.png'),
      fullPage: true,
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/dashboard');
    await expect(page.getByText(/9000\.1234567/).first()).toBeVisible();
    await expectDashboardSignedIn(page);
    await waitForImages(page);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: screenshotPath(testInfo, 'dashboard-mobile-light.png'),
      fullPage: true,
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard');
    await expect(page.getByText(/9000\.1234567/).first()).toBeVisible();
    await expectDashboardSignedIn(page);
    await setTheme(page, 'dark');
    await waitForImages(page);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: screenshotPath(testInfo, 'dashboard-desktop-dark.png'),
      fullPage: true,
    });

    await page.setViewportSize({ width: 320, height: 760 });
    await page.goto('/dashboard');
    await expect(page.getByText(/9000\.1234567/).first()).toBeVisible();
    await expectDashboardSignedIn(page);
    await waitForImages(page);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: screenshotPath(testInfo, 'dashboard-mobile-dark.png'),
      fullPage: true,
    });
  });
});
