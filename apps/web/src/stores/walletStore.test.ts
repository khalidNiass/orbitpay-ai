import { StrKey } from '@stellar/stellar-sdk';
import {
  disconnect,
  getAddress,
  getNetwork,
  isAllowed,
  isConnected,
  requestAccess,
} from '@stellar/varial-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWalletStore } from './walletStore';
import { useUiStore } from './uiStore';
import { TESTNET_NETWORK_PASSPHRASE } from '../lib/stellar/network';

const WALLET_ADDRESS = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(7));
const OTHER_ADDRESS = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(9));
const MAINNET_PASSPHRASE = 'Public Global Stellar Network ; September 2015';

const mockedIsConnected = vi.mocked(isConnected);
const mockedIsAllowed = vi.mocked(isAllowed);
const mockedGetAddress = vi.mocked(getAddress);
const mockedGetNetwork = vi.mocked(getNetwork);
const mockedRequestAccess = vi.mocked(requestAccess);
const mockedDisconnect = vi.mocked(disconnect);

function connectedWallet(): void {
  mockedIsConnected.mockResolvedValue({ isConnected: true } as never);
  mockedIsAllowed.mockResolvedValue({ isAllowed: true } as never);
  mockedGetAddress.mockResolvedValue({ address: WALLET_ADDRESS } as never);
  mockedGetNetwork.mockResolvedValue({
    network: 'TESTNET',
    networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
  } as never);
}

beforeEach(() => {
  mockedIsConnected.mockResolvedValue({ isConnected: false } as never);
  mockedIsAllowed.mockResolvedValue({ isAllowed: false } as never);
  mockedGetAddress.mockResolvedValue({ address: '' } as never);
  mockedGetNetwork.mockResolvedValue({
    network: 'TESTNET',
    networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
  } as never);
  mockedRequestAccess.mockResolvedValue({ address: WALLET_ADDRESS } as never);
  mockedDisconnect.mockResolvedValue({} as never);
});

describe('wallet store detection', () => {
  it('reports the extension as unavailable when it is not connected', async () => {
    await useWalletStore.getState().checkWallet();
    expect(useWalletStore.getState().status).toBe('unavailable');
  });

  it('reports disconnected when no account is authorized', async () => {
    mockedIsConnected.mockResolvedValue({ isConnected: true } as never);
    await useWalletStore.getState().checkWallet();
    expect(useWalletStore.getState().status).toBe('disconnected');
  });

  it('reports an invalid authorized address without connecting', async () => {
    mockedIsConnected.mockResolvedValue({ isConnected: true } as never);
    mockedIsAllowed.mockResolvedValue({ isAllowed: true } as never);
    mockedGetAddress.mockResolvedValue({ address: 'not-a-stellar-key' } as never);
    await useWalletStore.getState().checkWallet();
    const state = useWalletStore.getState();
    expect(state.status).toBe('error');
    expect(state.errorCode).toBe('invalid_address');
  });

  it('reports wrong_network when the wallet is on Mainnet', async () => {
    connectedWallet();
    mockedGetNetwork.mockResolvedValue({
      network: 'PUBLIC',
      networkPassphrase: MAINNET_PASSPHRASE,
    } as never);
    await useWalletStore.getState().checkWallet();
    const state = useWalletStore.getState();
    expect(state.status).toBe('wrong_network');
    expect(state.walletNetwork).toBe('PUBLIC');
    expect(state.address).toBe(WALLET_ADDRESS);
  });

  it('reports rejected when the user declines a connect request', async () => {
    mockedIsConnected.mockResolvedValue({ isConnected: true } as never);
    mockedRequestAccess.mockResolvedValue({
      error: { code: -4, message: 'User rejected the request' },
    } as never);
    await useWalletStore.getState().connectWallet();
    const state = useWalletStore.getState();
    expect(state.status).toBe('rejected');
    expect(state.errorCode).toBe('user_rejected');
  });

  it('reports unavailable on connect when the extension is missing', async () => {
    await useWalletStore.getState().connectWallet();
    expect(useWalletStore.getState().status).toBe('unavailable');
    expect(useUiStore.getState().toasts.length).toBe(1);
  });
});

describe('wallet store disconnect and notice handling', () => {
  it('disconnects an unauthenticated wallet and shows a success notice', async () => {
    await useWalletStore.getState().disconnectWallet();
    const state = useWalletStore.getState();
    expect(state.status).toBe('disconnected');
    expect(state.disconnectError).toBe(false);
    expect(state.logoutError).toBe(false);
    expect(useUiStore.getState().toasts.length).toBe(1);
  });

  it('records a disconnect error when the extension fails', async () => {
    mockedDisconnect.mockRejectedValue(new Error('extension gone'));
    await useWalletStore.getState().disconnectWallet();
    const state = useWalletStore.getState();
    expect(state.disconnectError).toBe(true);
    expect(useUiStore.getState().toasts.length).toBe(0);
  });

  it('keeps a failed logout for retry when the account changes', async () => {
    useWalletStore.setState({
      status: 'connected',
      address: WALLET_ADDRESS,
      authStatus: 'authenticated',
      accessToken: 'test-access-token',
      sessionExpiresAt: '2026-12-25T00:00:00.000Z',
    });

    await useWalletStore.getState().handleWalletChange({
      address: OTHER_ADDRESS,
      network: 'TESTNET',
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    });

    const state = useWalletStore.getState();
    expect(state.status).toBe('disconnected');
    expect(state.sessionNotice).toBe('account_changed');
    expect(state.logoutError).toBe(true);
    expect(state.logoutRetryExpiresAt).toBe('2026-12-25T00:00:00.000Z');
  });

  it('ignores wallet changes while no wallet is connected', async () => {
    await useWalletStore.getState().handleWalletChange({
      address: OTHER_ADDRESS,
      network: 'TESTNET',
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    });
    expect(useWalletStore.getState().status).toBe('idle');
  });

  it('moves to wrong_network when the wallet switches to Mainnet', async () => {
    useWalletStore.setState({
      status: 'connected',
      address: WALLET_ADDRESS,
      walletNetwork: 'TESTNET',
    });

    await useWalletStore.getState().handleWalletChange({
      address: WALLET_ADDRESS,
      network: 'PUBLIC',
      networkPassphrase: MAINNET_PASSPHRASE,
    });

    const state = useWalletStore.getState();
    expect(state.status).toBe('wrong_network');
    expect(state.walletNetwork).toBe('PUBLIC');
    expect(state.sessionNotice).toBe('network_changed');
  });

  it('sets a balance error when the wallet network cannot be read', async () => {
    useWalletStore.setState({ status: 'connected', address: WALLET_ADDRESS });
    mockedGetNetwork.mockRejectedValue(new Error('network unavailable'));
    await useWalletStore.getState().refreshBalances();
    const state = useWalletStore.getState();
    expect(state.balanceStatus).toBe('error');
    expect(state.balanceErrorCode).toBe('network_unavailable');
  });

  it('expires only an authenticated session and dismisses notices', () => {
    useWalletStore.getState().expireSession();
    expect(useWalletStore.getState().authStatus).toBe('idle');

    useWalletStore.setState({ authStatus: 'authenticated' });
    useWalletStore.getState().expireSession();
    expect(useWalletStore.getState().authStatus).toBe('unauthenticated');

    useWalletStore.setState({ sessionNotice: 'account_changed' });
    useWalletStore.getState().dismissSessionNotice();
    expect(useWalletStore.getState().sessionNotice).toBe('none');
  });
});
