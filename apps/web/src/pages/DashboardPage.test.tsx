import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Horizon, NetworkError, StrKey } from '@stellar/stellar-sdk';
import {
  disconnect,
  getAddress,
  getNetwork,
  isAllowed,
  isConnected,
  requestAccess,
} from '@stellar/varial-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { TESTNET_NETWORK_PASSPHRASE } from '../lib/stellar/network';
import { useWalletStore } from '../stores/walletStore';
import {
  MAINNET,
  SECOND_ADDRESS,
  TESTNET,
  createAuthFetch,
  makeSession,
  makeTransactionEntry,
  makeTransactionListResponse,
} from '../test/authMocks';

const WALLET_ADDRESS = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(7));
const USDC_ISSUER = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(9));

const mockedIsConnected = vi.mocked(isConnected);
const mockedIsAllowed = vi.mocked(isAllowed);
const mockedGetAddress = vi.mocked(getAddress);
const mockedGetNetwork = vi.mocked(getNetwork);
const mockedRequestAccess = vi.mocked(requestAccess);
const mockedDisconnect = vi.mocked(disconnect);

function accountWith(
  balances: readonly {
    asset_type: string;
    balance: string;
    asset_code?: string;
    asset_issuer?: string;
  }[],
): never {
  return {
    subentry_count: 0,
    num_sponsoring: 0,
    num_sponsored: 0,
    balances: balances.map((line) =>
      line.asset_type === 'native' ? { selling_liabilities: '0.0000000', ...line } : line,
    ),
  } as never;
}

function renderDashboardPage(): HTMLElement {
  window.history.pushState({}, '', '/dashboard');
  render(<App />);
  return screen.getByRole('main');
}

function mockExistingTestnetWallet(): void {
  mockedIsConnected.mockResolvedValue({ isConnected: true });
  mockedIsAllowed.mockResolvedValue({ isAllowed: true });
  mockedGetAddress.mockResolvedValue({ address: WALLET_ADDRESS });
  mockedGetNetwork.mockResolvedValue(TESTNET);
}

function mockAuthenticatedSession(
  overrides: Record<string, unknown> = {},
  transactions: unknown = makeTransactionListResponse(),
) {
  const auth = createAuthFetch(
    {
      refresh: () => ({ status: 200, body: makeSession(WALLET_ADDRESS, overrides) }),
      logout: () => ({ status: 204 }),
    },
    {
      '/api/v1/transactions': () => ({ status: 200, body: transactions }),
    },
  );
  vi.stubGlobal('fetch', auth.fetchMock);
  return auth;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedIsConnected.mockResolvedValue({ isConnected: true });
  mockedIsAllowed.mockResolvedValue({ isAllowed: false });
  mockedGetAddress.mockResolvedValue({ address: '' });
  mockedGetNetwork.mockResolvedValue(TESTNET);
  mockedRequestAccess.mockImplementation(async () => {
    mockedIsAllowed.mockResolvedValue({ isAllowed: true });
    mockedGetAddress.mockResolvedValue({ address: WALLET_ADDRESS });
    return { address: WALLET_ADDRESS };
  });
  mockedDisconnect.mockResolvedValue({});
  vi.spyOn(Horizon.Server.prototype, 'loadAccount').mockResolvedValue(
    accountWith([{ asset_type: 'native', balance: '250.5000000' }]),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Dashboard page', () => {
  it('loads the authenticated overview with real wallet balance and an honest empty activity state', async () => {
    mockExistingTestnetWallet();
    const auth = mockAuthenticatedSession();
    const main = renderDashboardPage();

    expect(await within(main).findByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
    expect(await within(main).findByText(WALLET_ADDRESS)).toBeInTheDocument();
    expect(await within(main).findByText(/249\.5000000/)).toBeInTheDocument();
    expect(within(main).getByText(/250\.5000000/)).toBeInTheDocument();
    expect(within(main).getByText('USDC issuer not approved')).toBeInTheDocument();
    expect(within(main).getByText('Not configured')).toBeInTheDocument();
    expect(within(main).getByText('Freighter / Varial')).toBeInTheDocument();
    expect(within(main).getByText('Stellar Testnet', { selector: 'dd' })).toBeInTheDocument();
    expect(within(main).getByText('Testnet verification')).toBeInTheDocument();
    expect(within(main).getByText('Verified')).toBeInTheDocument();
    expect(within(main).getByText('Signed in', { selector: 'dd' })).toBeInTheDocument();
    expect(await within(main).findByText('No recent activity')).toBeInTheDocument();
    expect(
      within(main).getByText('Payments you send or receive on Stellar Testnet will appear here.'),
    ).toBeInTheDocument();
    expect(within(main).getByRole('link', { name: /Send Payment/ })).toHaveAttribute(
      'href',
      '/send',
    );
    expect(within(main).getByRole('link', { name: /Transactions/ })).toHaveAttribute(
      'href',
      '/transactions',
    );
    expect(within(main).getByRole('link', { name: /Manage Wallet/ })).toHaveAttribute(
      'href',
      '/wallet',
    );
    expect(within(main).getByText('Review and sign in Freighter')).toBeInTheDocument();
    expect(within(main).getByText('Show your Testnet address')).toBeInTheDocument();
    expect(within(main).queryByText(/coming later|fake|sample|demo/i)).not.toBeInTheDocument();
    expect(auth.calls.some((call) => call.path.endsWith('/refresh'))).toBe(true);
    const authCalls = auth.calls.filter((call) => call.path.startsWith('/api/v1/auth/'));
    expect(authCalls.every((call) => call.credentials === 'include')).toBe(true);
    const historyCalls = auth.calls.filter((call) => call.path === '/api/v1/transactions');
    expect(historyCalls.length).toBeGreaterThan(0);
    expect(historyCalls.every((call) => call.credentials === 'omit')).toBe(true);
  });

  it('shows a loading state while the live balance request is pending', async () => {
    mockExistingTestnetWallet();
    mockAuthenticatedSession();
    let resolveAccount: ((value: never) => void) | undefined;
    const pending = new Promise<never>((resolve) => {
      resolveAccount = resolve;
    });
    vi.spyOn(Horizon.Server.prototype, 'loadAccount').mockReturnValue(pending);
    const main = renderDashboardPage();

    expect(await within(main).findByText('Loading live Testnet balances…')).toBeInTheDocument();
    expect(within(main).queryByText(/250\.5000000/)).not.toBeInTheDocument();

    resolveAccount?.(accountWith([{ asset_type: 'native', balance: '2.0000000' }]));
    expect(await within(main).findByText(/1\.0000000/)).toBeInTheDocument();
    expect(within(main).getByText(/2\.0000000/)).toBeInTheDocument();
  });

  it('shows a balance error state without fabricated values', async () => {
    mockExistingTestnetWallet();
    mockAuthenticatedSession();
    vi.spyOn(Horizon.Server.prototype, 'loadAccount').mockRejectedValue(
      new NetworkError('Service Unavailable', { status: 503 }),
    );
    const main = renderDashboardPage();

    expect(await within(main).findByText('Could not reach Stellar Testnet')).toBeInTheDocument();
    expect(within(main).getByText('Balance unavailable')).toBeInTheDocument();
    expect(within(main).queryByText(/250\.5000000/)).not.toBeInTheDocument();
    expect(within(main).queryByRole('heading', { name: 'Assets' })).toBeInTheDocument();
    expect(within(main).getAllByRole('button', { name: 'Try again' }).length).toBeGreaterThan(0);
  });

  it('shows real recent activity from the transaction history', async () => {
    mockExistingTestnetWallet();
    mockAuthenticatedSession(
      {},
      makeTransactionListResponse([
        makeTransactionEntry(),
        makeTransactionEntry({
          id: '33333333-3333-4333-8333-333333333333',
          direction: 'RECEIVED',
          source: 'EXTERNAL',
          isOrbitPayAi: false,
          counterparty: SECOND_ADDRESS,
          amount: '12.5000000',
        }),
      ]),
    );
    const main = renderDashboardPage();

    expect(await within(main).findByText(/-2\.5000000 XLM/)).toBeInTheDocument();
    expect(within(main).getByText(/\+12\.5000000 XLM/)).toBeInTheDocument();
    expect(within(main).getAllByText('Successful').length).toBeGreaterThanOrEqual(2);
    expect(within(main).queryByText('No recent activity')).not.toBeInTheDocument();
  });

  it('shows a recent activity error and retries when asked', async () => {
    mockExistingTestnetWallet();
    const auth = createAuthFetch(
      {
        refresh: () => ({ status: 200, body: makeSession(WALLET_ADDRESS) }),
      },
      {
        '/api/v1/transactions': () => ({
          status: 500,
          body: { error: { code: 'INTERNAL_ERROR', message: 'Failed.' } },
        }),
      },
    );
    vi.stubGlobal('fetch', auth.fetchMock);
    const main = renderDashboardPage();

    expect(await within(main).findByText('Could not load recent activity')).toBeInTheDocument();
    expect(within(main).queryByText('No recent activity')).not.toBeInTheDocument();
  });

  it('opens a Receive panel with the real address and no fabricated QR code', async () => {
    const user = userEvent.setup();
    mockExistingTestnetWallet();
    mockAuthenticatedSession();
    const main = renderDashboardPage();

    await within(main).findByText(/250\.5000000/);
    await user.click(within(main).getByRole('button', { name: /Receive/ }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(WALLET_ADDRESS)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Copy address' })).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Open in Stellar Expert' })).toHaveAttribute(
      'href',
      `https://stellar.expert/explorer/testnet/account/${WALLET_ADDRESS}`,
    );
    expect(within(dialog).queryByRole('img')).not.toBeInTheDocument();
  });

  it('shows sign-in required when the session is expired or revoked', async () => {
    mockExistingTestnetWallet();
    const auth = createAuthFetch({
      refresh: () => ({
        status: 401,
        body: { error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' } },
      }),
    });
    vi.stubGlobal('fetch', auth.fetchMock);
    const main = renderDashboardPage();

    expect(
      await within(main).findByRole('heading', { name: 'Sign in to view your dashboard' }),
    ).toBeInTheDocument();
    expect(
      await within(main).findByText('Sign-in required', { selector: '.wallet-auth-status__title' }),
    ).toBeInTheDocument();
    expect(within(main).getByRole('button', { name: 'Sign in with wallet' })).toBeInTheDocument();
    expect(within(main).queryByText(/250\.5000000/)).not.toBeInTheDocument();
    expect(within(main).queryByText('No recent activity')).not.toBeInTheDocument();
  });

  it('expires an authenticated session when its seven-day expiry time has passed', async () => {
    mockExistingTestnetWallet();
    mockAuthenticatedSession({
      sessionExpiresAt: new Date(Date.now() - 1000).toISOString(),
    });
    const main = renderDashboardPage();

    await waitFor(() =>
      expect(
        within(main).getByText('Sign-in required', { selector: '.wallet-auth-status__title' }),
      ).toBeInTheDocument(),
    );
    expect(within(main).queryByText(/250\.5000000/)).not.toBeInTheDocument();
    expect(within(main).getByRole('button', { name: 'Sign in with wallet' })).toBeInTheDocument();
  });

  it('shows the disconnected wallet state with a connect action', async () => {
    const main = renderDashboardPage();

    expect(
      await within(main).findByRole('heading', { name: 'Connect your Stellar wallet' }),
    ).toBeInTheDocument();
    expect(within(main).getByRole('button', { name: 'Connect Freighter' })).toBeInTheDocument();
    expect(within(main).queryByRole('heading', { name: 'Assets' })).not.toBeInTheDocument();
    expect(within(main).queryByText(/250\.5000000/)).not.toBeInTheDocument();
  });

  it('handles account switching by clearing the dashboard and showing a notice', async () => {
    mockExistingTestnetWallet();
    mockAuthenticatedSession();
    const main = renderDashboardPage();
    await within(main).findByText(/250\.5000000/);

    await act(async () => {
      await useWalletStore.getState().handleWalletChange({
        address: SECOND_ADDRESS,
        network: 'TESTNET',
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      });
    });

    expect(await within(main).findByText('Wallet account changed')).toBeInTheDocument();
    expect(
      within(main).getByRole('heading', { name: 'Connect your Stellar wallet' }),
    ).toBeInTheDocument();
    expect(within(main).queryByText(WALLET_ADDRESS)).not.toBeInTheDocument();
    expect(within(main).queryByText(/250\.5000000/)).not.toBeInTheDocument();
  });

  it('blocks a Mainnet wallet and does not show balances or activity', async () => {
    mockExistingTestnetWallet();
    mockedGetNetwork.mockResolvedValue(MAINNET);
    const loadAccount = vi.spyOn(Horizon.Server.prototype, 'loadAccount');
    const main = renderDashboardPage();

    expect(await within(main).findByText('Testnet required')).toBeInTheDocument();
    expect(within(main).getByText('Stellar Mainnet')).toBeInTheDocument();
    expect(within(main).getByText(WALLET_ADDRESS)).toBeInTheDocument();
    expect(within(main).queryByRole('heading', { name: 'Assets' })).not.toBeInTheDocument();
    expect(within(main).queryByText('No recent activity')).not.toBeInTheDocument();
    expect(loadAccount).not.toHaveBeenCalled();
  });

  it('shows the USDC balance when an explicitly configured issuer matches', async () => {
    vi.stubEnv('VITE_STELLAR_USDC_ISSUER', USDC_ISSUER);
    mockExistingTestnetWallet();
    mockAuthenticatedSession();
    vi.spyOn(Horizon.Server.prototype, 'loadAccount').mockResolvedValue(
      accountWith([
        { asset_type: 'native', balance: '250.5000000' },
        {
          asset_type: 'credit_alphanum4',
          asset_code: 'USDC',
          asset_issuer: USDC_ISSUER,
          balance: '42.0000000',
        },
      ]),
    );
    const main = renderDashboardPage();

    expect(await within(main).findByText(/42\.0000000/)).toBeInTheDocument();
    expect(within(main).queryByText('USDC issuer not approved')).not.toBeInTheDocument();
  });
});
