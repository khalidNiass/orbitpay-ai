import { act, render, screen, waitFor, within } from '@testing-library/react';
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
import { MAINNET, SECOND_ADDRESS, TESTNET, createAuthFetch, makeSession } from '../test/authMocks';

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
  return { balances } as never;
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

function mockAuthenticatedSession(overrides: Record<string, unknown> = {}) {
  const auth = createAuthFetch({
    refresh: () => ({ status: 200, body: makeSession(WALLET_ADDRESS, overrides) }),
    logout: () => ({ status: 204 }),
  });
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
    expect(await within(main).findAllByText(/250\.5000000/)).toHaveLength(2);
    expect(within(main).getByText('USDC issuer not approved')).toBeInTheDocument();
    expect(within(main).getByText('Not configured')).toBeInTheDocument();
    expect(within(main).getByText('Freighter / Varial')).toBeInTheDocument();
    expect(within(main).getByText('Stellar Testnet', { selector: 'dd' })).toBeInTheDocument();
    expect(within(main).getByText('Testnet verification')).toBeInTheDocument();
    expect(within(main).getByText('Verified')).toBeInTheDocument();
    expect(within(main).getByText('Signed in', { selector: 'dd' })).toBeInTheDocument();
    expect(within(main).getByText('No recent activity')).toBeInTheDocument();
    expect(within(main).getByText('Transaction history is not connected yet.')).toBeInTheDocument();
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
    expect(within(main).getByText('Receive')).toBeInTheDocument();
    expect(within(main).getAllByText('Coming later')).toHaveLength(2);
    expect(within(main).queryByText(/fake|sample|demo/i)).not.toBeInTheDocument();
    expect(auth.calls.some((call) => call.path.endsWith('/refresh'))).toBe(true);
    expect(auth.calls.every((call) => call.credentials === 'include')).toBe(true);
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

    resolveAccount?.(accountWith([{ asset_type: 'native', balance: '1.0000000' }]));
    expect(await within(main).findAllByText(/1\.0000000/)).toHaveLength(2);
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
    expect(within(main).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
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
    await within(main).findAllByText(/250\.5000000/);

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
