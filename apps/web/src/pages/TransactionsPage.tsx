import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { en } from '../locales/en';
import { fetchTransactionDetail, fetchTransactions } from '../lib/transactions/api';
import type {
  TransactionDirection,
  TransactionEntry,
  TransactionListResponse,
  TransactionStatus,
} from '../lib/transactions/api';
import { describeWalletNetwork, formatFetchedAt, shortAddress } from '../lib/wallet/format';
import { useUiStore } from '../stores/uiStore';
import { useWalletStore } from '../stores/walletStore';
import {
  Alert,
  Badge,
  Button,
  Card,
  CopyButton,
  EmptyState,
  ErrorState,
  Icon,
  Modal,
  Pagination,
  SegmentedControl,
  Select,
  Skeleton,
  StatusBadge,
  TextField,
} from '../components/ui';
import { WalletAuthPanel } from '../components/wallet/WalletAuthPanel';

interface DraftFilters {
  readonly q: string;
  readonly direction: '' | TransactionDirection;
  readonly asset: string;
  readonly from: string;
  readonly to: string;
}

const EMPTY_FILTERS: DraftFilters = { q: '', direction: '', asset: '', from: '', to: '' };

function isSessionFailure(status: number, code: string): boolean {
  return (
    status === 401 ||
    code === 'UNAUTHENTICATED' ||
    code === 'SESSION_REVOKED' ||
    code === 'INVALID_TOKEN'
  );
}

function readLocationFilters(): { filters: DraftFilters; page: number } {
  if (typeof window === 'undefined') return { filters: EMPTY_FILTERS, page: 1 };
  const params = new URLSearchParams(window.location.search);
  const directionParam = params.get('direction');
  const direction: '' | TransactionDirection =
    directionParam === 'SENT' || directionParam === 'RECEIVED' ? directionParam : '';
  const pageValue = Number(params.get('page'));
  const page = Number.isInteger(pageValue) && pageValue >= 1 ? pageValue : 1;
  return {
    filters: {
      q: params.get('q') ?? '',
      direction,
      asset: (params.get('asset') ?? '').toUpperCase(),
      from: params.get('from') ?? '',
      to: params.get('to') ?? '',
    },
    page,
  };
}

function writeLocationFilters(filters: DraftFilters, page: number): void {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams();
  if (filters.q.trim() !== '') params.set('q', filters.q.trim());
  if (filters.direction !== '') params.set('direction', filters.direction);
  if (filters.asset !== '') params.set('asset', filters.asset);
  if (filters.from !== '') params.set('from', filters.from);
  if (filters.to !== '') params.set('to', filters.to);
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  const nextUrl = `${window.location.pathname}${query === '' ? '' : `?${query}`}`;
  window.history.replaceState(null, '', nextUrl);
}

function isFilterActive(filters: DraftFilters): boolean {
  return (
    filters.q.trim() !== '' ||
    filters.direction !== '' ||
    filters.asset !== '' ||
    filters.from !== '' ||
    filters.to !== ''
  );
}

function shortHash(hash: string): string {
  if (hash.length <= 18) return hash;
  return `${hash.slice(0, 10)}…${hash.slice(-6)}`;
}

function statusTone(status: TransactionStatus): 'success' | 'failed' | 'pending' | 'warning' {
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

function statusLabel(status: TransactionStatus): string {
  return en.pages.transactions.statuses[status];
}

function sourceLabel(source: TransactionEntry['source']): string {
  return en.pages.transactions.sources[source];
}

function detailNote(entry: TransactionEntry): {
  variant: 'info' | 'warning' | 'danger' | 'success';
  text: string;
} {
  const detail = en.pages.transactions.detail;
  if (entry.source === 'EXTERNAL') {
    return {
      variant:
        entry.status === 'FAILED' ? 'danger' : entry.status === 'SUCCESSFUL' ? 'info' : 'warning',
      text: detail.externalNote,
    };
  }
  if (entry.status === 'PENDING') return { variant: 'warning', text: detail.pendingNote };
  if (entry.status === 'UNVERIFIED') return { variant: 'warning', text: detail.unverifiedNote };
  if (entry.status === 'FAILED') return { variant: 'danger', text: detail.failedNote };
  if (entry.orbitPayVerified) return { variant: 'success', text: detail.verifiedNote };
  return { variant: 'success', text: detail.ledgerNote };
}

function isSafeExplorerUrl(url: string | null): url is string {
  return url !== null && url.startsWith('https://stellar.expert/explorer/testnet/tx/');
}

function TransactionsLoading({ title, body }: { readonly title: string; readonly body: string }) {
  return (
    <Card className="tx-state-card">
      <div className="tx-loading" role="status" aria-live="polite">
        <span className="btn__spinner" aria-hidden="true" />
        <div>
          <h2>{title}</h2>
          <p>{body}</p>
        </div>
      </div>
    </Card>
  );
}

function TransactionDetailDialog({
  open,
  selectedId,
  status,
  detail,
  error,
  onClose,
  onRetry,
}: {
  readonly open: boolean;
  readonly selectedId: string | null;
  readonly status: 'idle' | 'loading' | 'success' | 'error';
  readonly detail: TransactionEntry | null;
  readonly error: string;
  readonly onClose: () => void;
  readonly onRetry: () => void;
}) {
  const page = en.pages.transactions;
  const copy = page.detail;
  let body: ReactNode;
  if (status === 'loading' || status === 'idle') {
    body = (
      <div className="tx-detail-loading" role="status" aria-live="polite">
        <Skeleton variant="text" lines={3} />
        <p>{copy.loading}</p>
      </div>
    );
  } else if (status === 'error' || detail === null) {
    body = (
      <ErrorState
        title={copy.errorTitle}
        message={error !== '' ? error : copy.errorBody}
        onRetry={onRetry}
        retryLabel={en.common.tryAgain}
      />
    );
  } else {
    const note = detailNote(detail);
    const explorer = isSafeExplorerUrl(detail.explorerUrl) ? detail.explorerUrl : null;
    const feeText =
      detail.feeXlm !== null
        ? detail.feeStroops !== null
          ? `${detail.feeXlm} XLM (${detail.feeStroops} stroops)`
          : `${detail.feeXlm} XLM`
        : copy.none;
    body = (
      <>
        <Alert variant={note.variant}>{note.text}</Alert>
        <dl className="tx-detail-grid">
          <div>
            <dt>{copy.direction}</dt>
            <dd>
              <span className={`tx-direction tx-direction--${detail.direction.toLowerCase()}`}>
                <Icon
                  name={detail.direction === 'SENT' ? 'arrow-up-right' : 'arrow-down-left'}
                  size={16}
                />
                {page.directions[detail.direction]}
              </span>
            </dd>
          </div>
          <div>
            <dt>{copy.status}</dt>
            <dd>
              <StatusBadge status={statusTone(detail.status)}>
                {statusLabel(detail.status)}
              </StatusBadge>
            </dd>
          </div>
          <div>
            <dt>{copy.source}</dt>
            <dd>
              <Badge variant={detail.source === 'ORBITPAY_AI' ? 'info' : 'neutral'}>
                {sourceLabel(detail.source)}
              </Badge>
            </dd>
          </div>
          <div>
            <dt>{copy.verification}</dt>
            <dd>{page.confirmations[detail.confirmation]}</dd>
          </div>
          <div>
            <dt>{copy.amount}</dt>
            <dd className="tabular">
              {detail.amount} {detail.assetCode}
            </dd>
          </div>
          <div>
            <dt>{copy.asset}</dt>
            <dd>
              {detail.assetCode}
              {detail.assetIssuer !== null ? (
                <span className="tx-detail-issuer">{detail.assetIssuer}</span>
              ) : null}
            </dd>
          </div>
          <div>
            <dt>{copy.timestamp}</dt>
            <dd>
              <time dateTime={detail.createdAt}>{formatFetchedAt(detail.createdAt)}</time>
            </dd>
          </div>
          <div>
            <dt>{copy.ledger}</dt>
            <dd className="tabular">{detail.ledger !== null ? detail.ledger : copy.none}</dd>
          </div>
          <div>
            <dt>{copy.fee}</dt>
            <dd className="tabular">{feeText}</dd>
          </div>
          <div>
            <dt>{copy.memo}</dt>
            <dd>{detail.memo !== null && detail.memo !== '' ? detail.memo : copy.noMemo}</dd>
          </div>
        </dl>
        <div className="tx-detail-addresses">
          <div className="tx-detail-address">
            <span className="tx-detail-address__label">{copy.sender}</span>
            <code>{detail.sender}</code>
            <CopyButton value={detail.sender} label={copy.copyAddress} />
          </div>
          <div className="tx-detail-address">
            <span className="tx-detail-address__label">{copy.recipient}</span>
            <code>{detail.recipient}</code>
            <CopyButton value={detail.recipient} label={copy.copyAddress} />
          </div>
        </div>
        <div className="tx-detail-hash">
          <div className="tx-detail-hash__row">
            <span className="tx-detail-address__label">{copy.hash}</span>
            <CopyButton value={detail.txHash} label={copy.copyHash} />
          </div>
          <code>{detail.txHash}</code>
          {explorer !== null ? (
            <a
              className="tx-explorer-link"
              href={explorer}
              target="_blank"
              rel="noopener noreferrer"
            >
              {copy.explorer}
              <Icon name="external" size={16} />
            </a>
          ) : null}
        </div>
      </>
    );
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={copy.title}
      description={
        detail !== null && status === 'success'
          ? `${page.directions[detail.direction]} · ${detail.amount} ${detail.assetCode}`
          : undefined
      }
      footer={
        <Button variant="secondary" onClick={onClose}>
          {copy.close}
        </Button>
      }
    >
      <div className="tx-detail" data-transaction-id={selectedId ?? undefined}>
        {body}
      </div>
    </Modal>
  );
}

export function TransactionsPage() {
  const page = en.pages.transactions;

  const status = useWalletStore((state) => state.status);
  const address = useWalletStore((state) => state.address);
  const walletNetwork = useWalletStore((state) => state.walletNetwork);
  const accessToken = useWalletStore((state) => state.accessToken);
  const authStatus = useWalletStore((state) => state.authStatus);
  const sessionExpiresAt = useWalletStore((state) => state.sessionExpiresAt);
  const checkWallet = useWalletStore((state) => state.checkWallet);
  const connectWallet = useWalletStore((state) => state.connectWallet);
  const expireSession = useWalletStore((state) => state.expireSession);

  const initial = useMemo(() => readLocationFilters(), []);
  const [draft, setDraft] = useState<DraftFilters>(initial.filters);
  const [applied, setApplied] = useState<DraftFilters>(initial.filters);
  const [pageNumber, setPageNumber] = useState(initial.page);

  const [list, setList] = useState<TransactionListResponse | null>(null);
  const [listStatus, setListStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [listError, setListError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<TransactionEntry | null>(null);
  const [detailStatus, setDetailStatus] = useState<'idle' | 'loading' | 'success' | 'error'>(
    'idle',
  );
  const [detailError, setDetailError] = useState('');

  const requestRef = useRef(0);
  const detailRequestRef = useRef(0);
  const manualRefreshRef = useRef(false);

  useEffect(() => {
    if (status === 'idle') void checkWallet();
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

  const handleSessionExpired = useCallback(() => {
    requestRef.current += 1;
    detailRequestRef.current += 1;
    expireSession();
    setList(null);
    setListStatus('idle');
    setListError('');
    setSelectedId(null);
    setDetail(null);
    setDetailStatus('idle');
    useUiStore.getState().addToast(page.errors.sessionExpired, {
      variant: 'warning',
      key: `transactions-session-expired:${Date.now()}`,
    });
  }, [expireSession, page.errors.sessionExpired]);

  useEffect(() => {
    if (status === 'connected' && authStatus === 'authenticated') return;
    const timer = window.setTimeout(() => {
      requestRef.current += 1;
      detailRequestRef.current += 1;
      setList(null);
      setListStatus('idle');
      setListError('');
      setSelectedId(null);
      setDetail(null);
      setDetailStatus('idle');
    }, 0);
    return () => window.clearTimeout(timer);
  }, [status, authStatus]);

  const loadTransactions = useCallback(async () => {
    if (accessToken === null) return;
    const requestId = ++requestRef.current;
    const isManual = manualRefreshRef.current;
    manualRefreshRef.current = false;
    setListStatus('loading');
    setListError('');
    const result = await fetchTransactions(accessToken, {
      q: applied.q.trim() === '' ? undefined : applied.q.trim(),
      direction: applied.direction === '' ? undefined : applied.direction,
      asset: applied.asset === '' ? undefined : applied.asset,
      from: applied.from === '' ? undefined : applied.from,
      to: applied.to === '' ? undefined : applied.to,
      page: pageNumber,
      limit: 20,
    });
    if (requestId !== requestRef.current) return;
    if (result.ok) {
      setList(result.data);
      setListStatus('success');
      if (isManual) {
        useUiStore.getState().addToast(page.toasts.refreshed, {
          variant: 'success',
          key: `transactions-refreshed:${Date.now()}`,
        });
      }
      return;
    }
    if (isSessionFailure(result.status, result.code)) {
      handleSessionExpired();
      return;
    }
    setListError(
      result.code === 'NETWORK_ERROR'
        ? page.errors.networkError
        : result.code === 'INVALID_RESPONSE'
          ? page.errors.invalidResponse
          : page.errors.body,
    );
    setListStatus('error');
  }, [
    accessToken,
    applied,
    pageNumber,
    handleSessionExpired,
    page.errors.body,
    page.errors.invalidResponse,
    page.errors.networkError,
    page.toasts.refreshed,
  ]);

  useEffect(() => {
    if (status !== 'connected' || authStatus !== 'authenticated' || accessToken === null) return;
    const timer = window.setTimeout(() => {
      void loadTransactions();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [status, authStatus, accessToken, reloadTick, loadTransactions]);

  const loadDetail = useCallback(
    async (id: string) => {
      if (accessToken === null) return;
      const requestId = ++detailRequestRef.current;
      setDetailStatus('loading');
      setDetailError('');
      const result = await fetchTransactionDetail(accessToken, id);
      if (requestId !== detailRequestRef.current) return;
      if (result.ok) {
        setDetail(result.data);
        setDetailStatus('success');
        return;
      }
      if (isSessionFailure(result.status, result.code)) {
        handleSessionExpired();
        return;
      }
      setDetailStatus('error');
      setDetailError(
        result.code === 'NETWORK_ERROR' ? page.errors.networkError : page.detail.errorBody,
      );
    },
    [accessToken, handleSessionExpired, page.detail.errorBody, page.errors.networkError],
  );

  const openDetail = (entry: TransactionEntry) => {
    setSelectedId(entry.id);
    setDetail(null);
    setDetailStatus('loading');
    void loadDetail(entry.id);
  };

  const closeDetail = () => {
    detailRequestRef.current += 1;
    setSelectedId(null);
    setDetail(null);
    setDetailStatus('idle');
    setDetailError('');
  };

  const applyFilters = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next: DraftFilters = {
      q: draft.q.trim(),
      direction: draft.direction,
      asset: draft.asset,
      from: draft.from,
      to: draft.to,
    };
    setApplied(next);
    setDraft(next);
    setPageNumber(1);
    writeLocationFilters(next, 1);
  };

  const clearFilters = () => {
    setDraft(EMPTY_FILTERS);
    setApplied(EMPTY_FILTERS);
    setPageNumber(1);
    writeLocationFilters(EMPTY_FILTERS, 1);
  };

  const changePage = (nextPage: number) => {
    const safe = Math.max(1, nextPage);
    setPageNumber(safe);
    writeLocationFilters(applied, safe);
  };

  const refresh = () => {
    manualRefreshRef.current = true;
    setReloadTick((tick) => tick + 1);
  };

  const supportedAssets = list?.supportedAssets ?? [
    { code: 'XLM' as const, issuer: null, assetKey: 'XLM' },
  ];
  const assetOptions = [
    { value: '', label: page.filters.assetAll },
    ...supportedAssets.map((asset) => ({ value: asset.code, label: asset.code })),
  ];
  const assetValue = assetOptions.some((option) => option.value === draft.asset) ? draft.asset : '';
  const hasActiveFilters = isFilterActive(applied);
  const hasDraftFilters = isFilterActive(draft);
  const networkName = describeWalletNetwork(walletNetwork);
  const wrongNetworkMessage = page.gate.wrongNetworkBody.replace('{network}', networkName);
  const isAuthenticatedView = status === 'connected' && authStatus === 'authenticated';

  const summary = list?.summary ?? null;
  const firstItemNumber =
    list !== null && list.items.length > 0 ? (pageNumber - 1) * list.limit + 1 : 0;
  const lastItemNumber = list !== null ? firstItemNumber + list.items.length - 1 : 0;

  const renderWalletGate = (): ReactNode => {
    if (status === 'idle' || status === 'checking' || status === 'connecting') {
      return (
        <TransactionsLoading
          title={status === 'connecting' ? page.gate.connectingTitle : page.gate.checkingTitle}
          body={status === 'connecting' ? page.gate.connectingBody : page.gate.checkingBody}
        />
      );
    }
    if (status === 'connected' && authStatus === 'authenticated') return null;
    if (
      status === 'connected' &&
      (authStatus === 'idle' || authStatus === 'restoring' || authStatus === 'authenticating')
    ) {
      return <TransactionsLoading title={page.gate.checkingTitle} body={page.gate.checkingBody} />;
    }
    if (status === 'connected') {
      return (
        <Card className="tx-state-card">
          <div className="tx-state-card__head">
            <span className="tx-state-card__icon" aria-hidden="true">
              <Icon name="shield" size={24} />
            </span>
            <div>
              <h2>{page.gate.signInTitle}</h2>
              <p>{page.gate.signInBody}</p>
            </div>
          </div>
          <WalletAuthPanel showAuth showSessionNotice />
          <Link to="/wallet" className="btn btn--secondary btn--md">
            {page.gate.openWallet}
          </Link>
        </Card>
      );
    }
    if (status === 'wrong_network') {
      return (
        <div className="tx-gate-stack">
          <Alert variant="danger" title={page.gate.wrongNetworkTitle}>
            {wrongNetworkMessage}
          </Alert>
          <WalletAuthPanel showAuth={false} showSessionNotice />
        </div>
      );
    }
    if (status === 'disconnected') {
      return (
        <Card className="tx-state-card tx-state-card--connect">
          <span className="tx-state-card__icon" aria-hidden="true">
            <Icon name="wallet" size={26} />
          </span>
          <h2>{page.gate.connectTitle}</h2>
          <p>{page.gate.connectBody}</p>
          <Button
            size="lg"
            leftIcon={<Icon name="wallet" size={18} />}
            onClick={() => void connectWallet()}
          >
            {page.gate.connectButton}
          </Button>
        </Card>
      );
    }
    if (status === 'unavailable') {
      return (
        <Alert
          variant="warning"
          title={page.gate.unavailableTitle}
          action={
            <Button variant="secondary" size="sm" onClick={() => void checkWallet()}>
              {page.gate.checkAgain}
            </Button>
          }
        >
          {page.gate.unavailableBody}
        </Alert>
      );
    }
    if (status === 'rejected') {
      return (
        <Alert
          variant="warning"
          title={page.gate.rejectedTitle}
          action={
            <Button variant="secondary" size="sm" onClick={() => void connectWallet()}>
              {page.gate.tryAgain}
            </Button>
          }
        >
          {page.gate.rejectedBody}
        </Alert>
      );
    }
    if (status === 'config_error') {
      return (
        <Alert variant="danger" title={page.gate.configTitle}>
          {page.gate.configBody}
        </Alert>
      );
    }
    return (
      <Alert
        variant="danger"
        title={page.gate.errorTitle}
        action={
          <Button variant="secondary" size="sm" onClick={() => void checkWallet()}>
            {page.gate.checkAgain}
          </Button>
        }
      >
        {page.gate.errorBody}
      </Alert>
    );
  };

  const renderHistory = (): ReactNode => {
    const loadingInitial = (listStatus === 'loading' || listStatus === 'idle') && list === null;
    return (
      <div className="tx-content">
        <Card className="tx-filter-card">
          <form className="tx-filters" aria-label={page.filters.label} onSubmit={applyFilters}>
            <TextField
              label={page.filters.searchLabel}
              hint={page.filters.searchHint}
              placeholder={page.filters.searchPlaceholder}
              value={draft.q}
              onChange={(event) => setDraft({ ...draft, q: event.target.value })}
              containerClassName="tx-filter tx-filter--search"
            />
            <div className="tx-filter">
              <span className="field__label">{page.filters.directionLabel}</span>
              <SegmentedControl
                label={page.filters.directionLabel}
                value={draft.direction === '' ? 'ALL' : draft.direction}
                options={[
                  { value: 'ALL', label: page.filters.directionAll },
                  { value: 'SENT', label: page.filters.directionSent },
                  { value: 'RECEIVED', label: page.filters.directionReceived },
                ]}
                onChange={(value) =>
                  setDraft({
                    ...draft,
                    direction: value === 'SENT' || value === 'RECEIVED' ? value : '',
                  })
                }
              />
            </div>
            <Select
              label={page.filters.assetLabel}
              value={assetValue}
              options={assetOptions}
              onChange={(event) => setDraft({ ...draft, asset: event.target.value })}
              containerClassName="tx-filter"
            />
            <TextField
              label={page.filters.fromLabel}
              type="date"
              value={draft.from}
              onChange={(event) => setDraft({ ...draft, from: event.target.value })}
              containerClassName="tx-filter"
            />
            <TextField
              label={page.filters.toLabel}
              type="date"
              value={draft.to}
              onChange={(event) => setDraft({ ...draft, to: event.target.value })}
              containerClassName="tx-filter"
            />
            <div className="tx-filter__actions">
              <Button type="submit" variant="primary" size="sm">
                {page.filters.apply}
              </Button>
              {hasActiveFilters || hasDraftFilters ? (
                <Button type="button" variant="secondary" size="sm" onClick={clearFilters}>
                  {page.filters.clear}
                </Button>
              ) : null}
            </div>
          </form>
        </Card>

        {list !== null ? (
          <div className="tx-summary-bar">
            <dl className="tx-summary" aria-label={page.summary.total}>
              <div>
                <dt>{page.summary.total}</dt>
                <dd className="tabular">{summary?.total ?? 0}</dd>
              </div>
              <div>
                <dt>{page.summary.sent}</dt>
                <dd className="tabular">{summary?.sent ?? 0}</dd>
              </div>
              <div>
                <dt>{page.summary.received}</dt>
                <dd className="tabular">{summary?.received ?? 0}</dd>
              </div>
              <div>
                <dt>{page.summary.confirmed}</dt>
                <dd className="tabular">{summary?.confirmed ?? 0}</dd>
              </div>
            </dl>
            <div className="tx-summary-badges">
              {summary !== null && summary.pending > 0 ? (
                <StatusBadge status="pending">
                  {page.summary.pending}: {summary.pending}
                </StatusBadge>
              ) : null}
              {summary !== null && summary.unverified > 0 ? (
                <StatusBadge status="warning">
                  {page.summary.unverified}: {summary.unverified}
                </StatusBadge>
              ) : null}
              {summary !== null && summary.failed > 0 ? (
                <StatusBadge status="failed">
                  {page.summary.failed}: {summary.failed}
                </StatusBadge>
              ) : null}
              {hasActiveFilters ? <Badge variant="info">{page.filters.active}</Badge> : null}
            </div>
            <div className="tx-summary-meta">
              {list !== null && list.items.length > 0 ? (
                <span className="tx-range tabular">
                  {page.summary.showing
                    .replace('{from}', String(firstItemNumber))
                    .replace('{to}', String(lastItemNumber))
                    .replace('{total}', String(list.total))}
                </span>
              ) : null}
              <span>
                {page.updatedAt}:{' '}
                <time dateTime={list.meta.horizonFetchedAt}>
                  {formatFetchedAt(list.meta.horizonFetchedAt)}
                </time>
              </span>
            </div>
          </div>
        ) : null}

        {loadingInitial ? (
          <div className="tx-list-card" aria-hidden="true">
            <div className="tx-list-skeletons">
              <Skeleton variant="row" lines={2} />
              <Skeleton variant="row" lines={2} />
              <Skeleton variant="row" lines={2} />
              <Skeleton variant="row" lines={2} />
            </div>
            <p className="sr-only" role="status" aria-live="polite">
              {page.loadingTitle}
            </p>
          </div>
        ) : null}

        {listStatus === 'error' ? (
          <ErrorState
            title={page.errors.title}
            message={listError !== '' ? listError : page.errors.body}
            onRetry={refresh}
            retryLabel={en.common.tryAgain}
          />
        ) : null}

        {list !== null && listStatus !== 'error' ? (
          list.items.length === 0 ? (
            <Card className="tx-empty-card">
              {hasActiveFilters ? (
                <EmptyState
                  icon="search"
                  title={page.empty.filteredTitle}
                  description={page.empty.filteredBody}
                  action={
                    <Button variant="secondary" onClick={clearFilters}>
                      {page.filters.clear}
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  icon="list"
                  title={page.empty.title}
                  description={page.empty.body}
                  action={
                    <Link to="/send" className="btn btn--primary btn--md">
                      {page.empty.sendAction}
                    </Link>
                  }
                />
              )}
            </Card>
          ) : (
            <Card className="tx-list-card">
              <div className="tx-list-head">
                <h2>{page.title}</h2>
                <Button
                  variant="secondary"
                  size="sm"
                  isLoading={listStatus === 'loading'}
                  leftIcon={<Icon name="refresh" size={16} />}
                  onClick={refresh}
                >
                  {listStatus === 'loading' ? page.refreshing : page.refresh}
                </Button>
              </div>
              <ul className="tx-list" aria-label={page.listLabel}>
                {list.items.map((entry) => {
                  const directionLabel = entry.direction === 'SENT' ? page.row.to : page.row.from;
                  const sign = entry.direction === 'SENT' ? '-' : '+';
                  return (
                    <li key={entry.id} className="tx-row">
                      <button
                        type="button"
                        className="tx-row__main"
                        onClick={() => openDetail(entry)}
                      >
                        <span
                          className={`tx-row__icon tx-row__icon--${entry.direction.toLowerCase()}`}
                          aria-hidden="true"
                        >
                          <Icon
                            name={entry.direction === 'SENT' ? 'arrow-up-right' : 'arrow-down-left'}
                            size={18}
                          />
                        </span>
                        <span className="tx-row__primary">
                          <span className="tx-row__title">
                            {directionLabel} {shortAddress(entry.counterparty)}
                          </span>
                          <span className="tx-row__meta">
                            <time dateTime={entry.createdAt}>
                              {formatFetchedAt(entry.createdAt)}
                            </time>
                            <span aria-hidden="true"> · </span>
                            <span>
                              {page.row.hash}{' '}
                              <code className="tx-row__hash">{shortHash(entry.txHash)}</code>
                            </span>
                          </span>
                        </span>
                        <span className="tx-row__amounts">
                          <span
                            className={`tx-row__amount tx-row__amount--${entry.direction.toLowerCase()} tabular`}
                          >
                            {sign}
                            {entry.amount} {entry.assetCode}
                          </span>
                          <span className="tx-row__badges">
                            <Badge variant={entry.source === 'ORBITPAY_AI' ? 'info' : 'neutral'}>
                              {sourceLabel(entry.source)}
                            </Badge>
                            <StatusBadge status={statusTone(entry.status)}>
                              {statusLabel(entry.status)}
                            </StatusBadge>
                          </span>
                        </span>
                        <span className="sr-only">
                          {page.row.openDetails.replace('{hash}', entry.txHash)}
                        </span>
                      </button>
                      <div className="tx-row__copy">
                        <CopyButton value={entry.txHash} label={page.row.copyHash} />
                      </div>
                    </li>
                  );
                })}
              </ul>
              {list.totalPages > 1 ? (
                <Pagination
                  page={pageNumber}
                  totalPages={list.totalPages}
                  onPageChange={changePage}
                  label={en.common.pagination}
                  previousLabel={en.common.previous}
                  nextLabel={en.common.next}
                />
              ) : null}
              {list.meta.windowFilled ? (
                <p className="tx-bounded-note">
                  {page.summary.boundedNote.replace('{limit}', String(list.meta.windowLimit))}
                </p>
              ) : null}
            </Card>
          )
        ) : null}
      </div>
    );
  };

  return (
    <div className="page-shell tx-page">
      <header className="page-header tx-header">
        <div className="tx-header__copy">
          <h1>{page.title}</h1>
          <p className="page-header__description">{page.description}</p>
        </div>
        <div className="tx-header__badges" role="group" aria-label={page.statusRegionLabel}>
          <Badge variant="info" className="tx-network-badge">
            <Icon name="globe" size={14} />
            {page.testnet}
          </Badge>
        </div>
      </header>

      {renderWalletGate()}

      {isAuthenticatedView && address !== null ? renderHistory() : null}

      <TransactionDetailDialog
        open={selectedId !== null}
        selectedId={selectedId}
        status={detailStatus}
        detail={detail}
        error={detailError}
        onClose={closeDetail}
        onRetry={() => {
          if (selectedId !== null) void loadDetail(selectedId);
        }}
      />
    </div>
  );
}
