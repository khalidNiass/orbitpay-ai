import { StrKey } from '@stellar/stellar-sdk';
import {
  disconnect,
  getAddress,
  getNetwork,
  isAllowed,
  isConnected,
  requestAccess,
  signMessage,
} from '@stellar/varial-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUiStore } from './uiStore';
import { useWalletStore } from './walletStore';
import { TESTNET_NETWORK_PASSPHRASE } from '../lib/stellar/network';
import {
  MAINNET,
  SECOND_ADDRESS,
  TESTNET,
  createAuthFetch,
  makeChallenge,
  makeSession,
} from '../test/authMocks';

const WALLET_ADDRESS = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(7));

const mockedIsConnected = vi.mocked(isConnected);
const mockedIsAllowed = vi.mocked(isAllowed);
const mockedGetAddress = vi.mocked(getAddress);
const mockedGetNetwork = vi.mocked(getNetwork);
const mockedRequestAccess = vi.mocked(requestAccess);
const mockedSignMessage = vi.mocked(signMessage);
const mockedDisconnect = vi.mocked(disconnect);

function connectedWallet(): void {
  mockedIsConnected.mockResolvedValue({ isConnected: true } as never);
  mockedIsAllowed.mockResolvedValue({ isAllowed: true } as never);
  mockedGetAddress.mockResolvedValue({ address: WALLET_ADDRESS } as never);
  mockedGetNetwork.mockResolvedValue(TESTNET as never);
}

function signedWallet(): void {
  mockedSignMessage.mockResolvedValue({
    signedMessage: 'signed-message',
    signerAddress: WALLET_ADDRESS,
  } as never);
}

function mockAuth(
  handlers: Parameters<typeof createAuthFetch>[0] = {
    challenge: () => ({ status: 200, body: makeChallenge() }),
    verify: () => ({ status: 200, body: makeSession(WALLET_ADDRESS) }),
    refresh: () => ({ status: 200, body: makeSession(WALLET_ADDRESS) }),
    logout: () => ({ status: 204 }),
  },
) {
  const auth = createAuthFetch(handlers);
  vi.stubGlobal('fetch', auth.fetchMock);
  return auth;
}

async function connectAndSignIn(): Promise<void> {
  connectedWallet();
  signedWallet();
  mockAuth();
  await useWalletStore.getState().connectWallet();
}

beforeEach(() => {
  mockedIsConnected.mockResolvedValue({ isConnected: false } as never);
  mockedIsAllowed.mockResolvedValue({ isAllowed: false } as never);
  mockedGetAddress.mockResolvedValue({ address: '' } as never);
  mockedGetNetwork.mockResolvedValue(TESTNET as never);
  mockedRequestAccess.mockResolvedValue({ address: WALLET_ADDRESS } as never);
  mockedSignMessage.mockResolvedValue({ signedMessage: null, signerAddress: '' } as never);
  mockedDisconnect.mockResolvedValue({} as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('wallet store sign-in failures', () => {
  it('signs in and records the session after a successful challenge', async () => {
    await connectAndSignIn();

    const state = useWalletStore.getState();
    expect(state.status).toBe('connected');
    expect(state.authStatus).toBe('authenticated');
    expect(state.accessToken).toBe('access-token-1');
    expect(state.authAddress).toBe(WALLET_ADDRESS);
    expect(state.sessionNotice).toBe('none');
  });

  it('keeps the wallet connected but not signed in when the challenge is rate limited', async () => {
    connectedWallet();
    signedWallet();
    mockAuth({
      challenge: () => ({
        status: 429,
        body: { error: { code: 'RATE_LIMITED', message: 'Too many requests.' } },
      }),
    });

    await useWalletStore.getState().connectWallet();

    const state = useWalletStore.getState();
    expect(state.status).toBe('connected');
    expect(state.authStatus).toBe('error');
    expect(state.authErrorCode).toBe('rate_limited');
    expect(state.accessToken).toBeNull();
  });

  it('treats a challenge service failure as unavailable service', async () => {
    connectedWallet();
    signedWallet();
    mockAuth({
      challenge: () => ({
        status: 503,
        body: { error: { code: 'NETWORK_UNAVAILABLE', message: 'Down.' } },
      }),
    });

    await useWalletStore.getState().connectWallet();

    expect(useWalletStore.getState().authErrorCode).toBe('service_unavailable');
  });

  it('shows the network error state when the challenge request cannot reach the API', async () => {
    connectedWallet();
    signedWallet();
    const fetchMock = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', fetchMock);

    await useWalletStore.getState().connectWallet();

    expect(useWalletStore.getState().authErrorCode).toBe('network_error');
  });

  it('marks a rejected wallet signature without starting a session', async () => {
    connectedWallet();
    mockAuth();
    mockedSignMessage.mockResolvedValue({
      error: { code: -4, message: 'User rejected the request' },
    } as never);

    await useWalletStore.getState().connectWallet();

    const state = useWalletStore.getState();
    expect(state.authStatus).toBe('rejected');
    expect(state.authErrorCode).toBe('signature_rejected');
    expect(state.accessToken).toBeNull();
  });

  it('marks an invalid signature from the API as an error', async () => {
    connectedWallet();
    signedWallet();
    mockAuth({
      challenge: () => ({ status: 200, body: makeChallenge() }),
      verify: () => ({
        status: 400,
        body: { error: { code: 'INVALID_SIGNATURE', message: 'Signature rejected.' } },
      }),
    });

    await useWalletStore.getState().connectWallet();

    const state = useWalletStore.getState();
    expect(state.authStatus).toBe('error');
    expect(state.authErrorCode).toBe('invalid_signature');
  });

  it('treats an expired challenge as expired and never verifies it', async () => {
    connectedWallet();
    signedWallet();
    const auth = mockAuth({
      challenge: () => ({
        status: 200,
        body: makeChallenge({ expiresAt: new Date(Date.now() - 1_000).toISOString() }),
      }),
    });

    await useWalletStore.getState().connectWallet();

    const state = useWalletStore.getState();
    expect(state.authStatus).toBe('expired');
    expect(state.authErrorCode).toBe('challenge_expired');
    expect(auth.calls.some((call) => call.path.endsWith('/verify'))).toBe(false);
  });
});

describe('wallet store session recovery', () => {
  it('clears a mismatched restored session and asks the user to sign in again', async () => {
    connectedWallet();
    mockAuth({
      refresh: () => ({ status: 200, body: makeSession(SECOND_ADDRESS) }),
      logout: () => ({ status: 204 }),
    });

    await useWalletStore.getState().checkWallet();

    const state = useWalletStore.getState();
    expect(state.status).toBe('connected');
    expect(state.authStatus).toBe('unauthenticated');
    expect(state.sessionNotice).toBe('session_mismatch');
    expect(state.accessToken).toBeNull();
  });

  it('restores an existing Testnet session on load', async () => {
    connectedWallet();
    mockAuth();

    await useWalletStore.getState().checkWallet();

    const state = useWalletStore.getState();
    expect(state.authStatus).toBe('authenticated');
    expect(state.sessionNotice).toBe('none');
  });

  it('reports an error state when the session refresh fails with a server error', async () => {
    connectedWallet();
    mockAuth({
      refresh: () => ({
        status: 503,
        body: { error: { code: 'NETWORK_UNAVAILABLE', message: 'Down.' } },
      }),
    });

    await useWalletStore.getState().checkWallet();

    const state = useWalletStore.getState();
    expect(state.authStatus).toBe('error');
    expect(state.authErrorCode).toBe('service_unavailable');
  });

  it('retries a failed logout and clears the retry state when it succeeds', async () => {
    useWalletStore.setState({
      status: 'connected',
      address: WALLET_ADDRESS,
      authStatus: 'authenticated',
      accessToken: 'test-access-token',
      logoutError: true,
    });
    mockAuth({ logout: () => ({ status: 204 }) });

    await useWalletStore.getState().retryLogout();

    const state = useWalletStore.getState();
    expect(state.logoutError).toBe(false);
    expect(state.isDisconnecting).toBe(false);
    expect(state.logoutRetryExpiresAt).toBeNull();
  });

  it('keeps the logout error when the retry also fails', async () => {
    useWalletStore.setState({
      status: 'connected',
      address: WALLET_ADDRESS,
      authStatus: 'authenticated',
      accessToken: 'test-access-token',
      logoutError: true,
    });
    mockAuth({ logout: () => ({ status: 500, body: { error: { code: 'X', message: 'x' } } }) });

    await useWalletStore.getState().retryLogout();

    expect(useWalletStore.getState().logoutError).toBe(true);
  });
});

describe('wallet store network changes', () => {
  it('signs the user out when a balance refresh finds Mainnet', async () => {
    useWalletStore.setState({
      status: 'connected',
      address: WALLET_ADDRESS,
      walletNetwork: 'TESTNET',
      authStatus: 'authenticated',
      accessToken: 'test-access-token',
    });
    mockedGetNetwork.mockResolvedValue(MAINNET as never);
    mockAuth({ logout: () => ({ status: 204 }) });

    await useWalletStore.getState().refreshBalances();

    const state = useWalletStore.getState();
    expect(state.status).toBe('wrong_network');
    expect(state.walletNetwork).toBe('PUBLIC');
    expect(state.authStatus).toBe('idle');
    expect(state.sessionNotice).toBe('network_changed');
    expect(state.accessToken).toBeNull();
  });

  it('returns to Testnet detection after the wallet switches back', async () => {
    useWalletStore.setState({
      status: 'wrong_network',
      address: WALLET_ADDRESS,
      walletNetwork: 'PUBLIC',
    });
    connectedWallet();
    mockAuth();

    await useWalletStore.getState().handleWalletChange({
      address: WALLET_ADDRESS,
      network: 'TESTNET',
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    });

    const state = useWalletStore.getState();
    expect(state.status).toBe('connected');
    expect(state.authStatus).toBe('authenticated');
    expect(useUiStore.getState().toasts.length).toBeGreaterThan(0);
  });

  it('keeps the wrong network state and updates the reported network', async () => {
    useWalletStore.setState({
      status: 'wrong_network',
      address: WALLET_ADDRESS,
      walletNetwork: 'PUBLIC',
    });

    await useWalletStore.getState().handleWalletChange({
      address: WALLET_ADDRESS,
      network: 'FUTURENET',
      networkPassphrase: 'Test SDF Future Network ; October 2022',
    });

    expect(useWalletStore.getState().walletNetwork).toBe('FUTURENET');
    expect(useWalletStore.getState().sessionNotice).toBe('none');
  });
});

describe('wallet store configuration and guard rails', () => {
  it('reports a configuration error before it calls Freighter', async () => {
    vi.stubEnv('VITE_STELLAR_NETWORK', 'public');
    const isAvailable = vi.spyOn(
      await import('../lib/wallet/freighter'),
      'freighterAdapter',
      'get',
    );

    await useWalletStore.getState().checkWallet();

    const state = useWalletStore.getState();
    expect(state.status).toBe('config_error');
    expect(state.errorCode).toBe('config_error');
    isAvailable.mockRestore();
  });

  it('ignores a second connect request while one is in progress', async () => {
    connectedWallet();
    signedWallet();
    mockAuth();

    const first = useWalletStore.getState().connectWallet();
    await useWalletStore.getState().connectWallet();
    await first;

    expect(useWalletStore.getState().status).toBe('connected');
  });

  it('does not refresh balances when no wallet is connected', async () => {
    await useWalletStore.getState().refreshBalances();
    expect(useWalletStore.getState().balanceStatus).toBe('idle');
  });

  it('shows a warning toast when a signature is rejected', async () => {
    connectedWallet();
    mockAuth();
    mockedSignMessage.mockResolvedValue({
      error: { code: -4, message: 'User declined to sign' },
    } as never);

    await useWalletStore.getState().connectWallet();

    const toasts = useUiStore.getState().toasts;
    expect(toasts.some((toast) => toast.variant === 'warning')).toBe(true);
  });
});
