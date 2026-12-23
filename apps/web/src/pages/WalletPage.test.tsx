import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Horizon, NetworkError, NotFoundError, StrKey } from '@stellar/stellar-sdk';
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

const WALLET_ADDRESS = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(7));
const USDC_ISSUER = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(9));

const mockedIsConnected = vi.mocked(isConnected);
const mockedIsAllowed = vi.mocked(isAllowed);
const mockedGetAddress = vi.mocked(getAddress);
const mockedGetNetwork = vi.mocked(getNetwork);
const mockedRequestAccess = vi.mocked(requestAccess);
const mockedDisconnect = vi.mocked(disconnect);

const TESTNET = {
  network: 'TESTNET',
  networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
};
const MAINNET = {
  network: 'PUBLIC',
  networkPassphrase: 'Public Global Stellar Network ; September 2015',
};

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

function renderWalletPage(): HTMLElement {
  window.history.pushState({}, '', '/wallet');
  render(<App />);
  return screen.getByRole('main');
}

function mockExistingTestnetWallet(): void {
  mockedIsConnected.mockResolvedValue({ isConnected: true });
  mockedIsAllowed.mockResolvedValue({ isAllowed: true });
  mockedGetAddress.mockResolvedValue({ address: WALLET_ADDRESS });
  mockedGetNetwork.mockResolvedValue(TESTNET);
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

describe('Wallet page Freighter flows', () => {
  it('shows the unavailable state when Freighter is not installed', async () => {
    mockedIsConnected.mockResolvedValue({ isConnected: false });
    const main = renderWalletPage();

    expect(await within(main).findByText('Freighter was not found')).toBeInTheDocument();
    expect(mockedRequestAccess).not.toHaveBeenCalled();
  });

  it('connects, verifies Testnet, shows the address and real XLM balance, and blocks USDC without an issuer', async () => {
    const user = userEvent.setup();
    const main = renderWalletPage();

    const connectButton = await within(main).findByRole('button', {
      name: 'Connect Freighter',
    });
    await user.click(connectButton);

    expect(await within(main).findByText(WALLET_ADDRESS)).toBeInTheDocument();
    expect(within(main).getByText('Wallet connected')).toBeInTheDocument();
    expect(await within(main).findByText(/249\.5000000/)).toBeInTheDocument();
    expect(within(main).getByText(/250\.5000000/)).toBeInTheDocument();
    expect(within(main).getByText('USDC issuer not approved')).toBeInTheDocument();
    expect(within(main).getByText('Not configured')).toBeInTheDocument();
    expect(within(main).getByText('Freighter / Varial')).toBeInTheDocument();
    expect(within(main).getByRole('link', { name: 'View on Stellar Explorer' })).toHaveAttribute(
      'href',
      `https://stellar.expert/explorer/testnet/account/${WALLET_ADDRESS}`,
    );
    expect(within(main).getByRole('button', { name: 'Copy address' })).toBeInTheDocument();
    expect(within(main).getByRole('button', { name: 'Refresh balances' })).toBeInTheDocument();
    expect(within(main).getByRole('heading', { name: 'Assets' })).toBeInTheDocument();
    expect(within(main).getByText('Testnet verification')).toBeInTheDocument();
    expect(within(main).getByText('Verified')).toBeInTheDocument();
    expect(main).not.toHaveTextContent('OrbitPay AI verified a signed challenge');
    expect(main).not.toHaveTextContent('This wallet is connected on Stellar Testnet.');
    expect(main).not.toHaveTextContent('Non-custodial by design');
    expect(within(main).queryByText(/42\.0000000/)).not.toBeInTheDocument();
    expect(mockedRequestAccess).toHaveBeenCalledTimes(1);
  });

  it('restores an already-authorized Testnet wallet on page load', async () => {
    mockExistingTestnetWallet();
    const main = renderWalletPage();

    expect(await within(main).findByText(WALLET_ADDRESS)).toBeInTheDocument();
    expect(await within(main).findByText(/249\.5000000/)).toBeInTheDocument();
    expect(within(main).getByText(/250\.5000000/)).toBeInTheDocument();
    expect(mockedRequestAccess).not.toHaveBeenCalled();
  });

  it('shows a loading state while the live balance request is pending', async () => {
    mockExistingTestnetWallet();
    let resolveAccount: ((value: never) => void) | undefined;
    const pending = new Promise<never>((resolve) => {
      resolveAccount = resolve;
    });
    vi.spyOn(Horizon.Server.prototype, 'loadAccount').mockReturnValue(pending);
    const main = renderWalletPage();

    expect(await within(main).findByText('Loading live Testnet balances…')).toBeInTheDocument();
    resolveAccount?.(accountWith([{ asset_type: 'native', balance: '2.0000000' }]));
    expect(await within(main).findByText(/1\.0000000/)).toBeInTheDocument();
    expect(within(main).getByText(/2\.0000000/)).toBeInTheDocument();
  });

  it('shows the rejected state when the user rejects wallet access', async () => {
    const user = userEvent.setup();
    mockedRequestAccess.mockResolvedValue({
      address: '',
      error: { code: -4, message: 'User rejected the request' },
    });
    const main = renderWalletPage();

    await user.click(await within(main).findByRole('button', { name: 'Connect Freighter' }));
    expect(await within(main).findByText('Connection request rejected')).toBeInTheDocument();
    expect(within(main).queryByText(WALLET_ADDRESS)).not.toBeInTheDocument();
  });

  it('handles a Mainnet wallet as a blocking network mismatch without reading balances', async () => {
    mockExistingTestnetWallet();
    mockedGetNetwork.mockResolvedValue(MAINNET);
    const loadAccount = vi.spyOn(Horizon.Server.prototype, 'loadAccount');
    const main = renderWalletPage();

    expect(await within(main).findByText('Testnet required')).toBeInTheDocument();
    expect(within(main).getByText('Stellar Mainnet')).toBeInTheDocument();
    expect(within(main).getByText(WALLET_ADDRESS)).toBeInTheDocument();
    expect(within(main).queryByRole('heading', { name: 'Assets' })).not.toBeInTheDocument();
    expect(within(main).getByRole('button', { name: 'Check network' })).toBeInTheDocument();
    expect(loadAccount).not.toHaveBeenCalled();
  });

  it('shows a missing-account error without fabricated balances', async () => {
    mockExistingTestnetWallet();
    vi.spyOn(Horizon.Server.prototype, 'loadAccount').mockRejectedValue(
      new NotFoundError('Not Found', { status: 404 }),
    );
    const main = renderWalletPage();

    expect(await within(main).findByText('Testnet account not found')).toBeInTheDocument();
    expect(within(main).queryAllByText(/250\.5000000/)).toHaveLength(0);
  });

  it('shows a network error state when Horizon is unavailable', async () => {
    mockExistingTestnetWallet();
    vi.spyOn(Horizon.Server.prototype, 'loadAccount').mockRejectedValue(
      new NetworkError('Service Unavailable', { status: 503 }),
    );
    const main = renderWalletPage();

    expect(await within(main).findByText('Could not reach Stellar Testnet')).toBeInTheDocument();
    expect(within(main).queryAllByText(/250\.5000000/)).toHaveLength(0);
  });

  it('disconnects the wallet and clears the address and balances', async () => {
    const user = userEvent.setup();
    mockExistingTestnetWallet();
    const main = renderWalletPage();
    await within(main).findByText(/250\.5000000/);

    await user.click(within(main).getByRole('button', { name: 'Disconnect' }));
    const toastRegion = screen.getByRole('region', { name: 'Notifications' });
    expect(await within(toastRegion).findByText('Wallet disconnected')).toBeInTheDocument();

    await waitFor(() => expect(within(main).queryByText(WALLET_ADDRESS)).not.toBeInTheDocument());
    expect(
      await within(main).findByRole('button', { name: 'Connect Freighter' }),
    ).toBeInTheDocument();
    expect(within(main).queryAllByText(/250\.5000000/)).toHaveLength(0);
    expect(within(main).getByText('Not connected')).toBeInTheDocument();
    expect(mockedDisconnect).toHaveBeenCalledTimes(1);
  });

  it('shows the USDC balance when an explicitly configured issuer matches', async () => {
    vi.stubEnv('VITE_STELLAR_USDC_ISSUER', USDC_ISSUER);
    mockExistingTestnetWallet();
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
    const main = renderWalletPage();

    expect(await within(main).findByText(/42\.0000000/)).toBeInTheDocument();
    expect(within(main).queryByText('USDC issuer not approved')).not.toBeInTheDocument();
  });
});
