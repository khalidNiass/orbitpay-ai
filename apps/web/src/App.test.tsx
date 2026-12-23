import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Horizon, StrKey } from '@stellar/stellar-sdk';
import { getAddress, getNetwork, isAllowed, isConnected, requestAccess } from '@stellar/varial-sdk';
import { describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { TESTNET_NETWORK_PASSPHRASE } from './lib/stellar/network';

const routes: readonly { path: string; heading: string; nav?: string }[] = [
  { path: '/', heading: 'Send money with AI. Stay in control.' },
  { path: '/dashboard', heading: 'Overview', nav: 'Overview' },
  { path: '/assistant', heading: 'AI Assistant', nav: 'AI Assistant' },
  { path: '/send', heading: 'Send Payment', nav: 'Send Payment' },
  { path: '/transactions', heading: 'Transactions', nav: 'Transactions' },
  { path: '/wallet', heading: 'My Wallet', nav: 'Wallet' },
  { path: '/security', heading: 'Security', nav: 'Security' },
  { path: '/settings', heading: 'Settings', nav: 'Settings' },
  { path: '/support', heading: 'Help & Support', nav: 'Help' },
];

describe('Application routes', () => {
  it.each(routes)('renders $path with its heading and layout', async ({ path, heading, nav }) => {
    window.history.pushState({}, '', path);
    render(<App />);

    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument();

    if (path !== '/') {
      expect(
        screen.getByRole('navigation', { name: 'Application navigation' }),
      ).toBeInTheDocument();
      expect(
        within(screen.getByRole('complementary')).getByText(/Stellar Testnet only/),
      ).toBeInTheDocument();
      if (nav) {
        expect(screen.getByRole('link', { name: nav })).toHaveAttribute('aria-current', 'page');
      }
    }
  });

  it('opens the theme switch in the mobile navigation drawer and toggles theme', async () => {
    const user = userEvent.setup();
    window.history.pushState({}, '', '/dashboard');
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Open navigation' }));
    const drawer = screen.getByRole('dialog', { name: 'Open navigation' });
    const themeSwitch = within(drawer).getByRole('switch', { name: 'Dark mode' });

    expect(themeSwitch).toHaveAttribute('aria-checked', 'false');
    await user.click(themeSwitch);

    expect(themeSwitch).toHaveAttribute('aria-checked', 'true');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem('orbitpay.theme')).toBe('dark');
  });
});

describe('Landing page', () => {
  it('shows the approved early-preview landing content', () => {
    window.history.pushState({}, '', '/');
    render(<App />);

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'Send money with AI. Stay in control.',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('AI-POWERED PAYMENTS ON STELLAR')).toBeInTheDocument();
    expect(screen.getAllByText('Stellar Testnet · Mainnet not enabled').length).toBeGreaterThan(0);
    expect(
      screen.getByText('Stellar Testnet', { selector: '.landing-footer__bottom p' }),
    ).toBeInTheDocument();

    for (const id of ['features', 'journey', 'security', 'assets', 'final-cta']) {
      expect(document.getElementById(id)).not.toBeNull();
    }
    for (const id of ['how-it-works', 'stellar', 'pricing', 'faq']) {
      expect(document.getElementById(id)).toBeNull();
    }

    const journey = document.getElementById('journey');
    expect(journey).not.toBeNull();
    expect(journey).toHaveTextContent('From payment instructions to verified transactions.');
    expect(journey).toHaveTextContent('All four steps run on Stellar Testnet');
    expect(within(journey as HTMLElement).getAllByRole('listitem').length).toBeGreaterThanOrEqual(
      4,
    );

    expect(screen.getByText('What you can do with Nuvora')).toBeInTheDocument();
    for (const feature of [
      'AI payment assistant',
      'Wallet and Stellar payments',
      'History and control',
    ]) {
      expect(screen.getByRole('heading', { level: 3, name: feature })).toBeInTheDocument();
    }

    expect(screen.getByText('Supported assets and Testnet status')).toBeInTheDocument();
    for (const asset of ['Supported assets', 'Stellar Testnet only']) {
      expect(screen.getByRole('heading', { level: 3, name: asset })).toBeInTheDocument();
    }

    expect(screen.getByText('Your wallet. Your decisions.')).toBeInTheDocument();
    for (const point of [
      'Non-custodial design',
      'Wallet-controlled transaction approval',
      'No private-key or recovery-phrase collection',
    ]) {
      expect(screen.getByRole('heading', { level: 3, name: point })).toBeInTheDocument();
    }
    expect(
      screen.getByText(
        'Security features are subject to implementation and verification. No independent security audit is claimed.',
      ),
    ).toBeInTheDocument();

    const exploreLinks = screen.getAllByRole('link', { name: 'Explore Nuvora' });
    expect(exploreLinks).toHaveLength(2);
    for (const link of exploreLinks) {
      expect(link).toHaveAttribute('href', '/dashboard');
    }
    expect(screen.getByRole('link', { name: 'See how it works' })).toHaveAttribute(
      'href',
      '#journey',
    );
    expect(screen.getByRole('link', { name: 'Back to top' })).toHaveAttribute('href', '#top');
    expect(screen.queryByRole('navigation', { name: 'Landing page sections' })).toBeNull();

    const footer = screen.getByRole('contentinfo');
    expect(footer).toHaveTextContent('How it works');
    expect(footer).toHaveTextContent('Help and Support');
    expect(footer).toHaveTextContent('Stellar Testnet');
    expect(footer).not.toHaveTextContent('Privacy');
    expect(footer).not.toHaveTextContent('Terms');
  });

  it('opens the Freighter connection dialog and closes it with Escape', async () => {
    const user = userEvent.setup();
    window.history.pushState({}, '', '/');
    render(<App />);

    const connectButtons = screen.getAllByRole('button', { name: 'Connect Wallet' });
    const connectButton = connectButtons[0];
    expect(connectButton).toBeDefined();
    await user.click(connectButton as HTMLElement);

    const dialog = screen.getByRole('dialog', {
      name: 'Connect Freighter Wallet',
    });
    expect(dialog).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        'Nuvora will never ask for your private key, recovery phrase or wallet password.',
      ),
    ).toBeInTheDocument();
    expect(await within(dialog).findByText('Freighter was not found')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('renders the connected wallet dialog link inside the router and navigates to Wallet', async () => {
    const user = userEvent.setup();
    const address = StrKey.encodeEd25519PublicKey(new Uint8Array(32).fill(7));
    vi.mocked(isConnected).mockResolvedValue({ isConnected: true });
    vi.mocked(isAllowed).mockResolvedValue({ isAllowed: true });
    vi.mocked(getAddress).mockResolvedValue({ address });
    vi.mocked(getNetwork).mockResolvedValue({
      network: 'TESTNET',
      networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
    });
    vi.spyOn(Horizon.Server.prototype, 'loadAccount').mockResolvedValue({
      subentry_count: 0,
      num_sponsoring: 0,
      num_sponsored: 0,
      balances: [{ asset_type: 'native', balance: '10.0000000', selling_liabilities: '0.0000000' }],
    } as never);

    window.history.pushState({}, '', '/');
    render(<App />);

    await user.click(screen.getAllByRole('button', { name: 'Connect Wallet' })[0] as HTMLElement);
    const dialog = screen.getByRole('dialog', { name: 'Connect Freighter Wallet' });
    expect(await within(dialog).findByText('Freighter connected')).toBeInTheDocument();

    const viewWallet = within(dialog).getByRole('link', { name: 'View Wallet' });
    expect(viewWallet).toHaveAttribute('href', '/wallet');
    await user.click(viewWallet);

    expect(await screen.findByRole('heading', { level: 1, name: 'My Wallet' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(requestAccess).not.toHaveBeenCalled();
  });
});

describe('Not found page', () => {
  it('renders an honest not-found state', async () => {
    window.history.pushState({}, '', '/missing-page');
    render(<App />);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Page not found' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
  });
});
