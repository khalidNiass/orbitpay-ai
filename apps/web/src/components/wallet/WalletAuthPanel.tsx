import { en } from '../../locales/en';
import { formatFetchedAt } from '../../lib/wallet/format';
import { useWalletStore } from '../../stores/walletStore';
import { Alert, Button, Icon } from '../ui';
import { authAlertCopy, canRetryAuthentication, sessionNoticeCopy } from './authUi';

interface WalletAuthPanelProps {
  readonly showSessionNotice?: boolean;
  readonly showAuth?: boolean;
}

export function WalletAuthPanel({
  showSessionNotice = true,
  showAuth = true,
}: WalletAuthPanelProps) {
  const authStatus = useWalletStore((state) => state.authStatus);
  const authErrorCode = useWalletStore((state) => state.authErrorCode);
  const sessionExpiresAt = useWalletStore((state) => state.sessionExpiresAt);
  const sessionNotice = useWalletStore((state) => state.sessionNotice);
  const logoutError = useWalletStore((state) => state.logoutError);
  const isDisconnecting = useWalletStore((state) => state.isDisconnecting);
  const authenticateWallet = useWalletStore((state) => state.authenticateWallet);
  const retryLogout = useWalletStore((state) => state.retryLogout);
  const dismissSessionNotice = useWalletStore((state) => state.dismissSessionNotice);

  const notice = showSessionNotice ? sessionNoticeCopy(sessionNotice) : null;
  const alert = showAuth ? authAlertCopy(authStatus, authErrorCode) : null;
  const isProgress = authStatus === 'restoring' || authStatus === 'authenticating';
  const canRetry =
    showAuth && canRetryAuthentication(authStatus) && !logoutError && !isDisconnecting;
  const retryLabel =
    authStatus === 'unauthenticated' || authStatus === 'idle'
      ? en.wallet.authSignInButton
      : en.wallet.authRetryButton;
  const alertIcon = alert?.variant === 'warning' || alert?.variant === 'danger' ? 'alert' : 'info';

  return (
    <div className="wallet-auth-panel">
      {notice ? (
        <Alert
          variant={notice.variant}
          title={notice.title}
          action={
            <Button variant="secondary" size="sm" onClick={dismissSessionNotice}>
              {en.wallet.authDismiss}
            </Button>
          }
        />
      ) : null}

      {logoutError ? (
        <Alert
          variant="danger"
          role="alert"
          title={en.wallet.authLogoutFailedTitle}
          action={
            <Button
              variant="secondary"
              size="sm"
              isLoading={isDisconnecting}
              onClick={() => void retryLogout()}
            >
              {isDisconnecting ? en.wallet.disconnecting : en.wallet.authRetryLogout}
            </Button>
          }
        />
      ) : null}

      {alert ? (
        <div
          className={`wallet-auth-status wallet-auth-status--${alert.variant}`}
          role={alert.variant === 'warning' || alert.variant === 'danger' ? 'alert' : 'status'}
        >
          {isProgress ? (
            <span className="btn__spinner" aria-hidden="true" />
          ) : (
            <span className="wallet-auth-status__icon" aria-hidden="true">
              <Icon name={alertIcon} size={18} />
            </span>
          )}
          <div className="wallet-auth-status__body">
            <p className="wallet-auth-status__title">{alert.title}</p>
            {alert.body ? <p className="wallet-auth-status__text">{alert.body}</p> : null}
          </div>
          {canRetry ? (
            <div className="wallet-auth-status__action">
              <Button variant="primary" size="sm" onClick={() => void authenticateWallet()}>
                {retryLabel}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {showAuth && authStatus === 'authenticated' && sessionExpiresAt ? (
        <details className="wallet-auth-details">
          <summary role="button">{en.wallet.authSessionSummary}</summary>
          <p className="wallet-auth-details__row">
            {en.wallet.authSessionExpiresLabel}:{' '}
            <time dateTime={sessionExpiresAt}>{formatFetchedAt(sessionExpiresAt)}</time>
          </p>
        </details>
      ) : null}
    </div>
  );
}
