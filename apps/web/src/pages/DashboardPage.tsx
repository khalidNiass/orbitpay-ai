import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { en } from '../locales/en';
import { describeWalletNetwork, formatFetchedAt, shortAddress } from '../lib/wallet/format';
import { fetchTransactions } from '../lib/transactions/api';
import type { TransactionEntry } from '../lib/transactions/api';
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
  Modal,
  Skeleton,
  StatusBadge,
} from '../components/ui';
import { WalletAddress } from '../components/wallet/WalletAddress';
import { WalletAuthPanel } from '../components/wallet/WalletAuthPanel';

const TESTNET_EXPLORER_ACCOUNT_BASE = 'https://stellar.expert/explorer/testnet/account/';
const RECENT_ACTIVITY_LIMIT = 5;

type ConnectionState = 'success' | 'pending' | 'failed' | 'warning' | 'neutral';
type ActivityStatus = 'idle' | 'loading' | 'success' | 'error';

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

function isSessionFailure(status: number, code: string): boolean {
  return (
    status === 401 ||
    code === 'UNAUTHENTICATED' ||
    code === 'SESSION_REVOKED' ||
    code === 'INVALID_TOKEN'
  );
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
  const xlmSpendableBalance = useWalletStore((state) => state.xlmSpendableBalance);
  const balancesFetchedAt = useWalletStore((state) => state.balancesFetchedAt);
  const refreshBalances = useWalletStore((state) => state.refreshBalances);
  const isLoading = balanceStatus === 'idle' || balanceStatus === 'loading';

  let amount: ReactNode;
  if (balanceStatus === 'success' && xlmSpendableBalance !== null) {
    amount = (
      <p className="dashboard-hero-card__amount tabular">
        {xlmSpendableBalance}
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

      <p className="dashboard-hero-card__note">{page.balanceNote}</p>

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
        <h2 id="dashboard-account-title">{page.accountTitle}</h2>
        {wrongNetwork ? (
          <StatusBadge status="warning">{en.wallet.wrongNetworkBadge}</StatusBadge>
        ) : null}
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
      {value === null && emptyTitle === page.usdcNotApprovedTitle ? (
        <p className="dashboard-asset-card__empty">{page.usdcNotApprovedNote}</p>
      ) : null}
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
            </div>
            <p className="dashboard-asset-card__value tabular">
              {xlmBalance ?? '—'}
              <span className="dashboard-asset-card__unit"> {page.xlmLabel}</span>
            </p>
            <p className="dashboard-asset-card__empty">{page.xlmAssetNote}</p>
          </article>
          <UsdcSummaryCard />
        </div>
      ) : null}
    </section>
  );
}

interface QuickActionsProps {
  readonly onReceive: () => void;
}

function QuickActions({ onReceive }: QuickActionsProps) {
  const page = en.pages.dashboard;

  return (
    <section className="dashboard-actions" aria-label={page.actionsTitle}>
      <div className="dashboard-actions__primary">
        <div className="dashboard-actions__item">
          <Link to="/send" className="btn btn--primary btn--md dashboard-actions__button">
            <Icon name="send" size={16} />
            <span className="btn__label">{page.actionSendTitle}</span>
          </Link>
          <span className="dashboard-actions__meta">{page.actionSendMeta}</span>
        </div>
        <div className="dashboard-actions__item">
          <button
            type="button"
            className="btn btn--secondary btn--md dashboard-actions__button"
            onClick={onReceive}
          >
            <Icon name="wallet" size={16} />
            <span className="btn__label">{page.actionReceiveTitle}</span>
          </button>
          <span className="dashboard-actions__meta">{page.actionReceiveMeta}</span>
        </div>
      </div>
      <div className="dashboard-actions__links">
        <Link to="/transactions" className="dashboard-actions__link">
          {page.actionTransactionsTitle}
          <Icon name="arrow-right" size={14} />
        </Link>
        <Link to="/wallet" className="dashboard-actions__link">
          {page.actionWalletTitle}
          <Icon name="arrow-right" size={14} />
        </Link>
      </div>
    </section>
  );
}

function activityStatusTone(
  status: TransactionEntry['status'],
): 'success' | 'failed' | 'pending' | 'warning' {
  switch (status) {
    case 'SUCCESSFUL':
      return 'success';
    case 'FAILED':
      return 'failed';
    case 'PENDING':
      return 'pending';
    default:
      return 'warning';
  }
}

interface ActivityState {
  readonly status: ActivityStatus;
  readonly items: readonly TransactionEntry[];
  readonly errorText: string;
  readonly fetchedAt: string | null;
}

function RecentActivity({ accessToken }: { readonly accessToken: string }) {
  const page = en.pages.dashboard;
  const expireSession = useWalletStore((state) => state.expireSession);
  const [activity, setActivity] = useState<ActivityState>({
    status: 'loading',
    items: [],
    errorText: '',
    fetchedAt: null,
  });
  const [reloadTick, setReloadTick] = useState(0);
  const requestRef = useRef(0);

  useEffect(() => {
    const requestId = ++requestRef.current;
    let cancelled = false;

    void (async () => {
      const result = await fetchTransactions(accessToken, {
        page: 1,
        limit: RECENT_ACTIVITY_LIMIT,
      });
      if (cancelled || requestId !== requestRef.current) return;
      if (result.ok) {
        setActivity({
          status: 'success',
          items: result.data.items,
          errorText: '',
          fetchedAt: result.data.meta.horizonFetchedAt,
        });
        return;
      }
      if (isSessionFailure(result.status, result.code)) {
        setActivity({ status: 'idle', items: [], errorText: '', fetchedAt: null });
        expireSession();
        return;
      }
      setActivity({
        status: 'error',
        items: [],
        errorText: result.code === 'NETWORK_ERROR' ? page.networkErrorBody : page.activityErrorBody,
        fetchedAt: null,
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [accessToken, reloadTick, expireSession, page.activityErrorBody, page.networkErrorBody]);

  const { status, items, errorText, fetchedAt } = activity;

  const retryActivity = () => {
    setActivity({ status: 'loading', items: [], errorText: '', fetchedAt: null });
    setReloadTick((tick) => tick + 1);
  };

  let body: ReactNode;
  if (status === 'loading' || status === 'idle') {
    body = (
      <div className="dashboard-activity__loading" role="status" aria-live="polite">
        <span className="btn__spinner" aria-hidden="true" />
        {page.activityLoading}
      </div>
    );
  } else if (status === 'error') {
    body = (
      <ErrorState
        title={page.activityErrorTitle}
        message={errorText !== '' ? errorText : page.activityErrorBody}
        onRetry={retryActivity}
        retryLabel={page.activityRetry}
      />
    );
  } else if (items.length === 0) {
    body = (
      <div className="dashboard-activity-empty">
        <span className="dashboard-activity-empty__icon" aria-hidden="true">
          <Icon name="list" size={24} />
        </span>
        <h3>{page.activityEmptyTitle}</h3>
        <p>{page.activityEmptyBody}</p>
      </div>
    );
  } else {
    body = (
      <ul className="dashboard-activity-list" aria-label={page.activityTitle}>
        {items.map((entry) => (
          <li key={entry.id} className="dashboard-activity-row">
            <span
              className={`dashboard-activity-row__icon dashboard-activity-row__icon--${entry.direction.toLowerCase()}`}
              aria-hidden="true"
            >
              <Icon
                name={entry.direction === 'SENT' ? 'arrow-up-right' : 'arrow-down-left'}
                size={16}
              />
            </span>
            <span className="dashboard-activity-row__body">
              <span className="dashboard-activity-row__title">
                {entry.direction === 'SENT'
                  ? `${en.pages.transactions.row.to} ${shortAddress(entry.counterparty)}`
                  : `${en.pages.transactions.row.from} ${shortAddress(entry.counterparty)}`}
              </span>
              <span className="dashboard-activity-row__meta">
                <time dateTime={entry.createdAt}>{formatFetchedAt(entry.createdAt)}</time>
              </span>
            </span>
            <span className="dashboard-activity-row__amounts">
              <span
                className={`dashboard-activity-row__amount dashboard-activity-row__amount--${entry.direction.toLowerCase()} tabular`}
              >
                {entry.direction === 'SENT' ? '-' : '+'}
                {entry.amount} {entry.assetCode}
              </span>
              <StatusBadge status={activityStatusTone(entry.status)}>
                {en.pages.transactions.statuses[entry.status]}
              </StatusBadge>
            </span>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section className="dashboard-activity" aria-labelledby="dashboard-activity-title">
      <div className="dashboard-section-header dashboard-section-header--row">
        <h2 id="dashboard-activity-title">{page.activityTitle}</h2>
        <Link to="/transactions" className="btn btn--ghost btn--sm">
          {page.activityViewAll}
        </Link>
      </div>
      <Card className="dashboard-activity-card">
        {body}
        {status === 'success' && fetchedAt !== null ? (
          <p className="dashboard-activity__updated">
            {page.activityUpdatedAt}: <time dateTime={fetchedAt}>{formatFetchedAt(fetchedAt)}</time>
          </p>
        ) : null}
      </Card>
    </section>
  );
}

interface ReceiveDialogProps {
  readonly open: boolean;
  readonly address: string | null;
  readonly onClose: () => void;
}

function ReceiveDialog({ open, address, onClose }: ReceiveDialogProps) {
  const page = en.pages.dashboard;
  const explorerUrl =
    address === null ? null : `${TESTNET_EXPLORER_ACCOUNT_BASE}${encodeURIComponent(address)}`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={page.receiveTitle}
      description={page.receiveBody}
      footer={
        <Button variant="secondary" onClick={onClose}>
          {page.receiveClose}
        </Button>
      }
    >
      {address === null ? (
        <Alert variant="warning">{page.receiveNote}</Alert>
      ) : (
        <div className="receive-dialog">
          <p className="wallet-address__label">{page.receiveAddressLabel}</p>
          <code className="receive-dialog__address">{address}</code>
          <div className="receive-dialog__actions">
            <CopyButton
              value={address}
              label={page.receiveCopy}
              copiedLabel={page.receiveCopied}
              errorLabel={en.common.copyError}
            />
            {explorerUrl !== null ? (
              <a
                className="btn btn--secondary btn--sm"
                href={explorerUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Icon name="external" size={16} />
                <span className="btn__label">{page.receiveExplorer}</span>
              </a>
            ) : null}
          </div>
          <p className="receive-dialog__note">{page.receiveNote}</p>
        </div>
      )}
    </Modal>
  );
}

export function DashboardPage() {
  const page = en.pages.dashboard;
  const status = useWalletStore((state) => state.status);
  const address = useWalletStore((state) => state.address);
  const walletNetwork = useWalletStore((state) => state.walletNetwork);
  const authStatus = useWalletStore((state) => state.authStatus);
  const accessToken = useWalletStore((state) => state.accessToken);
  const sessionExpiresAt = useWalletStore((state) => state.sessionExpiresAt);
  const checkWallet = useWalletStore((state) => state.checkWallet);
  const connectWallet = useWalletStore((state) => state.connectWallet);
  const expireSession = useWalletStore((state) => state.expireSession);

  const [receiveOpen, setReceiveOpen] = useState(false);
  const closeReceive = useCallback(() => setReceiveOpen(false), []);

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
  const networkName = describeWalletNetwork(walletNetwork);
  const wrongNetworkMessage = page.wrongNetworkBody.replace('{network}', networkName);
  const canReceive = address !== null && (status === 'connected' || status === 'wrong_network');

  return (
    <div className="page-shell dashboard-page">
      <header className="page-header dashboard-header">
        <div className="dashboard-header__copy">
          <h1>{page.title}</h1>
          <p className="page-header__description">{page.description}</p>
        </div>
        <div className="dashboard-header__badges" role="group" aria-label={page.statusRegionLabel}>
          {status !== 'connected' ? (
            <StatusBadge status={indicator.status}>{indicator.label}</StatusBadge>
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
            <div className="dashboard-primary">
              <BalanceHero />
              <QuickActions onReceive={() => setReceiveOpen(true)} />
            </div>
            {accessToken !== null ? <RecentActivity accessToken={accessToken} /> : null}
            <AssetSummary />
            <AccountStatusCard address={address} sessionExpiresAt={sessionExpiresAt} />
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

      <ReceiveDialog open={receiveOpen && canReceive} address={address} onClose={closeReceive} />
    </div>
  );
}
