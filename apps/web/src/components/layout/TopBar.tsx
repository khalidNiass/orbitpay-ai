import { Link, useLocation } from 'react-router-dom';
import { en } from '../../locales/en';
import { describeWalletNetwork, shortAddress } from '../../lib/wallet/format';
import { useUiStore } from '../../stores/uiStore';
import { useWalletStore } from '../../stores/walletStore';
import { Button, Icon, ThemeToggle } from '../ui';
import { Brand } from '../Brand';

const pageTitles: Record<string, string> = {
  '/dashboard': en.pages.dashboard.title,
  '/assistant': en.pages.assistant.title,
  '/send': en.pages.send.title,
  '/transactions': en.pages.transactions.title,
  '/wallet': en.pages.wallet.title,
  '/security': en.pages.security.title,
  '/settings': en.pages.settings.title,
  '/support': en.pages.support.title,
};

export function TopBar() {
  const location = useLocation();
  const drawerOpen = useUiStore((state) => state.drawerOpen);
  const openDrawer = useUiStore((state) => state.openDrawer);
  const openConnectDialog = useUiStore((state) => state.openConnectDialog);
  const status = useWalletStore((state) => state.status);
  const address = useWalletStore((state) => state.address);
  const walletNetwork = useWalletStore((state) => state.walletNetwork);
  const title = pageTitles[location.pathname] ?? en.brand.name;

  const isWalletVisible =
    (status === 'connected' || status === 'wrong_network') && address !== null;
  const wrongNetwork = status === 'wrong_network';
  const isChecking = status === 'idle' || status === 'checking' || status === 'connecting';

  const networkLabel = wrongNetwork ? en.common.wrongNetwork : en.common.networkBadge;
  const networkDescription = wrongNetwork
    ? `${en.common.networkLabel}: ${describeWalletNetwork(walletNetwork)}`
    : en.common.networkLabel;

  let walletLabel: string;
  if (isWalletVisible && address !== null) {
    walletLabel = shortAddress(address);
  } else if (wrongNetwork) {
    walletLabel = en.common.wrongNetwork;
  } else if (isChecking) {
    walletLabel = en.common.checking;
  } else {
    walletLabel = en.common.connectWallet;
  }

  return (
    <header className="topbar">
      <div className="topbar__left">
        <button
          type="button"
          className="btn btn--ghost btn--icon topbar__menu"
          onClick={openDrawer}
          aria-label={en.common.openNavigation}
          aria-controls="mobile-navigation"
          aria-expanded={drawerOpen}
        >
          <Icon name="menu" size={22} />
        </button>
        <div className="topbar__mobile-brand">
          <Brand compact />
        </div>
        <span className="topbar__page">{title}</span>
      </div>
      <div className="topbar__actions">
        <span
          className={`network-badge ${wrongNetwork ? 'network-badge--warning' : ''}`.trim()}
          aria-label={networkDescription}
        >
          <span className="network-badge__dot" aria-hidden="true" />
          {networkLabel}
        </span>
        <ThemeToggle />
        {isWalletVisible && address !== null ? (
          <Link
            to="/wallet"
            className="btn btn--primary btn--sm topbar__wallet"
            aria-label={`${shortAddress(address)} — ${en.common.viewWallet}`}
          >
            <Icon name="wallet" size={16} />
            <span className="btn__label">{walletLabel}</span>
          </Link>
        ) : (
          <Button
            size="sm"
            variant="primary"
            className="topbar__wallet"
            leftIcon={<Icon name="wallet" size={16} />}
            isLoading={status === 'connecting'}
            onClick={openConnectDialog}
          >
            <span className="topbar__wallet-long">{walletLabel}</span>
            <span className="topbar__wallet-short">{en.common.connectCompact}</span>
          </Button>
        )}
      </div>
    </header>
  );
}
