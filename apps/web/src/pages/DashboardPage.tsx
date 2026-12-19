import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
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
  ErrorState,
  Icon,
  Skeleton,
  StatusBadge,
} from '../components/ui';
import { WalletAddress } from '../components/wallet/WalletAddress';
import { WalletAuthPanel } from '../components/wallet/WalletAuthPanel';
import { authBadgeCopy } from '../components/wallet/authUi';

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
  const page = en.pages.dashboard;
  if (code === 'account_missing') {
    return { title: page.accountMissingTitle, body: page.accountMissingBody };
  }
  if (code === 'invalid_address') {
    return { title: page.invalidAddressTitle, body: page.invalidAddressBody };
  }
  if (code === 'invalid_response') {
    return { title: page.invalidResponseTitle, body: page.invalidResponseBody };
  }
  return { title: page.networkErrorTitle, body: page.networkErrorBody };
}

function DashboardLoading({ title, body }: { title: string; body: string }) {
  return (
    <Card className="dashboard-state-card">
      <div className="dashboard-loading" role="status">
        <span className="btn__spinner" aria-hidden="true" />
        <div>
          <p className="dashboard-loading__title">{title}</p>
          <p className="dashboard-loading__body">{body}</p>
        </div>
      </div>
      <div className="dashboard-loading__skeletons" aria-hidden="true">
        <Skeleton variant="card" />
        <Skeleton variant="card" />
      </div>
    </Card>
  );
}

function DashboardConnect() {
  const page = en.pages.dashboard;
  const connectWallet = useWalletStore((state) => state.connectWallet);
  return (
    <Card className="dashboard-state-card dashboard-state-card--connect">
      <span className="dashboard-state-card__icon" aria-hidden="true">
        <Icon name="wallet" size={28} />
      </span>
      <h2>{page.connectTitle}</h2>
      <p className="dashboard-state-card__body">{page.connectBody}</p>
      <Button
        size="lg"
        leftIcon={<Icon name="wallet" size={18} />}
        onClick={() => void connectWallet()}
      >
        {page.connectButton}
      </Button>
    </Card>
  );
}

function BalanceHero() {
  const page = en.pages.dashboard;
  const balanceStatus = useWalletStore((state) => state.balanceStatus);
  const xlmBalance = useWalletStore((state) => state.xlmBalance);
  const balancesFetchedAt = useWalletStore((state) => state.balancesFetchedAt);
  const refreshBalances = useWalletStore((state) => state.refreshBalances);
  const isLoading = balanceStatus === 'idle' || balanceStatus === 'loading';

  let amount: ReactNode;
  if (balanceStatus === 'success' && xlmBalance !== null) {
    amount = (
      <p className="dashboard-hero-card__amount tabular">
        {xlmBalance}
        <span className="dashboard-hero-card__unit"> {page.xlmLabel}</span>
      </p>
    );
  } else if (balanceStatus === 'error') {
    amount = (
      <p className="dashboard-hero-card__amount dashboard-hero-card__amount--unavailable">
        {page.balanceUnavailable}
      </p>
    );
  } else {
    amount = <span className="dashboard-hero-card__amount-skeleton" aria-hidden="true" />;
  }

  return (
    <article className="dashboard-hero-card" aria-labelledby="dashboard-balance-title">
      <div className="dashboard-hero-card__top">
        <div>
          <p className="dashboard-hero-card__eyebrow">{page.balanceEyebrow}</p>
          <h2 className="dashboard-hero-card__title" id="dashboard-balance-title">
            {page.balanceTitle}
          </h2>
        </div>
        <div className="dashboard-hero-card__controls">
          <span className="dashboard-live-pill">
            <span className="dashboard-live-pill__dot" aria-hidden="true" />
            {page.liveBalance}
          </span>
          <Button
            variant="secondary"
            size="sm"
            className="dashboard-refresh-button"
            isLoading={balanceStatus === 'loading'}
            leftIcon={<Icon name="refresh" size={16} />}
            onClick={() => void refreshBalances()}
          >
            {balanceStatus === 'loading' ? page.refreshing : page.refreshBalances}
          </Button>
        </div>
      </div>

      {amount}

      {isLoading ? (
        <p className="dashboard-hero-card__loading" role="status" aria-live="polite">
          <span className="btn__spinner" aria-hidden="true" />
          {page.loadingBalances}
        </p>
      ) : null}

      <div className="dashboard-hero-card__footer">
        <span>{page.heroNetworkNote}</span>
        {balancesFetchedAt ? (
          <span>
            {page.updatedAt}:{' '}
            <time dateTime={balancesFetchedAt}>{formatFetchedAt(balancesFetchedAt)}</time>
          </span>
        ) : null}
      </div>
    </article>
  );
}

interface AccountStatusCardProps {
  readonly address: string;
  readonly wrongNetwork?: boolean | undefined;
  readonly networkName?: string | undefined;
  readonly sessionExpiresAt?: string | null | undefined;
}

function AccountStatusCard({
  address,
  wrongNetwork = false,
  networkName,
  sessionExpiresAt,
}: AccountStatusCardProps) {
  const page = en.pages.dashboard;
  return (
    <article className="card dashboard-account-card" aria-labelledby="dashboard-account-title">
      <div className="dashboard-account-card__header">
        <div>
          <p className="dashboard-section-eyebrow">{page.accountEyebrow}</p>
          <h2 id="dashboard-account-title">{page.accountTitle}</h2>
        </div>
        <StatusBadge status={wrongNetwork ? 'warning' : 'success'}>
          {wrongNetwork ? en.wallet.wrongNetworkBadge : page.connectedBadge}
        </StatusBadge>
      </div>

      <dl className="dashboard-account-details">
        <div>
          <dt>{page.walletProviderLabel}</dt>
          <dd>{page.walletProviderValue}</dd>
        </div>
        <div>
          <dt>{page.networkLabel}</dt>
          <dd>{wrongNetwork ? networkName : page.testnetName}</dd>
        </div>
        {!wrongNetwork ? (
          <div>
            <dt>{page.testnetVerificationLabel}</dt>
            <dd>
              <StatusBadge status="success">{page.testnetVerifiedLabel}</StatusBadge>
            </dd>
          </div>
        ) : null}
        {!wrongNetwork ? (
          <div>
            <dt>{page.authSignInLabel}</dt>
            <dd>{page.authSignedInLabel}</dd>
          </div>
        ) : null}
      </dl>

      <WalletAddress address={address} />

      {!wrongNetwork && sessionExpiresAt ? (
        <details className="wallet-auth-details">
          <summary>{page.sessionSummary}</summary>
          <p className="wallet-auth-details__row">
            {page.sessionExpiresLabel}:{' '}
            <time dateTime={sessionExpiresAt}>{formatFetchedAt(sessionExpiresAt)}</time>
          </p>
        </details>
      ) : null}
    </article>
  );
}

function UsdcSummaryCard() {
  const page = en.pages.dashboard;
  const usdcStatus = useWalletStore((state) => state.usdcStatus);
  const usdcBalance = useWalletStore((state) => state.usdcBalance);

  let badgeVariant: 'success' | 'warning' | 'danger' = 'warning';
  let badgeLabel: string = page.usdcNotConfigured;
  let emptyTitle: string | null = page.usdcNotApprovedTitle;
  let value: ReactNode = null;

  if (usdcStatus === 'success' && usdcBalance !== null) {
    badgeVariant = 'success';
    badgeLabel = page.liveBadge;
    emptyTitle = null;
    value = (
      <p className="dashboard-asset-card__value tabular">
        {usdcBalance}
        <span className="dashboard-asset-card__unit"> {page.usdcLabel}</span>
      </p>
    );
  } else if (usdcStatus === 'invalid_issuer') {
    badgeVariant = 'danger';
    badgeLabel = page.usdcInvalidBadge;
    emptyTitle = page.usdcInvalidIssuerTitle;
  } else if (usdcStatus === 'missing_trustline') {
    badgeVariant = 'warning';
    badgeLabel = page.usdcNoTrustlineBadge;
    emptyTitle = page.usdcMissingTrustlineTitle;
  }

  return (
    <article className="card dashboard-asset-card" aria-labelledby="dashboard-usdc-title">
      <div className="dashboard-asset-card__top">
        <div className="dashboard-asset-card__identity">
          <span className="dashboard-asset-icon dashboard-asset-icon--usdc" aria-hidden="true">
            USDC
          </span>
          <div>
            <p className="dashboard-asset-card__symbol">{page.usdcLabel}</p>
            <h3 className="dashboard-asset-card__name" id="dashboard-usdc-title">
              {page.usdcName}
            </h3>
          </div>
        </div>
        <Badge variant={badgeVariant}>{badgeLabel}</Badge>
      </div>
      {value}
      {emptyTitle ? <p className="dashboard-asset-card__empty">{emptyTitle}</p> : null}
    </article>
  );
}

function AssetSummary() {
  const page = en.pages.dashboard;
  const balanceStatus = useWalletStore((state) => state.balanceStatus);
  const balanceErrorCode = useWalletStore((state) => state.balanceErrorCode);
  const xlmBalance = useWalletStore((state) => state.xlmBalance);
  const refreshBalances = useWalletStore((state) => state.refreshBalances);
  const error = balanceErrorCopy(balanceErrorCode);

  return (
    <section className="dashboard-assets" aria-labelledby="dashboard-assets-title">
      <div className="dashboard-section-header">
        <h2 id="dashboard-assets-title">{page.assetsTitle}</h2>
        <p>{page.assetsDescription}</p>
      </div>

      {balanceStatus === 'idle' || balanceStatus === 'loading' ? (
        <div className="dashboard-assets__grid" aria-hidden="true">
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
        <div className="dashboard-assets__grid">
          <article className="card dashboard-asset-card" aria-labelledby="dashboard-xlm-title">
            <div className="dashboard-asset-card__top">
              <div className="dashboard-asset-card__identity">
                <span className="dashboard-asset-icon" aria-hidden="true">
                  XLM
                </span>
                <div>
                  <p className="dashboard-asset-card__symbol">{page.xlmLabel}</p>
                  <h3 className="dashboard-asset-card__name" id="dashboard-xlm-title">
                    {page.xlmName}
                  </h3>
                </div>
              </div>
              <Badge variant="success">{page.liveBadge}</Badge>
            </div>
            <p className="dashboard-asset-card__value tabular">
              {xlmBalance ?? '—'}
              <span className="dashboard-asset-card__unit"> {page.xlmLabel}</span>
            </p>
          </article>
          <UsdcSummaryCard />
        </div>
      ) : null}
    </section>
  );
}

function QuickActions() {
  const page = en.pages.dashboard;
  const actions = [
    {
      key: 'send',
      title: page.actionSendTitle,
      meta: page.actionSendMeta,
      icon: 'send' as const,
      to: '/send',
    },
    {
      key: 'receive',
      title: page.actionReceiveTitle,
      meta: page.actionReceiveMeta,
      icon: 'wallet' as const,
      to: null,
    },
    {
      key: 'transactions',
      title: page.actionTransactionsTitle,
      meta: page.actionTransactionsMeta,
      icon: 'list' as const,
      to: '/transactions',
    },
    {
      key: 'wallet',
      title: page.actionWalletTitle,
      meta: page.actionWalletMeta,
      icon: 'wallet' as const,
      to: '/wallet',
    },
  ];

  return (
    <section className="dashboard-actions" aria-labelledby="dashboard-actions-title">
      <h2 id="dashboard-actions-title">{page.actionsTitle}</h2>
      <ul className="dashboard-actions__grid">
        {actions.map((action) => (
          <li key={action.key}>
            {action.to ? (
              <Link to={action.to} className="dashboard-action">
                <span className="dashboard-action__icon" aria-hidden="true">
                  <Icon name={action.icon} size={20} />
                </span>
                <span className="dashboard-action__body">
                  <span className="dashboard-action__title">{action.title}</span>
                  <span className="dashboard-action__meta">{action.meta}</span>
                </span>
                <Icon name="arrow-right" size={16} className="dashboard-action__arrow" />
              </Link>
            ) : (
              <div className="dashboard-action dashboard-action--disabled" aria-disabled="true">
                <span className="dashboard-action__icon" aria-hidden="true">
                  <Icon name={action.icon} size={20} />
                </span>
                <span className="dashboard-action__body">
                  <span className="dashboard-action__title">{action.title}</span>
                  <span className="dashboard-action__meta">{action.meta}</span>
                </span>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function RecentActivity() {
  const page = en.pages.dashboard;
  return (
    <section className="dashboard-activity" aria-labelledby="dashboard-activity-title">
      <div className="dashboard-section-header dashboard-section-header--row">
        <h2 id="dashboard-activity-title">{page.activityTitle}</h2>
        <Link to="/transactions" className="btn btn--ghost btn--sm">
          {page.activityViewAll}
        </Link>
      </div>
      <Card className="dashboard-activity-card">
        <div className="dashboard-activity-empty">
          <span className="dashboard-activity-empty__icon" aria-hidden="true">
            <Icon name="list" size={24} />
          </span>
          <h3>{page.activityEmptyTitle}</h3>
          <p>{page.activityEmptyBody}</p>
        </div>
      </Card>
    </section>
  );
}

export function DashboardPage() {
  const page = en.pages.dashboard;
  const status = useWalletStore((state) => state.status);
  const address = useWalletStore((state) => state.address);
  const walletNetwork = useWalletStore((state) => state.walletNetwork);
  const authStatus = useWalletStore((state) => state.authStatus);
  const authErrorCode = useWalletStore((state) => state.authErrorCode);
  const sessionExpiresAt = useWalletStore((state) => state.sessionExpiresAt);
  const checkWallet = useWalletStore((state) => state.checkWallet);
  const connectWallet = useWalletStore((state) => state.connectWallet);
  const expireSession = useWalletStore((state) => state.expireSession);

  useEffect(() => {
    if (status === 'idle') {
      void checkWallet();
    }
  }, [status, checkWallet]);

  useEffect(() => {
    if (authStatus !== 'authenticated' || sessionExpiresAt === null) return;
    const expiresAt = Date.parse(sessionExpiresAt);
    if (Number.isNaN(expiresAt)) return;
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) {
      expireSession();
      return;
    }
    const timer = window.setTimeout(() => expireSession(), remaining);
    return () => window.clearTimeout(timer);
  }, [authStatus, sessionExpiresAt, expireSession]);

  const indicator = connectionIndicator(status);
  const authBadge = authBadgeCopy(authStatus, authErrorCode);
  const networkName = describeWalletNetwork(walletNetwork);
  const wrongNetworkMessage = page.wrongNetworkBody.replace('{network}', networkName);

  return (
    <div className="page-shell dashboard-page">
      <header className="page-header dashboard-header">
        <div className="dashboard-header__copy">
          <h1>{page.title}</h1>
          <p className="page-header__description">{page.description}</p>
        </div>
        <div className="dashboard-header__badges" role="group" aria-label={page.statusRegionLabel}>
          <StatusBadge status={indicator.status}>{indicator.label}</StatusBadge>
          {status === 'connected' ? (
            <StatusBadge status={authBadge.status}>{authBadge.label}</StatusBadge>
          ) : null}
          <Badge variant="info" className="dashboard-network-badge">
            <Icon name="globe" size={14} />
            {page.testnetName}
          </Badge>
        </div>
      </header>

      {status !== 'connected' && status !== 'wrong_network' ? (
        <WalletAuthPanel showAuth={false} showSessionNotice />
      ) : null}

      {status === 'idle' || status === 'checking' ? (
        <DashboardLoading title={page.checkingTitle} body={page.loadingBody} />
      ) : null}

      {status === 'connecting' ? (
        <DashboardLoading title={page.connectingTitle} body={page.loadingBody} />
      ) : null}

      {status === 'disconnected' ? <DashboardConnect /> : null}

      {status === 'unavailable' ? (
        <Alert
          className="dashboard-alert"
          variant="warning"
          title={page.unavailableTitle}
          action={
            <Button variant="secondary" size="sm" onClick={() => void checkWallet()}>
              {page.checkAgain}
            </Button>
          }
        >
          {page.unavailableBody}
        </Alert>
      ) : null}

      {status === 'rejected' ? (
        <Alert
          className="dashboard-alert"
          variant="warning"
          title={page.rejectedTitle}
          action={
            <Button variant="secondary" size="sm" onClick={() => void connectWallet()}>
              {page.tryAgain}
            </Button>
          }
        >
          {page.rejectedBody}
        </Alert>
      ) : null}

      {status === 'error' ? (
        <Alert
          className="dashboard-alert"
          variant="danger"
          title={page.errorTitle}
          action={
            <Button variant="secondary" size="sm" onClick={() => void checkWallet()}>
              {page.checkAgain}
            </Button>
          }
        >
          {page.errorBody}
        </Alert>
      ) : null}

      {status === 'config_error' ? (
        <Alert className="dashboard-alert" variant="danger" title={page.configErrorTitle}>
          {page.configErrorBody}
        </Alert>
      ) : null}

      {status === 'wrong_network' && address !== null ? (
        <div className="dashboard-overview dashboard-overview--blocked">
          <Alert variant="danger" title={page.wrongNetworkTitle}>
            {wrongNetworkMessage}
          </Alert>
          <AccountStatusCard address={address} wrongNetwork networkName={networkName} />
          <WalletAuthPanel showAuth={false} showSessionNotice />
        </div>
      ) : null}

      {status === 'connected' && address !== null ? (
        authStatus === 'authenticated' ? (
          <>
            <div className="dashboard-overview">
              <BalanceHero />
              <AccountStatusCard address={address} sessionExpiresAt={sessionExpiresAt} />
            </div>
            <AssetSummary />
            <QuickActions />
            <RecentActivity />
          </>
        ) : (
          <Card className="dashboard-gate-card">
            <div className="dashboard-gate">
              <div>
                <h2>{page.authGateTitle}</h2>
                <p>{page.authGateBody}</p>
              </div>
              <WalletAuthPanel showSessionNotice />
            </div>
          </Card>
        )
      ) : null}
    </div>
  );
}
