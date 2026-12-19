import { useRef } from 'react';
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
  const menuRef = useRef<HTMLDetailsElement>(null);
  const disconnectToastSequence = useRef(0);
  const drawerOpen = useUiStore((state) => state.drawerOpen);
  const openDrawer = useUiStore((state) => state.openDrawer);
  const openConnectDialog = useUiStore((state) => state.openConnectDialog);
  const addToast = useUiStore((state) => state.addToast);
  const status = useWalletStore((state) => state.status);
  const address = useWalletStore((state) => state.address);
  const walletNetwork = useWalletStore((state) => state.walletNetwork);
  const authStatus = useWalletStore((state) => state.authStatus);
  const isDisconnecting = useWalletStore((state) => state.isDisconnecting);
  const disconnectWallet = useWalletStore((state) => state.disconnectWallet);
  const title = pageTitles[location.pathname] ?? en.brand.name;

  const isWalletVisible =
    (status === 'connected' || status === 'wrong_network') && address !== null;
  const wrongNetwork = status === 'wrong_network';
  const isChecking = status === 'idle' || status === 'checking' || status === 'connecting';

  const triggerLabel = isWalletVisible
    ? shortAddress(address)
    : wrongNetwork
      ? en.common.wrongNetwork
      : isChecking
        ? en.common.checking
        : en.common.notConnected;

  const isSignedIn = isWalletVisible && !wrongNetwork && authStatus === 'authenticated';
  const accountTitle = isWalletVisible
    ? wrongNetwork
      ? en.common.wrongNetwork
      : isSignedIn
        ? en.common.signedIn
        : en.common.connectedNotSignedIn
    : isChecking
      ? en.common.checking
      : en.common.accountSummary;

  const accountHelp = isWalletVisible
    ? `${shortAddress(address)} · ${
        wrongNetwork
          ? describeWalletNetwork(walletNetwork)
          : isSignedIn
            ? en.common.accountHelpSignedIn
            : en.common.accountHelpConnected
      }`
    : en.common.accountHelp;

  const closeMenu = () => {
    if (menuRef.current) menuRef.current.open = false;
  };

  const handleDisconnect = async () => {
    closeMenu();
    await disconnectWallet();
    const state = useWalletStore.getState();
    if (!state.disconnectError && !state.logoutError) return;
    disconnectToastSequence.current += 1;
    const eventId = disconnectToastSequence.current;
    if (state.disconnectError) {
      addToast(en.wallet.disconnectError, {
        variant: 'error',
        key: `disconnect-error:${eventId}`,
      });
    }
    if (state.logoutError) {
      addToast(en.wallet.authLogoutFailedTitle, {
        variant: 'error',
        key: `disconnect-logout:${eventId}`,
      });
    }
  };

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
        <span className="network-badge" aria-label={en.common.networkLabel}>
          <span className="network-badge__dot" aria-hidden="true" />
          {en.common.networkBadge}
        </span>
        <ThemeToggle />
        <details className="account-menu" ref={menuRef}>
          <summary className="account-menu__trigger">
            <Icon name="wallet" size={17} />
            <span className="sr-only">{en.common.accountMenu}</span>
            <span className="account-menu__label">{triggerLabel}</span>
            <Icon name="chevron-down" size={14} />
          </summary>
          <div className="account-menu__panel">
            <p className="account-menu__title">{accountTitle}</p>
            <p className="account-menu__help">{accountHelp}</p>
            {isWalletVisible && address ? (
              <>
                <Link className="btn btn--secondary btn--sm" to="/wallet" onClick={closeMenu}>
                  <span className="btn__label">{en.common.viewWallet}</span>
                </Link>
                <Button
                  size="sm"
                  variant="danger"
                  isLoading={isDisconnecting}
                  onClick={() => void handleDisconnect()}
                >
                  {isDisconnecting ? en.common.disconnecting : en.common.disconnect}
                </Button>
              </>
            ) : (
              <Button size="sm" variant="secondary" onClick={openConnectDialog}>
                {en.common.connectWallet}
              </Button>
            )}
          </div>
        </details>
        <Button
          size="sm"
          variant="primary"
          className="topbar__connect"
          leftIcon={<Icon name="wallet" size={16} />}
          onClick={openConnectDialog}
          aria-label={
            isWalletVisible && address
              ? `${shortAddress(address)} — ${en.common.openWalletMenu}`
              : en.common.connectWallet
          }
        >
          <span className="topbar__connect-long" aria-hidden="true">
            {isWalletVisible && address ? shortAddress(address) : en.common.connectWallet}
          </span>
          <span className="topbar__connect-short" aria-hidden="true">
            {isWalletVisible ? en.common.walletShort : en.common.connectCompact}
          </span>
        </Button>
      </div>
    </header>
  );
}
