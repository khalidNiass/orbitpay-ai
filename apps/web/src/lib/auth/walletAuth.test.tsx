import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Horizon } from '@stellar/stellar-sdk';
import {
  disconnect,
  getAddress,
  getNetwork,
  isAllowed,
  isConnected,
  requestAccess,
  signMessage,
} from '@stellar/varial-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { TESTNET_NETWORK_PASSPHRASE } from '../stellar/network';
import { useWalletStore } from '../../stores/walletStore';
import { useUiStore } from '../../stores/uiStore';
import {
  createAuthFetch,
  makeChallenge,
  makeSession,
  MAINNET,
  SECOND_ADDRESS,
  TEST_ADDRESS,
  TESTNET,
} from '../../test/authMocks';

const mockedIsConnected = vi.mocked(isConnected);
const mockedIsAllowed = vi.mocked(isAllowed);
const mockedGetAddress = vi.mocked(getAddress);
const mockedGetNetwork = vi.mocked(getNetwork);
const mockedRequestAccess = vi.mocked(requestAccess);
const mockedDisconnect = vi.mocked(disconnect);
const mockedSignMessage = vi.mocked(signMessage);
const SIGNED_MESSAGE = 'A'.repeat(88);

function mockConnectedWallet(address: string = TEST_ADDRESS): void {
  mockedIsConnected.mockResolvedValue({ isConnected: true });
  mockedIsAllowed.mockResolvedValue({ isAllowed: true });
  mockedGetAddress.mockResolvedValue({ address });
  mockedGetNetwork.mockResolvedValue(TESTNET);
}

function renderWalletPage(): HTMLElement {
  window.history.pushState({}, '', '/wallet');
  render(<App />);
  return screen.getByRole('main');
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedIsConnected.mockResolvedValue({ isConnected: true });
  mockedIsAllowed.mockResolvedValue({ isAllowed: false });
  mockedGetAddress.mockResolvedValue({ address: '' });
  mockedGetNetwork.mockResolvedValue(TESTNET);
  mockedRequestAccess.mockImplementation(async () => {
    mockedIsAllowed.mockResolvedValue({ isAllowed: true });
    mockedGetAddress.mockResolvedValue({ address: TEST_ADDRESS });
    return { address: TEST_ADDRESS };
  });
  mockedDisconnect.mockResolvedValue({});
  mockedSignMessage.mockResolvedValue({
    signedMessage: SIGNED_MESSAGE,
    signerAddress: TEST_ADDRESS,
  });
  vi.spyOn(Horizon.Server.prototype, 'loadAccount').mockResolvedValue({
    subentry_count: 0,
    num_sponsoring: 0,
    num_sponsored: 0,
    balances: [{ asset_type: 'native', balance: '250.5000000', selling_liabilities: '0.0000000' }],
  } as never);
});

describe('Phase 5 wallet authentication', () => {
  it('connects, requests a challenge, signs it with the official API and shows the authenticated state', async () => {
    const user = userEvent.setup();
    const challenge = makeChallenge();
    const session = makeSession();
    const authFetch = createAuthFetch({
      challenge: () => ({ status: 200, body: challenge }),
      verify: () => ({ status: 200, body: session }),
    });
    vi.stubGlobal('fetch', authFetch.fetchMock);
    const main = renderWalletPage();

    await user.click(await within(main).findByRole('button', { name: 'Connect Freighter' }));

    expect(await within(main).findByText('Signed in', { selector: 'dd' })).toBeInTheDocument();
    expect(within(main).getByText('Session details')).toBeInTheDocument();
    expect(within(main).getAllByText('Signed in').length).toBeGreaterThanOrEqual(1);
    const toastRegion = screen.getByRole('region', { name: 'Notifications' });
    expect(within(toastRegion).getByText('Wallet connected')).toBeInTheDocument();
    expect(within(toastRegion).getByText('Signed in with wallet')).toBeInTheDocument();
    expect(within(toastRegion).getAllByText('Wallet connected')).toHaveLength(1);
    expect(within(main).getByText(TEST_ADDRESS)).toBeInTheDocument();
    expect(mockedSignMessage).toHaveBeenCalledWith(challenge.message, {
      address: TEST_ADDRESS,
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    });

    const challengeCall = authFetch.calls.find((call) => call.path === '/api/v1/auth/challenge');
    expect(challengeCall?.credentials).toBe('include');
    expect(challengeCall?.body).toEqual({
      publicKey: TEST_ADDRESS,
      network: 'testnet',
      purpose: 'LOGIN',
    });
    const verifyCall = authFetch.calls.find((call) => call.path === '/api/v1/auth/verify');
    expect(verifyCall?.credentials).toBe('include');
    expect(verifyCall?.body).toEqual({
      challengeId: challenge.challengeId,
      publicKey: TEST_ADDRESS,
      network: 'testnet',
      purpose: 'LOGIN',
      signedMessage: SIGNED_MESSAGE,
    });
  });

  it('restores a valid session on page refresh without asking for a signature', async () => {
    mockConnectedWallet();
    const session = makeSession();
    const authFetch = createAuthFetch({
      refresh: () => ({ status: 200, body: session }),
    });
    vi.stubGlobal('fetch', authFetch.fetchMock);
    const main = renderWalletPage();

    expect(await within(main).findByText('Signed in', { selector: 'dd' })).toBeInTheDocument();
    expect(within(main).getByText(TEST_ADDRESS)).toBeInTheDocument();
    expect(mockedSignMessage).not.toHaveBeenCalled();
    expect(authFetch.calls.map((call) => call.path)).toEqual(['/api/v1/auth/refresh']);
    expect(authFetch.calls[0]?.credentials).toBe('include');
    expect(useUiStore.getState().toasts).toHaveLength(0);
  });

  it('shows sign-in required when there is no valid restored session', async () => {
    mockConnectedWallet();
    const authFetch = createAuthFetch({
      refresh: () => ({
        status: 401,
        body: { error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' } },
      }),
    });
    vi.stubGlobal('fetch', authFetch.fetchMock);
    const main = renderWalletPage();

    expect(
      await within(main).findByText('Sign-in required', {
        selector: '.wallet-auth-status__title',
      }),
    ).toBeInTheDocument();
    expect(within(main).getByText('Not signed in', { selector: 'dd' })).toBeInTheDocument();
    expect(within(main).getByRole('button', { name: 'Sign in with wallet' })).toBeInTheDocument();
  });

  it('handles a signature rejection without creating a session and allows another attempt', async () => {
    const user = userEvent.setup();
    mockConnectedWallet();
    mockedSignMessage.mockResolvedValue({
      signedMessage: null,
      signerAddress: '',
      error: { code: -4, message: 'User rejected the request.' },
    } as never);
    const authFetch = createAuthFetch({
      refresh: () => ({
        status: 401,
        body: { error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' } },
      }),
      challenge: () => ({ status: 200, body: makeChallenge() }),
    });
    vi.stubGlobal('fetch', authFetch.fetchMock);
    const main = renderWalletPage();

    const signIn = await within(main).findByRole('button', { name: 'Sign in with wallet' });
    await user.click(signIn);

    expect(await within(main).findByText('Signature request rejected')).toBeInTheDocument();
    expect(within(main).queryByText('Signed in', { selector: 'dd' })).not.toBeInTheDocument();
    expect(within(main).getByRole('button', { name: 'Try sign-in again' })).toBeInTheDocument();
    expect(authFetch.calls.some((call) => call.path === '/api/v1/auth/verify')).toBe(false);
    const toastRegion = screen.getByRole('region', { name: 'Notifications' });
    expect(await within(toastRegion).findByText('Signature request rejected')).toBeInTheDocument();
  });

  it('shows a notification when the wallet connection is rejected', async () => {
    const user = userEvent.setup();
    mockedRequestAccess.mockResolvedValue({
      address: '',
      error: { code: -4, message: 'User rejected the request' },
    });
    const authFetch = createAuthFetch({});
    vi.stubGlobal('fetch', authFetch.fetchMock);
    const main = renderWalletPage();

    await user.click(await within(main).findByRole('button', { name: 'Connect Freighter' }));

    const toastRegion = screen.getByRole('region', { name: 'Notifications' });
    expect(await within(toastRegion).findByText('Connection request rejected')).toBeInTheDocument();
    expect(within(main).queryByText('Signed in', { selector: 'dd' })).not.toBeInTheDocument();
  });

  it('handles an expired challenge before requesting a signature', async () => {
    const user = userEvent.setup();
    mockConnectedWallet();
    const authFetch = createAuthFetch({
      refresh: () => ({
        status: 401,
        body: { error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' } },
      }),
      challenge: () => ({
        status: 200,
        body: makeChallenge({ expiresAt: new Date(Date.now() - 1000).toISOString() }),
      }),
    });
    vi.stubGlobal('fetch', authFetch.fetchMock);
    const main = renderWalletPage();

    await user.click(await within(main).findByRole('button', { name: 'Sign in with wallet' }));

    expect(await within(main).findByText('Challenge expired')).toBeInTheDocument();
    expect(mockedSignMessage).not.toHaveBeenCalled();
    expect(authFetch.calls.some((call) => call.path === '/api/v1/auth/verify')).toBe(false);
  });

  it('shows a server signature verification failure and does not authenticate', async () => {
    const user = userEvent.setup();
    mockConnectedWallet();
    const authFetch = createAuthFetch({
      refresh: () => ({
        status: 401,
        body: { error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' } },
      }),
      challenge: () => ({ status: 200, body: makeChallenge() }),
      verify: () => ({
        status: 401,
        body: { error: { code: 'INVALID_SIGNATURE', message: 'Could not verify the signature.' } },
      }),
    });
    vi.stubGlobal('fetch', authFetch.fetchMock);
    const main = renderWalletPage();

    await user.click(await within(main).findByRole('button', { name: 'Sign in with wallet' }));

    expect(await within(main).findByText('Signature could not be verified')).toBeInTheDocument();
    expect(within(main).queryByText('Signed in', { selector: 'dd' })).not.toBeInTheDocument();
    const toastRegion = screen.getByRole('region', { name: 'Notifications' });
    expect(
      await within(toastRegion).findByText('Signature could not be verified'),
    ).toBeInTheDocument();
  });

  it('shows a rate-limit message when challenge creation is limited', async () => {
    const user = userEvent.setup();
    mockConnectedWallet();
    const authFetch = createAuthFetch({
      refresh: () => ({
        status: 401,
        body: { error: { code: 'UNAUTHENTICATED', message: 'Authentication is required.' } },
      }),
      challenge: () => ({
        status: 429,
        body: { error: { code: 'RATE_LIMITED', message: 'Too many requests.' } },
      }),
    });
    vi.stubGlobal('fetch', authFetch.fetchMock);
    const main = renderWalletPage();

    await user.click(await within(main).findByRole('button', { name: 'Sign in with wallet' }));

    expect(await within(main).findByText('Too many sign-in attempts')).toBeInTheDocument();
    expect(mockedSignMessage).not.toHaveBeenCalled();
  });

  it('revokes the session and clears authenticated state when the wallet account changes', async () => {
    mockConnectedWallet();
    const session = makeSession();
    const authFetch = createAuthFetch({
      refresh: () => ({ status: 200, body: session }),
      logout: () => ({ status: 204 }),
    });
    vi.stubGlobal('fetch', authFetch.fetchMock);
    const main = renderWalletPage();

    expect(await within(main).findByText('Signed in', { selector: 'dd' })).toBeInTheDocument();

    await act(async () => {
      await useWalletStore.getState().handleWalletChange({
        address: SECOND_ADDRESS,
        network: 'TESTNET',
        networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
      });
    });

    const state = useWalletStore.getState();
    expect(state.status).toBe('disconnected');
    expect(state.address).toBeNull();
    expect(state.authStatus).toBe('idle');
    expect(state.sessionExpiresAt).toBeNull();
    expect(state.sessionNotice).toBe('account_changed');
    const logoutCall = authFetch.calls.find((call) => call.path === '/api/v1/auth/logout');
    expect(logoutCall?.method).toBe('POST');
    expect(logoutCall?.authorization).toBe('Bearer access-token-1');
    expect(logoutCall?.credentials).toBe('include');
    expect(await within(main).findByText('Wallet account changed')).toBeInTheDocument();
    expect(within(main).queryByText('Signed in', { selector: 'dd' })).not.toBeInTheDocument();
  });

  it('revokes the session and blocks a wallet when the network changes away from Testnet', async () => {
    mockConnectedWallet();
    const authFetch = createAuthFetch({
      refresh: () => ({ status: 200, body: makeSession() }),
      logout: () => ({ status: 204 }),
    });
    vi.stubGlobal('fetch', authFetch.fetchMock);
    const main = renderWalletPage();
    expect(await within(main).findByText('Signed in', { selector: 'dd' })).toBeInTheDocument();

    await act(async () => {
      await useWalletStore.getState().handleWalletChange({
        address: TEST_ADDRESS,
        network: MAINNET.network,
        networkPassphrase: MAINNET.networkPassphrase,
      });
    });

    const state = useWalletStore.getState();
    expect(state.status).toBe('wrong_network');
    expect(state.walletNetwork).toBe('PUBLIC');
    expect(state.authStatus).toBe('idle');
    expect(state.sessionNotice).toBe('network_changed');
    expect(authFetch.calls.some((call) => call.path === '/api/v1/auth/logout')).toBe(true);
    expect(await within(main).findByText('Testnet required')).toBeInTheDocument();
    expect(within(main).getByText('Wallet network changed')).toBeInTheDocument();
  });

  it('disconnect revokes the session and offers a retry when server logout fails', async () => {
    const user = userEvent.setup();
    mockConnectedWallet();
    let logoutAttempts = 0;
    const authFetch = createAuthFetch({
      refresh: () => ({ status: 200, body: makeSession() }),
      logout: () => {
        logoutAttempts += 1;
        return logoutAttempts === 1
          ? {
              status: 503,
              body: { error: { code: 'NETWORK_UNAVAILABLE', message: 'Unavailable.' } },
            }
          : { status: 204 };
      },
    });
    vi.stubGlobal('fetch', authFetch.fetchMock);
    const main = renderWalletPage();
    expect(await within(main).findByText('Signed in', { selector: 'dd' })).toBeInTheDocument();

    await user.click(within(main).getByRole('button', { name: 'Disconnect' }));

    expect(
      await within(main).findByText('Server session could not be confirmed as ended'),
    ).toBeInTheDocument();
    expect(mockedDisconnect).toHaveBeenCalledTimes(1);
    expect(within(main).getByText('Not connected')).toBeInTheDocument();
    const firstLogout = authFetch.calls.find((call) => call.path === '/api/v1/auth/logout');
    expect(firstLogout?.authorization).toBe('Bearer access-token-1');

    await user.click(within(main).getByRole('button', { name: 'Retry sign-out' }));
    await waitFor(() =>
      expect(
        within(main).queryByText('Server session could not be confirmed as ended'),
      ).not.toBeInTheDocument(),
    );
    expect(logoutAttempts).toBe(2);
  });

  it('revokes a restored session that belongs to a different wallet account', async () => {
    mockConnectedWallet();
    const foreignSession = makeSession(SECOND_ADDRESS, { accessToken: 'foreign-token' });
    const authFetch = createAuthFetch({
      refresh: () => ({ status: 200, body: foreignSession }),
      logout: () => ({ status: 204 }),
    });
    vi.stubGlobal('fetch', authFetch.fetchMock);
    const main = renderWalletPage();

    expect(await within(main).findByText('Session did not match this wallet')).toBeInTheDocument();
    expect(within(main).queryByText('Signed in', { selector: 'dd' })).not.toBeInTheDocument();
    const logoutCall = authFetch.calls.find((call) => call.path === '/api/v1/auth/logout');
    expect(logoutCall?.authorization).toBe('Bearer foreign-token');
    expect(useWalletStore.getState().authStatus).toBe('unauthenticated');
  });
});
