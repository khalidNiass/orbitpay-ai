import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { en } from '../locales/en';
import { describeWalletNetwork, formatFetchedAt } from '../lib/wallet/format';
import { useWalletStore } from '../stores/walletStore';
import type { WalletStatus } from '../stores/walletStore';
import type { BalanceErrorCode } from '../lib/stellar/balances';
import {
  Alert,
  Badge,
  Button,
  Card,
  CopyButton,
  ErrorState,
  Icon,
  Skeleton,
  StatusBadge,
} from '../components/ui';
import { WalletAuthPanel } from '../components/wallet/WalletAuthPanel';
import { authBadgeCopy } from '../components/wallet/authUi';

const TESTNET_EXPLORER_ACCOUNT_BASE = 'https://stellar.expert/explorer/testnet/account/';

type ConnectionState = 'success' | 'pending' | 'failed' | 'warning' | 'neutral';

function connectionIndicator(status: WalletStatus): { status: ConnectionState; label: string } {
  switch (status) {
    case 'connected':
      return { status: 'success', label: en.wallet.headerStatusConnected };
    case 'wrong_network':
      return { status: 'warning', label: en.wallet.headerStatusWrongNetwork };
    case 'idle':
    case 'checking':
      return { status: 'pending', label: en.wallet.headerStatusChecking };
    case 'connecting':
      return { status: 'pending', label: en.wallet.headerStatusConnecting };
    case 'disconnected':
      return { status: 'neutral', label: en.wallet.headerStatusDisconnected };
    case 'unavailable':
      return { status: 'warning', label: en.wallet.headerStatusUnavailable };
    case 'rejected':
      return { status: 'warning', label: en.wallet.headerStatusRejected };
    case 'error':
    case 'config_error':
      return { status: 'failed', label: en.wallet.headerStatusError };
    default:
      return { status: 'neutral', label: en.wallet.headerStatusDisconnected };
  }
}

function balanceErrorCopy(code: BalanceErrorCode | null): { title: string; body: string } {
  if (code === 'account_missing') {
    return { title: en.wallet.accountMissingTitle, body: en.wallet.accountMissingBody };
  }
  if (code === 'invalid_address') {
    return { title: en.wallet.invalidAddressTitle, body: en.wallet.invalidAddressBody };
  }
  if (code === 'invalid_response') {
    return { title: en.wallet.invalidResponseTitle, body: en.wallet.invalidResponseBody };
  }
  return { title: en.wallet.networkErrorTitle, body: en.wallet.networkErrorBody };
}

function HeroBalanceCard() {
  const balanceStatus = useWalletStore((state) => state.balanceStatus);
  const xlmSpendableBalance = useWalletStore((state) => state.xlmSpendableBalance);
  const balancesFetchedAt = useWalletStore((state) => state.balancesFetchedAt);
  const refreshBalances = useWalletStore((state) => state.refreshBalances);
  const isLoading = balanceStatus === 'idle' || balanceStatus === 'loading';

  let amount: ReactNode;
  if (balanceStatus === 'success' && xlmSpendableBalance !== null) {
    amount = (
      <p className="wallet-hero-card__amount tabular">
        {xlmSpendableBalance}
        <span className="wallet-hero-card__unit"> {en.wallet.xlmLabel}</span>
      </p>
    );
  } else if (balanceStatus === 'error') {
    amount = (
      <p className="wallet-hero-card__amount wallet-hero-card__amount--unavailable">
        {en.wallet.balanceUnavailable}
      </p>
    );
  } else {
    amount = <span className="wallet-hero-card__amount-skeleton" aria-hidden="true" />;
  }

  return (
    <article className="wallet-hero-card" aria-labelledby="wallet-hero-title">
      <div className="wallet-hero-card__top">
        <div>
          <p className="wallet-hero-card__eyebrow">{en.wallet.heroLabel}</p>
          <h2 className="wallet-hero-card__title" id="wallet-hero-title">
            {en.wallet.xlmName} <span>({en.wallet.xlmLabel})</span>
          </h2>
        </div>
        <div className="wallet-hero-card__controls">
          <span className="wallet-live-pill">
            <span className="wallet-live-pill__dot" aria-hidden="true" />
            {en.wallet.liveBalance}
          </span>
          <Button
            variant="secondary"
            size="sm"
            className="wallet-refresh-button"
            isLoading={balanceStatus === 'loading'}
            leftIcon={<Icon name="refresh" size={16} />}
            onClick={() => void refreshBalances()}
          >
            {balanceStatus === 'loading' ? en.wallet.refreshing : en.wallet.refreshBalances}
          </Button>
        </div>
      </div>

      {amount}

      <p className="wallet-hero-card__note">{en.wallet.heroNote}</p>

      {isLoading ? (
        <p className="wallet-hero-card__loading" role="status" aria-live="polite">
          <span className="btn__spinner" aria-hidden="true" />
          {en.wallet.loadingBalances}
        </p>
      ) : null}

      <div className="wallet-hero-card__footer">
        <span>{en.wallet.heroNetworkNote}</span>
        {balancesFetchedAt ? (
          <span>
            {en.wallet.updatedAt}:{' '}
            <time dateTime={balancesFetchedAt}>{formatFetchedAt(balancesFetchedAt)}</time>
          </span>
        ) : null}
      </div>
    </article>
  );
}

function UsdcBalanceCard() {
  const usdcStatus = useWalletStore((state) => state.usdcStatus);
  const usdcBalance = useWalletStore((state) => state.usdcBalance);

  let badgeVariant: 'success' | 'warning' | 'danger' = 'warning';
  let badgeLabel: string = en.wallet.usdcNotConfigured;
  let body: ReactNode;

  if (usdcStatus === 'success' && usdcBalance !== null) {
    badgeVariant = 'success';
    badgeLabel = en.wallet.liveBadge;
    body = (
      <>
        <p className="wallet-asset-card__value tabular">
          {usdcBalance}
          <span className="wallet-asset-card__unit"> {en.wallet.usdcLabel}</span>
        </p>
        <p className="wallet-asset-card__note">{en.wallet.usdcDescription}</p>
      </>
    );
  } else if (usdcStatus === 'invalid_issuer') {
    badgeVariant = 'danger';
    badgeLabel = en.wallet.usdcInvalidBadge;
    body = (
      <>
        <p className="wallet-asset-card__empty-title">{en.wallet.usdcInvalidIssuerTitle}</p>
        <p className="wallet-asset-card__note">{en.wallet.usdcInvalidIssuerBody}</p>
      </>
    );
  } else if (usdcStatus === 'missing_trustline') {
    badgeVariant = 'warning';
    badgeLabel = en.wallet.usdcNoTrustlineBadge;
    body = (
      <>
        <p className="wallet-asset-card__empty-title">{en.wallet.usdcMissingTrustlineTitle}</p>
        <p className="wallet-asset-card__note">{en.wallet.usdcMissingTrustlineBody}</p>
      </>
    );
  } else {
    body = (
      <>
        <p className="wallet-asset-card__empty-title">{en.wallet.usdcNotApprovedTitle}</p>
        <p className="wallet-asset-card__note">{en.wallet.usdcNotApprovedBody}</p>
      </>
    );
  }

  return (
    <article
      className="card wallet-balance-card wallet-asset-card"
      aria-labelledby="usdc-balance-title"
    >
      <div className="wallet-asset-card__top">
        <div className="wallet-asset-card__identity">
          <span className="wallet-asset-icon wallet-asset-icon--usdc" aria-hidden="true">
            USDC
          </span>
          <div>
            <p className="wallet-asset-card__symbol">{en.wallet.usdcLabel}</p>
            <h3 className="wallet-asset-card__name" id="usdc-balance-title">
              {en.wallet.usdcName}
            </h3>
          </div>
        </div>
        <Badge variant={badgeVariant}>{badgeLabel}</Badge>
      </div>
      {body}
    </article>
  );
}

function AssetsSection() {
  const balanceStatus = useWalletStore((state) => state.balanceStatus);
  const balanceErrorCode = useWalletStore((state) => state.balanceErrorCode);
  const xlmBalance = useWalletStore((state) => state.xlmBalance);
  const refreshBalances = useWalletStore((state) => state.refreshBalances);
  const error = balanceErrorCopy(balanceErrorCode);

  return (
    <section className="wallet-assets" aria-labelledby="wallet-assets-title">
      <div className="wallet-assets__header">
        <h2 id="wallet-assets-title">{en.wallet.assetsTitle}</h2>
        <p>{en.wallet.assetsDescription}</p>
      </div>

      {balanceStatus === 'idle' || balanceStatus === 'loading' ? (
        <div className="wallet-assets__grid" aria-hidden="true">
          <Skeleton variant="card" />
          <Skeleton variant="card" />
        </div>
      ) : null}

      {balanceStatus === 'error' ? (
        <ErrorState
          title={error.title}
          message={error.body}
          onRetry={() => void refreshBalances()}
          retryLabel={en.wallet.tryAgain}
        />
      ) : null}

      {balanceStatus === 'success' ? (
        <div className="wallet-assets__grid">
          <article
            className="card wallet-balance-card wallet-asset-card"
            aria-labelledby="xlm-balance-title"
          >
            <div className="wallet-asset-card__top">
              <div className="wallet-asset-card__identity">
                <span className="wallet-asset-icon" aria-hidden="true">
                  XLM
                </span>
                <div>
                  <p className="wallet-asset-card__symbol">{en.wallet.xlmLabel}</p>
                  <h3 className="wallet-asset-card__name" id="xlm-balance-title">
                    {en.wallet.xlmName}
                  </h3>
                </div>
              </div>
              <Badge variant="success">{en.wallet.liveBadge}</Badge>
            </div>
            <p className="wallet-asset-card__value tabular">
              {xlmBalance ?? '—'}
              <span className="wallet-asset-card__unit"> {en.wallet.xlmLabel}</span>
            </p>
            <p className="wallet-asset-card__note">{en.wallet.xlmDescription}</p>
          </article>
          <UsdcBalanceCard />
        </div>
      ) : null}
    </section>
  );
}

interface ConnectedAccountCardProps {
  readonly address: string;
  readonly status: 'connected' | 'wrong_network';
  readonly networkName: string;
  readonly wrongNetworkMessage: string;
}

function ConnectedAccountCard({
  address,
  status,
  networkName,
  wrongNetworkMessage,
}: ConnectedAccountCardProps) {
  const isDisconnecting = useWalletStore((state) => state.isDisconnecting);
  const disconnectError = useWalletStore((state) => state.disconnectError);
  const checkWallet = useWalletStore((state) => state.checkWallet);
  const disconnectWallet = useWalletStore((state) => state.disconnectWallet);
  const authStatus = useWalletStore((state) => state.authStatus);
  const isWrongNetwork = status === 'wrong_network';
  const explorerUrl = `${TESTNET_EXPLORER_ACCOUNT_BASE}${encodeURIComponent(address)}`;

  return (
    <article className="card wallet-account-card" aria-labelledby="wallet-account-title">
      <div className="wallet-account-card__header">
        <div>
          <p className="wallet-section-eyebrow">{en.wallet.accountEyebrow}</p>
          <h2 id="wallet-account-title">{en.wallet.accountTitle}</h2>
        </div>
        <StatusBadge status={isWrongNetwork ? 'warning' : 'success'}>
          {isWrongNetwork ? en.wallet.wrongNetworkBadge : en.wallet.connectedBadge}
        </StatusBadge>
      </div>

      <dl className="wallet-account-details">
        <div>
          <dt>{en.wallet.connectionStatusLabel}</dt>
          <dd>{isWrongNetwork ? en.wallet.wrongNetworkBadge : en.wallet.connectedBadge}</dd>
        </div>
        <div>
          <dt>{en.wallet.walletProviderLabel}</dt>
          <dd>{en.wallet.walletProviderValue}</dd>
        </div>
        <div>
          <dt>{en.wallet.networkLabel}</dt>
          <dd>{isWrongNetwork ? networkName : en.wallet.testnetName}</dd>
        </div>
        {!isWrongNetwork ? (
          <div>
            <dt>{en.wallet.testnetVerificationLabel}</dt>
            <dd>
              <StatusBadge status="success">{en.wallet.testnetVerifiedLabel}</StatusBadge>
            </dd>
          </div>
        ) : null}
        {!isWrongNetwork ? (
          <div>
            <dt>{en.wallet.authSignInLabel}</dt>
            <dd>
              {authStatus === 'authenticated'
                ? en.wallet.authSignedInLabel
                : en.wallet.authNotSignedInLabel}
            </dd>
          </div>
        ) : null}
      </dl>

      <div className="wallet-account-address">
        <p className="wallet-address__label">{en.wallet.publicAddress}</p>
        <code className="wallet-account-address__value">{address}</code>
      </div>

      <div className="wallet-actions" role="group" aria-label={en.wallet.walletActions}>
        <CopyButton
          value={address}
          label={en.wallet.copyAddress}
          copiedLabel={en.wallet.addressCopied}
          errorLabel={en.common.copyError}
          className="wallet-action"
        />
        {isWrongNetwork ? (
          <Button
            variant="secondary"
            size="md"
            leftIcon={<Icon name="refresh" size={16} />}
            onClick={() => void checkWallet()}
          >
            {en.wallet.checkNetwork}
          </Button>
        ) : (
          <a
            className="btn btn--secondary btn--md wallet-action"
            href={explorerUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon name="external" size={16} />
            <span className="btn__label">{en.wallet.viewExplorer}</span>
          </a>
        )}
        <Button
          variant="danger"
          size="md"
          leftIcon={<Icon name="logout" size={16} />}
          isLoading={isDisconnecting}
          onClick={() => void disconnectWallet()}
        >
          {isDisconnecting ? en.wallet.disconnecting : en.wallet.disconnect}
        </Button>
      </div>

      {disconnectError ? (
        <Alert variant="danger" role="alert">
          {en.wallet.disconnectError}
        </Alert>
      ) : null}

      {isWrongNetwork ? (
        <>
          <Alert variant="danger" title={en.wallet.wrongNetworkTitle}>
            {wrongNetworkMessage}
          </Alert>
          <WalletAuthPanel showAuth={false} showSessionNotice />
        </>
      ) : (
        <WalletAuthPanel showSessionNotice />
      )}
    </article>
  );
}

export function WalletPage() {
  const page = en.pages.wallet;
  const status = useWalletStore((state) => state.status);
  const address = useWalletStore((state) => state.address);
  const walletNetwork = useWalletStore((state) => state.walletNetwork);
  const authStatus = useWalletStore((state) => state.authStatus);
  const authErrorCode = useWalletStore((state) => state.authErrorCode);
  const checkWallet = useWalletStore((state) => state.checkWallet);
  const connectWallet = useWalletStore((state) => state.connectWallet);

  useEffect(() => {
    if (status === 'idle') {
      void checkWallet();
    }
  }, [status, checkWallet]);

  const indicator = connectionIndicator(status);
  const authBadge = authBadgeCopy(authStatus, authErrorCode);
  const networkName = describeWalletNetwork(walletNetwork);
  const wrongNetworkMessage = en.wallet.wrongNetworkBody.replace('{network}', networkName);
  const hasConnectedAccount =
    (status === 'connected' || status === 'wrong_network') && address !== null;

  return (
    <div className="page-shell wallet-page">
      <header className="page-header wallet-header">
        <div className="wallet-header__copy">
          <h1>{page.title}</h1>
        </div>
        <div
          className="wallet-header__badges"
          role="group"
          aria-label={en.wallet.statusRegionLabel}
        >
          <StatusBadge status={indicator.status}>{indicator.label}</StatusBadge>
          {status === 'connected' ? (
            <StatusBadge status={authBadge.status}>{authBadge.label}</StatusBadge>
          ) : null}
          <Badge variant="info" className="wallet-network-badge">
            <Icon name="globe" size={14} />
            {en.wallet.testnetName}
          </Badge>
        </div>
      </header>

      {status !== 'connected' && status !== 'wrong_network' ? (
        <WalletAuthPanel showAuth={false} showSessionNotice />
      ) : null}

      {status === 'idle' || status === 'checking' ? (
        <Card className="wallet-state-card wallet-state-card--loading">
          <div className="wallet-loading" role="status">
            <span className="btn__spinner" aria-hidden="true" />
            <div>
              <p className="wallet-loading__title">{en.wallet.checkingTitle}</p>
              <p className="wallet-loading__body">{en.wallet.checkingBody}</p>
            </div>
          </div>
        </Card>
      ) : null}

      {status === 'connecting' ? (
        <Card className="wallet-state-card wallet-state-card--loading">
          <div className="wallet-loading" role="status">
            <span className="btn__spinner" aria-hidden="true" />
            <div>
              <p className="wallet-loading__title">{en.wallet.connectingTitle}</p>
              <p className="wallet-loading__body">{en.wallet.connectingBody}</p>
            </div>
          </div>
        </Card>
      ) : null}

      {status === 'disconnected' ? (
        <Card className="wallet-state-card wallet-state-card--connect">
          <span className="wallet-state-card__icon" aria-hidden="true">
            <Icon name="wallet" size={28} />
          </span>
          <h2>{en.wallet.connectTitle}</h2>
          <p className="wallet-state-card__body">{en.wallet.connectBody}</p>
          <Button
            size="lg"
            leftIcon={<Icon name="wallet" size={18} />}
            onClick={() => void connectWallet()}
          >
            {en.wallet.connectButton}
          </Button>
        </Card>
      ) : null}

      {status === 'unavailable' ? (
        <Alert
          className="wallet-alert"
          variant="warning"
          title={en.wallet.unavailableTitle}
          action={
            <Button variant="secondary" size="sm" onClick={() => void checkWallet()}>
              {en.wallet.checkAgain}
            </Button>
          }
        >
          {en.wallet.unavailableBody}
        </Alert>
      ) : null}

      {status === 'rejected' ? (
        <Alert
          className="wallet-alert"
          variant="warning"
          title={en.wallet.rejectedTitle}
          action={
            <Button variant="secondary" size="sm" onClick={() => void connectWallet()}>
              {en.wallet.tryAgain}
            </Button>
          }
        >
          {en.wallet.rejectedBody}
        </Alert>
      ) : null}

      {status === 'error' ? (
        <Alert
          className="wallet-alert"
          variant="danger"
          title={en.wallet.errorTitle}
          action={
            <Button variant="secondary" size="sm" onClick={() => void checkWallet()}>
              {en.wallet.checkAgain}
            </Button>
          }
        >
          {en.wallet.errorBody}
        </Alert>
      ) : null}

      {status === 'config_error' ? (
        <Alert className="wallet-alert" variant="danger" title={en.wallet.configErrorTitle}>
          {en.wallet.configErrorBody}
        </Alert>
      ) : null}

      {hasConnectedAccount && (status === 'connected' || status === 'wrong_network') ? (
        status === 'connected' ? (
          <div className="wallet-overview">
            <HeroBalanceCard />
            <ConnectedAccountCard
              address={address}
              status={status}
              networkName={networkName}
              wrongNetworkMessage={wrongNetworkMessage}
            />
          </div>
        ) : (
          <div className="wallet-overview wallet-overview--blocked">
            <ConnectedAccountCard
              address={address}
              status={status}
              networkName={networkName}
              wrongNetworkMessage={wrongNetworkMessage}
            />
          </div>
        )
      ) : null}

      {status === 'connected' ? <AssetsSection /> : null}
    </div>
  );
}
