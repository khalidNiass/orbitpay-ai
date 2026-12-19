import {
  disconnect,
  getAddress,
  getNetwork,
  isAllowed,
  isConnected,
  requestAccess,
  signMessage,
  WatchWalletChanges,
} from '@stellar/varial-sdk';
import { StrKey } from '@stellar/stellar-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { freighterAdapter, WalletAdapterError } from './freighter';
import type { WalletChange } from './freighter';

const TEST_ADDRESS = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(7));

const mockedIsConnected = vi.mocked(isConnected);
const mockedIsAllowed = vi.mocked(isAllowed);
const mockedGetAddress = vi.mocked(getAddress);
const mockedGetNetwork = vi.mocked(getNetwork);
const mockedRequestAccess = vi.mocked(requestAccess);
const mockedDisconnect = vi.mocked(disconnect);
const mockedSignMessage = vi.mocked(signMessage);

async function expectWalletError(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(WalletAdapterError);
  await expect(promise).rejects.toMatchObject({ code });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedIsConnected.mockResolvedValue({ isConnected: false });
  mockedIsAllowed.mockResolvedValue({ isAllowed: false });
  mockedGetAddress.mockResolvedValue({ address: '' });
  mockedGetNetwork.mockResolvedValue({ network: '', networkPassphrase: '' });
  mockedRequestAccess.mockResolvedValue({ address: '' });
  mockedDisconnect.mockResolvedValue({});
  mockedSignMessage.mockResolvedValue({ signedMessage: 'c2ln', signerAddress: TEST_ADDRESS });
});

describe('Freighter adapter', () => {
  it('detects availability and treats extension errors as unavailable', async () => {
    mockedIsConnected.mockResolvedValue({ isConnected: true });
    await expect(freighterAdapter.isAvailable()).resolves.toBe(true);

    mockedIsConnected.mockResolvedValue({ isConnected: false });
    await expect(freighterAdapter.isAvailable()).resolves.toBe(false);

    mockedIsConnected.mockResolvedValue({
      isConnected: true,
      error: { code: -1, message: 'Extension error' },
    });
    await expect(freighterAdapter.isAvailable()).resolves.toBe(false);

    mockedIsConnected.mockRejectedValue(new Error('extension not found'));
    await expect(freighterAdapter.isAvailable()).resolves.toBe(false);
  });

  it('reads an authorized address without prompting when allowed', async () => {
    mockedIsAllowed.mockResolvedValue({ isAllowed: true });
    mockedGetAddress.mockResolvedValue({ address: TEST_ADDRESS });

    await expect(freighterAdapter.getAuthorizedAddress()).resolves.toBe(TEST_ADDRESS);
    expect(mockedGetAddress).toHaveBeenCalledTimes(1);
  });

  it('returns null when the app is not authorized', async () => {
    mockedIsAllowed.mockResolvedValue({ isAllowed: false });
    await expect(freighterAdapter.getAuthorizedAddress()).resolves.toBeNull();
    expect(mockedGetAddress).not.toHaveBeenCalled();
  });

  it('rejects an invalid address or a getAddress error', async () => {
    mockedIsAllowed.mockResolvedValue({ isAllowed: true });
    mockedGetAddress.mockResolvedValue({ address: 'GINVALID' });
    await expectWalletError(freighterAdapter.getAuthorizedAddress(), 'invalid_address');

    mockedGetAddress.mockResolvedValue({
      address: '',
      error: { code: -1, message: 'Wallet locked' },
    });
    await expectWalletError(freighterAdapter.getAuthorizedAddress(), 'freighter_error');
  });

  it('requests access through the official requestAccess API', async () => {
    mockedIsConnected.mockResolvedValue({ isConnected: true });
    mockedRequestAccess.mockResolvedValue({ address: TEST_ADDRESS });

    await expect(freighterAdapter.requestAccess()).resolves.toBe(TEST_ADDRESS);
    expect(mockedRequestAccess).toHaveBeenCalledTimes(1);
  });

  it('distinguishes user rejection from other access errors', async () => {
    mockedIsConnected.mockResolvedValue({ isConnected: true });
    mockedRequestAccess.mockResolvedValue({
      address: '',
      error: { code: -4, message: 'User rejected the request' },
    });
    await expectWalletError(freighterAdapter.requestAccess(), 'user_rejected');

    mockedRequestAccess.mockResolvedValue({
      address: '',
      error: { code: -1, message: 'The wallet encountered an internal error' },
    });
    await expectWalletError(freighterAdapter.requestAccess(), 'freighter_error');
  });

  it('fails closed when Freighter is unavailable or returns an invalid key', async () => {
    mockedIsConnected.mockResolvedValue({ isConnected: false });
    await expectWalletError(freighterAdapter.requestAccess(), 'freighter_unavailable');

    mockedIsConnected.mockResolvedValue({ isConnected: true });
    mockedRequestAccess.mockResolvedValue({ address: TEST_ADDRESS });
    await expect(freighterAdapter.requestAccess()).resolves.toBe(TEST_ADDRESS);

    mockedRequestAccess.mockResolvedValue({ address: 'not-a-key' });
    await expectWalletError(freighterAdapter.requestAccess(), 'invalid_address');
  });

  it('reads the active network and passphrase', async () => {
    mockedGetNetwork.mockResolvedValue({
      network: 'TESTNET',
      networkPassphrase: 'Test SDF Network ; September 2015',
    });
    await expect(freighterAdapter.getNetwork()).resolves.toEqual({
      network: 'TESTNET',
      networkPassphrase: 'Test SDF Network ; September 2015',
    });

    mockedGetNetwork.mockResolvedValue({
      network: '',
      networkPassphrase: '',
      error: { code: -1, message: 'Network unavailable' },
    });
    await expectWalletError(freighterAdapter.getNetwork(), 'freighter_error');
  });

  it('uses the official disconnect API and reports failures', async () => {
    await expect(freighterAdapter.disconnect()).resolves.toBeUndefined();

    mockedDisconnect.mockResolvedValue({
      error: { code: -1, message: 'Wallet locked' },
    });
    await expectWalletError(freighterAdapter.disconnect(), 'disconnect_failed');
  });

  it('signs a challenge through the official signMessage API', async () => {
    const message = 'Sign in to OrbitPay AI';
    const options = {
      address: TEST_ADDRESS,
      networkPassphrase: 'Test SDF Network ; September 2015',
    };
    await expect(freighterAdapter.signMessage(message, options)).resolves.toEqual({
      signedMessage: 'c2ln',
      signerAddress: TEST_ADDRESS,
    });
    expect(mockedSignMessage).toHaveBeenCalledWith(message, options);

    mockedSignMessage.mockResolvedValue({
      signedMessage: {
        toString: (encoding?: string) => (encoding === 'base64' ? 'YnVmZmVy' : 'x'),
      } as never,
      signerAddress: TEST_ADDRESS,
    });
    await expect(freighterAdapter.signMessage(message, options)).resolves.toEqual({
      signedMessage: 'YnVmZmVy',
      signerAddress: TEST_ADDRESS,
    });
  });

  it('distinguishes signature rejection from other signing errors', async () => {
    const options = {
      address: TEST_ADDRESS,
      networkPassphrase: 'Test SDF Network ; September 2015',
    };
    mockedSignMessage.mockResolvedValue({
      signedMessage: null,
      signerAddress: '',
      error: { code: -4, message: 'User rejected the request.' },
    });
    await expectWalletError(freighterAdapter.signMessage('message', options), 'user_rejected');

    mockedSignMessage.mockResolvedValue({
      signedMessage: null,
      signerAddress: '',
      error: { code: -1, message: 'Wallet locked.' },
    });
    await expectWalletError(freighterAdapter.signMessage('message', options), 'freighter_error');

    mockedSignMessage.mockResolvedValue({ signedMessage: null, signerAddress: TEST_ADDRESS });
    await expectWalletError(freighterAdapter.signMessage('message', options), 'freighter_error');
  });

  it('watches account and network changes and ignores invalid or error events', () => {
    const callbacks: Array<
      (params: {
        address: string;
        network: string;
        networkPassphrase: string;
        error?: { code: number; message: string };
      }) => void
    > = [];
    const watchSpy = vi.spyOn(WatchWalletChanges.prototype, 'watch').mockImplementation((cb) => {
      callbacks.push(cb as never);
      return {};
    });
    const stopSpy = vi
      .spyOn(WatchWalletChanges.prototype, 'stop')
      .mockImplementation(() => undefined);
    const changes: WalletChange[] = [];
    const stop = freighterAdapter.watchWalletChanges((change) => changes.push(change));

    expect(watchSpy).toHaveBeenCalledTimes(1);
    callbacks[0]?.({
      address: TEST_ADDRESS,
      network: 'TESTNET',
      networkPassphrase: 'Test SDF Network ; September 2015',
    });
    callbacks[0]?.({ address: '', network: 'TESTNET', networkPassphrase: 'x' });
    callbacks[0]?.({
      address: TEST_ADDRESS,
      network: 'TESTNET',
      networkPassphrase: 'x',
      error: { code: -1, message: 'Locked' },
    });
    expect(changes).toEqual([
      {
        address: TEST_ADDRESS,
        network: 'TESTNET',
        networkPassphrase: 'Test SDF Network ; September 2015',
      },
    ]);

    stop();
    stop();
    expect(stopSpy).toHaveBeenCalledTimes(1);
    watchSpy.mockRestore();
    stopSpy.mockRestore();
  });
});
