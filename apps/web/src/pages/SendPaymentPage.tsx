import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { StrKey } from '@stellar/stellar-sdk';
import { en } from '../locales/en';
import { WalletAdapterError, freighterAdapter } from '../lib/wallet/freighter';
import { buildUnsignedPaymentXdr } from '../lib/payments/transaction';
import {
  authorizePayment,
  broadcastSignedTransaction,
  getPaymentOptions,
  markPaymentSubmitted,
  preparePayment,
  registerSignedPayment,
  rejectPayment,
  verifyPayment,
} from '../lib/payments/api';
import type {
  AuthorizePaymentResponse,
  PaymentOptions,
  PreparePaymentResponse,
  VerifyPaymentResponse,
} from '../lib/payments/api';
import {
  TESTNET_NETWORK_PASSPHRASE,
  isTestnetNetwork,
  resolveStellarConfig,
} from '../lib/stellar/network';
import { useUiStore } from '../stores/uiStore';
import { useWalletStore } from '../stores/walletStore';
import {
  AddressInput,
  Alert,
  AmountInput,
  Badge,
  Button,
  Card,
  CopyButton,
  ErrorState,
  FeeBreakdown,
  Icon,
  Select,
  StatusBadge,
} from '../components/ui';
import { WalletAuthPanel } from '../components/wallet/WalletAuthPanel';
import { authBadgeCopy } from '../components/wallet/authUi';
import { describeWalletNetwork, formatFetchedAt } from '../lib/wallet/format';

const STROOPS_PER_UNIT = 10_000_000n;
const AMOUNT_PATTERN = /^(?:0|[1-9]\d*)(?:\.\d{1,7})?$/u;
const MAX_POLLS = 20;
const POLL_INTERVAL_MS = 2500;

type Stage = 'form' | 'preparing' | 'review' | 'signing' | 'submitting' | 'result';
type OptionsStatus = 'idle' | 'loading' | 'success' | 'error';
type FieldErrors = { recipient?: string; assetCode?: string; amount?: string };
type FlowAlert = {
  readonly variant: 'warning' | 'danger';
  readonly title: string;
  readonly body: string;
};

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined') {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    if (typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
      bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
      const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
  }
  return `payment-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function parseAmountStroops(value: string): bigint | null {
  const trimmed = value.trim();
  if (!AMOUNT_PATTERN.test(trimmed)) return null;
  const [whole = '0', fraction = ''] = trimmed.split('.');
  const stroops = BigInt(whole) * STROOPS_PER_UNIT + BigInt((fraction + '0000000').slice(0, 7));
  return stroops > 0n ? stroops : null;
}

function isSessionFailure(status: number, code: string): boolean {
  return (
    status === 401 ||
    code === 'UNAUTHENTICATED' ||
    code === 'SESSION_REVOKED' ||
    code === 'INVALID_TOKEN'
  );
}

function prepareFailure(code: string, status: number, message: string): FlowAlert {
  const errors = en.pages.send.errors;
  switch (code) {
    case 'INVALID_RECIPIENT':
      return { variant: 'danger', title: errors.prepareTitle, body: errors.invalidRecipient };
    case 'UNSUPPORTED_ASSET':
      return { variant: 'danger', title: errors.prepareTitle, body: errors.unsupportedAsset };
    case 'AMOUNT_INVALID':
      return { variant: 'danger', title: errors.prepareTitle, body: errors.amountInvalid };
    case 'INSUFFICIENT_BALANCE':
      return { variant: 'warning', title: errors.prepareTitle, body: errors.insufficientBalance };
    case 'LIMIT_EXCEEDED':
      return { variant: 'warning', title: errors.prepareTitle, body: errors.limitExceeded };
    case 'PAYMENTS_DISABLED':
      return {
        variant: 'warning',
        title: en.pages.send.options.disabledTitle,
        body: en.pages.send.options.disabledBody,
      };
    case 'NETWORK_UNAVAILABLE':
      return { variant: 'danger', title: errors.prepareTitle, body: errors.feeUnavailable };
    case 'RATE_LIMITED':
      return { variant: 'warning', title: errors.prepareTitle, body: errors.rateLimited };
    case 'RATE_LIMIT_UNAVAILABLE':
    case 'SERVICE_UNAVAILABLE':
    case 'INTERNAL_ERROR':
      return { variant: 'danger', title: errors.prepareTitle, body: errors.serviceUnavailable };
    case 'IDEMPOTENCY_CONFLICT':
    case 'CONFLICT':
      return { variant: 'warning', title: errors.prepareTitle, body: errors.conflict };
    case 'INVALID_RESPONSE':
      return { variant: 'danger', title: errors.prepareTitle, body: errors.invalidResponse };
    case 'NETWORK_ERROR':
      return { variant: 'danger', title: errors.prepareTitle, body: errors.networkError };
    default:
      if (status >= 500) {
        return { variant: 'danger', title: errors.prepareTitle, body: errors.serviceUnavailable };
      }
      return {
        variant: 'danger',
        title: errors.prepareTitle,
        body: message !== '' ? message : errors.prepareGeneric,
      };
  }
}

function signedFailure(code: string, message: string): FlowAlert {
  const errors = en.pages.send.errors;
  if (code === 'XDR_MISMATCH') {
    return { variant: 'danger', title: errors.xdrMismatchTitle, body: errors.xdrMismatchBody };
  }
  if (code === 'INTENT_EXPIRED') {
    return {
      variant: 'warning',
      title: en.pages.send.review.title,
      body: en.pages.send.review.authorizationExpired,
    };
  }
  if (isSessionFailure(0, code)) {
    return {
      variant: 'warning',
      title: errors.sessionExpiredTitle,
      body: errors.sessionExpiredBody,
    };
  }
  return {
    variant: 'danger',
    title: errors.signedRegisterFailedTitle,
    body: message !== '' ? message : errors.signedRegisterFailedBody,
  };
}

function broadcastFailureBody(code: string | undefined): string {
  const errors = en.pages.send.errors;
  if (code === 'NETWORK_ERROR') return errors.broadcastNetworkBody;
  const base = errors.broadcastFailedBody;
  if (code && code !== 'INVALID_RESPONSE' && !code.startsWith('HTTP_')) {
    return `Horizon error code: ${code}. ${base}`;
  }
  return base;
}

function availableBalanceCopy(assetCode: string, amount: string | null): string {
  if (amount !== null) return amount;
  return assetCode === 'XLM'
    ? en.pages.send.form.unavailableBalance
    : en.pages.send.form.unavailableBalance;
}

function StepIndicator({
  stage,
  resultStatus,
}: {
  readonly stage: Stage;
  readonly resultStatus: string | null;
}) {
  const form = en.pages.send.form;
  let current = 1;
  if (stage === 'review' || stage === 'signing') current = 2;
  else if (stage === 'submitting') current = 3;
  else if (stage === 'result')
    current =
      resultStatus === 'SUCCESSFUL' || resultStatus === 'FAILED' || resultStatus === 'EXPIRED'
        ? 4
        : 3;
  const steps = [
    { number: 1, label: form.stepDetails },
    { number: 2, label: form.stepReview },
    { number: 3, label: form.stepSign },
    { number: 4, label: form.stepVerify },
  ];
  return (
    <ol className="send-steps" aria-label={form.stepsLabel}>
      {steps.map((step) => {
        const state =
          step.number < current ? 'done' : step.number === current ? 'current' : 'upcoming';
        return (
          <li
            key={step.number}
            className={`send-step send-step--${state}`}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            <span className="send-step__number" aria-hidden="true">
              {state === 'done' ? <Icon name="check" size={14} /> : step.number}
            </span>
            <span className="send-step__label">{step.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

function TransactionHashBlock({
  hash,
  explorerUrl,
  label,
  copyLabel,
}: {
  readonly hash: string | null;
  readonly explorerUrl: string | null;
  readonly label: string;
  readonly copyLabel: string;
}) {
  const result = en.pages.send.result;
  const safeExplorer =
    explorerUrl !== null && explorerUrl.startsWith('https://stellar.expert/explorer/testnet/tx/')
      ? explorerUrl
      : null;
  if (hash === null) {
    return <p className="send-hash-empty">{result.explorerUnavailable}</p>;
  }
  return (
    <div className="send-hash">
      <div className="send-hash__row">
        <span className="send-hash__label">{label}</span>
        <CopyButton value={hash} label={copyLabel} />
      </div>
      <code className="send-hash__value" aria-label={label}>
        {hash}
      </code>
      {safeExplorer ? (
        <a
          className="send-hash__link"
          href={safeExplorer}
          target="_blank"
          rel="noopener noreferrer"
        >
          {result.explorerLink}
          <Icon name="external" size={16} />
        </a>
      ) : null}
    </div>
  );
}

function AvailableBalanceCard({
  assetCode,
  available,
  fetchedAt,
}: {
  readonly assetCode: string;
  readonly available: string | null;
  readonly fetchedAt: string | null;
}) {
  const page = en.pages.send;
  return (
    <Card title={page.form.availableLabel} className="send-side-card" headingLevel={3}>
      <p className="send-available__value tabular">
        {available !== null ? available : '—'}
        <span className="send-available__unit"> {assetCode}</span>
      </p>
      {fetchedAt ? (
        <p className="send-side-card__meta">
          {en.wallet.networkVerified} ·{' '}
          <time dateTime={fetchedAt}>{formatFetchedAt(fetchedAt)}</time>
        </p>
      ) : (
        <p className="send-side-card__meta">{en.wallet.assetsDescription}</p>
      )}
    </Card>
  );
}

function SideNotes({ assetCode }: { readonly assetCode: string }) {
  const page = en.pages.send;
  return (
    <>
      <Card title={page.form.networkLabel} className="send-side-card" headingLevel={3}>
        <div className="send-side-card__row">
          <Badge variant="info">
            <Icon name="globe" size={14} />
            {page.form.testnetValue}
          </Badge>
        </div>
        <p className="send-side-card__meta">{page.form.limitNote}</p>
        <p className="send-side-card__meta send-side-card__meta--secure">
          <Icon name="lock" size={14} />
          {page.form.secureNote}
        </p>
      </Card>
      <Card title={page.review.assetLabel} className="send-side-card" headingLevel={3}>
        <p className="send-side-card__asset">{assetCode}</p>
        <p className="send-side-card__meta">{page.form.assetHint}</p>
      </Card>
    </>
  );
}

function ResultDetails({
  intent,
  ledger,
}: {
  readonly intent: VerifyPaymentResponse['intent'] | PreparePaymentResponse['intent'];
  readonly ledger: number | null;
}) {
  const page = en.pages.send;
  const review = page.review;
  const result = page.result;
  return (
    <div className="send-result-details">
      <dl className="send-details">
        <div className="send-details__row">
          <dt>{review.recipientLabel}</dt>
          <dd className="send-details__mono">{intent.recipientAddress}</dd>
        </div>
        <div className="send-details__row">
          <dt>{review.assetLabel}</dt>
          <dd>
            {intent.assetCode}
            {intent.assetIssuer ? (
              <span className="send-details__issuer"> · {intent.assetIssuer}</span>
            ) : null}
          </dd>
        </div>
        <div className="send-details__row">
          <dt>{review.amountLabel}</dt>
          <dd className="tabular">
            {intent.amount} {intent.assetCode}
          </dd>
        </div>
        <div className="send-details__row">
          <dt>{review.totalLabel}</dt>
          <dd className="tabular">{intent.totalDebit ?? '—'}</dd>
        </div>
        {ledger !== null ? (
          <div className="send-details__row">
            <dt>{result.ledgerLabel}</dt>
            <dd className="tabular">{ledger}</dd>
          </div>
        ) : null}
      </dl>
    </div>
  );
}

export function SendPaymentPage() {
  const page = en.pages.send;
  const resultCopy = page.result;
  const errorsCopy = page.errors;

  const status = useWalletStore((state) => state.status);
  const address = useWalletStore((state) => state.address);
  const walletNetwork = useWalletStore((state) => state.walletNetwork);
  const errorCode = useWalletStore((state) => state.errorCode);
  const balanceStatus = useWalletStore((state) => state.balanceStatus);
  const xlmBalance = useWalletStore((state) => state.xlmBalance);
  const usdcBalance = useWalletStore((state) => state.usdcBalance);
  const usdcStatus = useWalletStore((state) => state.usdcStatus);
  const balancesFetchedAt = useWalletStore((state) => state.balancesFetchedAt);
  const authStatus = useWalletStore((state) => state.authStatus);
  const authErrorCode = useWalletStore((state) => state.authErrorCode);
  const accessToken = useWalletStore((state) => state.accessToken);
  const sessionExpiresAt = useWalletStore((state) => state.sessionExpiresAt);
  const checkWallet = useWalletStore((state) => state.checkWallet);
  const connectWallet = useWalletStore((state) => state.connectWallet);
  const refreshBalances = useWalletStore((state) => state.refreshBalances);
  const expireSession = useWalletStore((state) => state.expireSession);

  const [stage, setStage] = useState<Stage>('form');
  const [options, setOptions] = useState<PaymentOptions | null>(null);
  const [optionsStatus, setOptionsStatus] = useState<OptionsStatus>('idle');
  const [optionsError, setOptionsError] = useState<string>('');
  const [recipient, setRecipient] = useState('');
  const [assetCode, setAssetCode] = useState('XLM');
  const [amount, setAmount] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [prepared, setPrepared] = useState<PreparePaymentResponse | null>(null);
  const [verifyResult, setVerifyResult] = useState<VerifyPaymentResponse | null>(null);
  const [flowAlert, setFlowAlert] = useState<FlowAlert | null>(null);
  const [broadcastError, setBroadcastError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pollAttempts, setPollAttempts] = useState(0);
  const [checkingVerification, setCheckingVerification] = useState(false);

  const flowVersionRef = useRef(0);
  const optionsRequestRef = useRef(0);
  const idempotencyKeyRef = useRef<string | null>(null);
  const confirmBusyRef = useRef(false);
  const lastNotifiedStatusRef = useRef<string | null>(null);
  const stageFocusRef = useRef<HTMLDivElement>(null);

  const resetPayment = useCallback(() => {
    flowVersionRef.current += 1;
    confirmBusyRef.current = false;
    idempotencyKeyRef.current = null;
    lastNotifiedStatusRef.current = null;
    setStage('form');
    setPrepared(null);
    setVerifyResult(null);
    setFlowAlert(null);
    setBroadcastError(null);
    setSubmitError(null);
    setFieldErrors({});
    setPollAttempts(0);
    setCheckingVerification(false);
  }, []);

  const handleSessionExpired = useCallback(() => {
    optionsRequestRef.current += 1;
    resetPayment();
    expireSession();
    setOptions(null);
    setOptionsStatus('idle');
    setOptionsError('');
    useUiStore.getState().addToast(page.toasts.sessionExpired, {
      variant: 'warning',
      key: `payment-session-expired:${Date.now()}`,
    });
  }, [expireSession, resetPayment, page.toasts.sessionExpired]);

  const loadOptions = useCallback(async () => {
    if (accessToken === null) return;
    const requestId = ++optionsRequestRef.current;
    setOptionsStatus('loading');
    setOptionsError('');
    const result = await getPaymentOptions(accessToken);
    if (requestId !== optionsRequestRef.current) return;
    if (result.ok) {
      setOptions(result.data);
      setOptionsStatus('success');
      setAssetCode((current) =>
        result.data.assets.some((asset) => asset.code === current)
          ? current
          : (result.data.assets[0]?.code ?? 'XLM'),
      );
      return;
    }
    if (isSessionFailure(result.status, result.code)) {
      handleSessionExpired();
      return;
    }
    setOptionsError(
      result.code === 'NETWORK_ERROR'
        ? page.errors.networkError
        : result.status >= 500
          ? page.errors.serviceUnavailable
          : page.options.loadErrorBody,
    );
    setOptionsStatus('error');
  }, [
    accessToken,
    handleSessionExpired,
    page.errors.networkError,
    page.errors.serviceUnavailable,
    page.options.loadErrorBody,
  ]);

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

  useEffect(() => {
    if (status === 'connected' && authStatus === 'authenticated') return;
    const timer = window.setTimeout(() => {
      optionsRequestRef.current += 1;
      resetPayment();
      setOptions(null);
      setOptionsStatus('idle');
      setOptionsError('');
    }, 0);
    return () => window.clearTimeout(timer);
  }, [status, authStatus, resetPayment]);

  useEffect(() => {
    if (
      status === 'connected' &&
      authStatus === 'authenticated' &&
      accessToken !== null &&
      optionsStatus === 'idle'
    ) {
      const timer = window.setTimeout(() => {
        void loadOptions();
      }, 0);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [status, authStatus, accessToken, optionsStatus, loadOptions]);

  const selectedAsset = useMemo(
    () => options?.assets.find((asset) => asset.code === assetCode) ?? null,
    [options, assetCode],
  );

  const availableBalance = useMemo(() => {
    if (assetCode === 'XLM') return balanceStatus === 'success' ? xlmBalance : null;
    if (usdcStatus === 'success') return usdcBalance;
    return null;
  }, [assetCode, balanceStatus, xlmBalance, usdcBalance, usdcStatus]);

  const balanceReady = availableBalance !== null;
  const limits = prepared?.limits ?? null;

  useEffect(() => {
    if (stage === 'form') return;
    const element = stageFocusRef.current;
    if (element) element.focus({ preventScroll: false });
  }, [stage]);

  useEffect(() => {
    if (stage !== 'result' || verifyResult === null || prepared === null) return;
    const intentId = prepared.intent.id;
    const currentStatus = verifyResult.status;
    if (lastNotifiedStatusRef.current === currentStatus) return;
    lastNotifiedStatusRef.current = currentStatus;
    if (currentStatus === 'SUCCESSFUL') {
      useUiStore.getState().addToast(page.toasts.verifiedSuccess, {
        variant: 'success',
        key: `payment-success:${intentId}`,
      });
    } else if (currentStatus === 'FAILED' || currentStatus === 'EXPIRED') {
      useUiStore.getState().addToast(page.toasts.broadcastFailed, {
        variant: 'warning',
        key: `payment-ended:${intentId}:${currentStatus}`,
      });
    } else if (
      currentStatus === 'PENDING_VERIFICATION' ||
      currentStatus === 'SUBMITTED' ||
      currentStatus === 'SIGNED'
    ) {
      useUiStore.getState().addToast(page.toasts.verificationPending, {
        variant: 'info',
        key: `payment-pending:${intentId}`,
      });
    }
  }, [stage, verifyResult, prepared, page.toasts]);

  const updateRecipient = (value: string) => {
    setRecipient(value);
    idempotencyKeyRef.current = null;
    setFieldErrors((previous) => {
      if (previous.recipient === undefined) return previous;
      const next = { ...previous };
      delete next.recipient;
      return next;
    });
  };

  const updateAssetCode = (value: string) => {
    setAssetCode(value);
    idempotencyKeyRef.current = null;
    setFieldErrors((previous) => {
      if (previous.assetCode === undefined && previous.amount === undefined) return previous;
      const next = { ...previous };
      delete next.assetCode;
      delete next.amount;
      return next;
    });
  };

  const updateAmount = (value: string) => {
    setAmount(value);
    idempotencyKeyRef.current = null;
    setFieldErrors((previous) => {
      if (previous.amount === undefined) return previous;
      const next = { ...previous };
      delete next.amount;
      return next;
    });
  };

  const validateForm = (): FieldErrors => {
    const validation = page.validation;
    const next: FieldErrors = {};
    const trimmedRecipient = recipient.trim();
    if (trimmedRecipient === '') {
      next.recipient = validation.recipientRequired;
    } else if (!StrKey.isValidEd25519PublicKey(trimmedRecipient)) {
      next.recipient = validation.recipientInvalid;
    } else if (address !== null && trimmedRecipient === address) {
      next.recipient = validation.recipientSelf;
    }

    if (selectedAsset === null) {
      next.assetCode = page.errors.unsupportedAsset;
    }

    const trimmedAmount = amount.trim();
    if (trimmedAmount === '') {
      next.amount = validation.amountRequired;
    } else {
      const stroops = parseAmountStroops(trimmedAmount);
      if (stroops === null) {
        next.amount = validation.amountInvalid;
      } else if (!balanceReady) {
        next.amount = validation.balanceRequired;
      } else {
        const availableStroops = parseAmountStroops(availableBalance ?? '');
        if (availableStroops === null || stroops > availableStroops) {
          next.amount = validation.amountInsufficient;
        } else if (limits !== null) {
          const maxPerTx = parseAmountStroops(limits.maxPerTransaction) ?? 0n;
          const remaining = parseAmountStroops(limits.remainingToday) ?? 0n;
          if (stroops > maxPerTx) next.amount = validation.amountOverLimit;
          else if (stroops > remaining) next.amount = validation.amountDailyLimit;
        }
      }
    }
    return next;
  };

  const handleReview = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (stage !== 'form' || accessToken === null || address === null || selectedAsset === null)
      return;
    const nextErrors = validateForm();
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setFlowAlert(null);
      return;
    }
    if (!balanceReady) {
      setFlowAlert({
        variant: 'warning',
        title: page.form.balanceUnavailableTitle,
        body: page.form.balanceUnavailableBody,
      });
      return;
    }

    const version = flowVersionRef.current;
    setFlowAlert(null);
    setStage('preparing');
    if (idempotencyKeyRef.current === null) {
      idempotencyKeyRef.current = createIdempotencyKey();
    }
    const idempotencyKey = idempotencyKeyRef.current;
    const trimmedRecipient = recipient.trim();
    const trimmedAmount = amount.trim();
    const result = await preparePayment(
      accessToken,
      { recipient: trimmedRecipient, assetCode: selectedAsset.code, amount: trimmedAmount },
      idempotencyKey,
    );
    if (version !== flowVersionRef.current) return;
    if (!result.ok) {
      setStage('form');
      if (isSessionFailure(result.status, result.code)) {
        handleSessionExpired();
        return;
      }
      if (result.code === 'IDEMPOTENCY_CONFLICT') idempotencyKeyRef.current = null;
      setFlowAlert(prepareFailure(result.code, result.status, result.message));
      return;
    }
    const intent = result.data.intent;
    if (
      intent.sourceAddress !== address ||
      intent.recipientAddress !== trimmedRecipient ||
      intent.assetCode !== selectedAsset.code ||
      (intent.assetIssuer ?? null) !== selectedAsset.issuer
    ) {
      setStage('form');
      setFlowAlert({
        variant: 'danger',
        title: errorsCopy.prepareTitle,
        body: errorsCopy.invalidResponse,
      });
      return;
    }
    setPrepared(result.data);
    setStage('review');
    useUiStore.getState().addToast(page.toasts.prepared, {
      variant: 'info',
      key: `payment-prepared:${intent.id}`,
    });
  };

  const handleEdit = () => {
    if (stage !== 'review') return;
    resetPayment();
  };

  const releaseIntent = async (token: string, intentId: string) => {
    await rejectPayment(token, intentId);
  };

  const handleConfirm = async () => {
    if (
      stage !== 'review' ||
      prepared === null ||
      accessToken === null ||
      address === null ||
      confirmBusyRef.current
    ) {
      return;
    }
    confirmBusyRef.current = true;
    const token = accessToken;
    const version = flowVersionRef.current;
    const preparedIntent = prepared.intent;
    setFlowAlert(null);
    setStage('signing');

    try {
      if (
        options === null ||
        options.network !== 'testnet' ||
        options.networkPassphrase !== TESTNET_NETWORK_PASSPHRASE ||
        preparedIntent.network !== 'testnet'
      ) {
        setStage('review');
        setFlowAlert({
          variant: 'danger',
          title: errorsCopy.networkMismatchTitle,
          body: errorsCopy.networkMismatchBody,
        });
        return;
      }

      const authorizeResult = await authorizePayment(token, preparedIntent.id);
      if (version !== flowVersionRef.current) return;
      if (!authorizeResult.ok) {
        if (isSessionFailure(authorizeResult.status, authorizeResult.code)) {
          handleSessionExpired();
          return;
        }
        if (authorizeResult.code === 'INTENT_EXPIRED' || authorizeResult.code === 'CONFLICT') {
          resetPayment();
          setFlowAlert({
            variant: 'warning',
            title: page.review.title,
            body:
              authorizeResult.code === 'INTENT_EXPIRED'
                ? page.review.authorizationExpired
                : prepareFailure(
                    authorizeResult.code,
                    authorizeResult.status,
                    authorizeResult.message,
                  ).body,
          });
          return;
        }
        const failure = prepareFailure(
          authorizeResult.code,
          authorizeResult.status,
          authorizeResult.message,
        );
        setStage('review');
        setFlowAlert({ ...failure, title: errorsCopy.authorizeTitle });
        return;
      }
      const authorization: AuthorizePaymentResponse = authorizeResult.data;
      if (
        authorization.intent.id !== preparedIntent.id ||
        authorization.networkPassphrase !== TESTNET_NETWORK_PASSPHRASE ||
        authorization.intent.sourceAddress !== preparedIntent.sourceAddress ||
        authorization.intent.recipientAddress !== preparedIntent.recipientAddress ||
        authorization.intent.amount !== preparedIntent.amount
      ) {
        await releaseIntent(token, preparedIntent.id);
        if (version !== flowVersionRef.current) return;
        resetPayment();
        setFlowAlert(
          authorization.networkPassphrase !== TESTNET_NETWORK_PASSPHRASE
            ? {
                variant: 'danger',
                title: errorsCopy.networkMismatchTitle,
                body: errorsCopy.networkMismatchBody,
              }
            : {
                variant: 'danger',
                title: errorsCopy.invalidBuildTitle,
                body: errorsCopy.invalidResponse,
              },
        );
        return;
      }

      let walletNetwork;
      try {
        walletNetwork = await freighterAdapter.getNetwork();
      } catch {
        if (version !== flowVersionRef.current) return;
        await releaseIntent(token, preparedIntent.id);
        if (version !== flowVersionRef.current) return;
        resetPayment();
        setFlowAlert({
          variant: 'warning',
          title: errorsCopy.walletUnavailableTitle,
          body: errorsCopy.walletUnavailableBody,
        });
        return;
      }
      if (version !== flowVersionRef.current) return;
      if (!isTestnetNetwork(walletNetwork)) {
        await releaseIntent(token, preparedIntent.id);
        if (version !== flowVersionRef.current) return;
        resetPayment();
        setFlowAlert({
          variant: 'danger',
          title: errorsCopy.networkMismatchTitle,
          body: errorsCopy.networkMismatchBody,
        });
        return;
      }

      const built = buildUnsignedPaymentXdr({
        sourceAddress: preparedIntent.sourceAddress,
        sequence: authorization.sequence,
        networkPassphrase: authorization.networkPassphrase,
        feeStroops: authorization.baseFeeStroops,
        txMaxTime: authorization.txMaxTime,
        recipient: preparedIntent.recipientAddress,
        assetCode: preparedIntent.assetCode,
        assetIssuer: preparedIntent.assetIssuer,
        amount: preparedIntent.amount,
      });
      if (!built.ok) {
        await releaseIntent(token, preparedIntent.id);
        if (version !== flowVersionRef.current) return;
        resetPayment();
        setFlowAlert(
          built.code === 'NETWORK_MISMATCH'
            ? {
                variant: 'danger',
                title: errorsCopy.networkMismatchTitle,
                body: errorsCopy.networkMismatchBody,
              }
            : {
                variant: 'danger',
                title: errorsCopy.invalidBuildTitle,
                body: errorsCopy.invalidBuildBody,
              },
        );
        return;
      }

      let signed;
      try {
        signed = await freighterAdapter.signTransaction(built.xdr, {
          address,
          networkPassphrase: authorization.networkPassphrase,
        });
      } catch (error) {
        if (version !== flowVersionRef.current) return;
        await releaseIntent(token, preparedIntent.id);
        if (version !== flowVersionRef.current) return;
        resetPayment();
        const code = error instanceof WalletAdapterError ? error.code : 'freighter_error';
        if (code === 'user_rejected') {
          setFlowAlert({
            variant: 'warning',
            title: errorsCopy.signingRejectedTitle,
            body: errorsCopy.signingRejectedBody,
          });
          useUiStore.getState().addToast(page.toasts.signingRejected, {
            variant: 'warning',
            key: `payment-sign-rejected:${preparedIntent.id}`,
          });
        } else if (code === 'freighter_unavailable') {
          setFlowAlert({
            variant: 'warning',
            title: errorsCopy.walletUnavailableTitle,
            body: errorsCopy.walletUnavailableBody,
          });
        } else {
          setFlowAlert({
            variant: 'danger',
            title: errorsCopy.signingFailedTitle,
            body: errorsCopy.signingFailedBody,
          });
        }
        return;
      }
      if (version !== flowVersionRef.current) return;
      if (signed.signerAddress !== '' && signed.signerAddress !== address) {
        await releaseIntent(token, preparedIntent.id);
        if (version !== flowVersionRef.current) return;
        resetPayment();
        setFlowAlert({
          variant: 'danger',
          title: errorsCopy.walletMismatchTitle,
          body: errorsCopy.walletMismatchBody,
        });
        return;
      }

      const signedResult = await registerSignedPayment(
        token,
        preparedIntent.id,
        signed.signedTxXdr,
      );
      if (version !== flowVersionRef.current) return;
      if (!signedResult.ok) {
        if (isSessionFailure(signedResult.status, signedResult.code)) {
          handleSessionExpired();
          return;
        }
        await releaseIntent(token, preparedIntent.id);
        if (version !== flowVersionRef.current) return;
        resetPayment();
        setFlowAlert(signedFailure(signedResult.code, signedResult.message));
        return;
      }
      const signedIntent = signedResult.data.intent;
      if (signedIntent.txHash === null) {
        await releaseIntent(token, preparedIntent.id);
        if (version !== flowVersionRef.current) return;
        resetPayment();
        setFlowAlert({
          variant: 'danger',
          title: errorsCopy.signedRegisterFailedTitle,
          body: errorsCopy.invalidResponse,
        });
        return;
      }

      setPrepared({ ...prepared, intent: signedIntent });
      setStage('submitting');
      setSubmitError(null);

      const horizonConfig = resolveStellarConfig();
      if (!horizonConfig.ok) {
        setBroadcastError(errorsCopy.horizonConfigBody);
        setStage('result');
        setVerifyResult(null);
        setSubmitError(`${errorsCopy.horizonConfigTitle}. ${errorsCopy.horizonConfigBody}`);
        return;
      }

      const broadcast = await broadcastSignedTransaction(
        horizonConfig.config.horizonUrl,
        signed.signedTxXdr,
      );
      if (version !== flowVersionRef.current) return;
      const accepted = broadcast.ok && broadcast.hash === signedIntent.txHash;
      setBroadcastError(accepted ? null : broadcastFailureBody(broadcast.code));

      const submitted = await markPaymentSubmitted(token, preparedIntent.id, {
        txHash: signedIntent.txHash,
        outcomeHint: accepted ? 'ACCEPTED' : 'ERROR',
        ...(accepted || broadcast.code === undefined ? {} : { errorCode: broadcast.code }),
      });
      if (version !== flowVersionRef.current) return;
      if (!submitted.ok) {
        if (isSessionFailure(submitted.status, submitted.code)) {
          handleSessionExpired();
          return;
        }
        setStage('result');
        setVerifyResult(null);
        setSubmitError(
          submitted.code === 'NETWORK_ERROR'
            ? page.errors.networkError
            : errorsCopy.submitFailedBody,
        );
        return;
      }
      setVerifyResult(submitted.data);
      setPollAttempts(0);
      setStage('result');
    } finally {
      confirmBusyRef.current = false;
    }
  };

  const checkVerification = useCallback(
    async (fromPoll: boolean) => {
      if (accessToken === null || prepared === null) return;
      const version = flowVersionRef.current;
      if (fromPoll) {
        setPollAttempts((count) => count + 1);
      } else {
        setCheckingVerification(true);
        setPollAttempts(0);
      }
      const result = await verifyPayment(accessToken, prepared.intent.id);
      if (version !== flowVersionRef.current) return;
      if (!fromPoll) setCheckingVerification(false);
      if (result.ok) {
        setSubmitError(null);
        setVerifyResult(result.data);
        return;
      }
      if (isSessionFailure(result.status, result.code)) {
        handleSessionExpired();
        return;
      }
      setSubmitError(resultCopy.couldNotVerifyBody);
    },
    [accessToken, prepared, handleSessionExpired, resultCopy.couldNotVerifyBody],
  );

  useEffect(() => {
    if (stage !== 'result' || verifyResult === null || prepared === null) return;
    const currentStatus = verifyResult.status;
    if (
      currentStatus !== 'PENDING_VERIFICATION' &&
      currentStatus !== 'SUBMITTED' &&
      currentStatus !== 'SIGNED'
    ) {
      return;
    }
    if (pollAttempts >= MAX_POLLS) return;
    const timer = window.setTimeout(() => {
      void checkVerification(true);
    }, POLL_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [stage, verifyResult, prepared, pollAttempts, checkVerification]);

  const handleNewPayment = () => {
    resetPayment();
    setRecipient('');
    setAmount('');
    setFieldErrors({});
    void refreshBalances();
  };

  const authBadge = authBadgeCopy(authStatus, authErrorCode);
  const networkName = describeWalletNetwork(walletNetwork);
  const wrongNetworkMessage = page.gate.wrongNetworkBody.replace('{network}', networkName);
  const resultStatus = verifyResult?.status ?? null;
  const resultIntent = verifyResult?.intent ?? prepared?.intent ?? null;
  const resultHash = verifyResult?.txHash ?? resultIntent?.txHash ?? null;
  const resultExplorer = verifyResult?.explorerUrl ?? resultIntent?.explorerUrl ?? null;
  const resultLedger = verifyResult?.ledger ?? resultIntent?.verifiedLedger ?? null;

  const renderWalletGate = (): ReactNode => {
    if (status === 'idle' || status === 'checking' || status === 'connecting') {
      const title = status === 'connecting' ? page.gate.connectingTitle : page.gate.checkingTitle;
      const body = status === 'connecting' ? page.gate.connectingBody : page.gate.checkingBody;
      return (
        <Card className="send-state-card">
          <div className="send-loading" role="status" aria-live="polite">
            <span className="btn__spinner" aria-hidden="true" />
            <div>
              <h2>{title}</h2>
              <p>{body}</p>
            </div>
          </div>
        </Card>
      );
    }

    if (status === 'connected' && authStatus === 'authenticated') return null;

    if (status === 'connected') {
      return (
        <Card className="send-state-card">
          <div className="send-state-card__head">
            <span className="send-state-card__icon" aria-hidden="true">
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
        <Card className="send-state-card">
          <Alert variant="danger" title={page.gate.wrongNetworkTitle} role="alert">
            {wrongNetworkMessage}
          </Alert>
          <Button variant="secondary" onClick={() => void checkWallet()}>
            {page.gate.checkNetwork}
          </Button>
        </Card>
      );
    }

    if (status === 'unavailable') {
      return (
        <Card className="send-state-card">
          <div className="send-state-card__head">
            <span className="send-state-card__icon" aria-hidden="true">
              <Icon name="wallet" size={24} />
            </span>
            <div>
              <h2>{page.gate.unavailableTitle}</h2>
              <p>{page.gate.unavailableBody}</p>
            </div>
          </div>
          <Button variant="secondary" onClick={() => void checkWallet()}>
            {en.connect.checkAgain}
          </Button>
        </Card>
      );
    }

    if (status === 'config_error') {
      return (
        <Card className="send-state-card">
          <Alert variant="danger" title={en.connect.configErrorTitle}>
            {en.connect.configErrorBody}
          </Alert>
        </Card>
      );
    }

    const isError = status === 'error' || status === 'rejected';
    return (
      <Card className="send-state-card">
        <div className="send-state-card__head">
          <span className="send-state-card__icon" aria-hidden="true">
            <Icon name="wallet" size={24} />
          </span>
          <div>
            <h2>{page.gate.connectTitle}</h2>
            <p>{page.gate.connectBody}</p>
          </div>
        </div>
        {isError && errorCode ? (
          <Alert variant="warning">
            {status === 'rejected' ? en.connect.rejectedBody : en.connect.errorBody}
          </Alert>
        ) : null}
        <Button
          size="lg"
          leftIcon={<Icon name="wallet" size={18} />}
          onClick={() => void connectWallet()}
        >
          {status === 'rejected' || status === 'error'
            ? page.gate.retryButton
            : page.gate.connectButton}
        </Button>
      </Card>
    );
  };

  const renderForm = (): ReactNode => {
    const availableText = availableBalanceCopy(assetCode, availableBalance);
    const assetOptions =
      options?.assets.map((asset) => ({
        value: asset.code,
        label:
          asset.code === 'XLM'
            ? asset.code
            : selectedAsset?.issuer === asset.issuer
              ? page.form.usdcAssetLabel
              : `${page.form.usdcAssetLabel}`,
      })) ?? [];
    const balanceUnavailableMessage =
      assetCode === 'XLM'
        ? page.form.balanceUnavailableBody
        : usdcStatus === 'missing_trustline'
          ? page.form.usdcNoTrustline
          : page.form.usdcNotSupported;

    return (
      <div className="send-content">
        <StepIndicator stage={stage} resultStatus={null} />
        <div className="send-layout">
          <Card
            title={page.form.title}
            description={page.form.description}
            headingLevel={2}
            className="send-card"
          >
            {flowAlert ? (
              <Alert
                variant={flowAlert.variant}
                title={flowAlert.title}
                role={flowAlert.variant === 'danger' ? 'alert' : 'status'}
                action={
                  <Button variant="ghost" size="sm" onClick={() => setFlowAlert(null)}>
                    {en.common.close}
                  </Button>
                }
              >
                {flowAlert.body}
              </Alert>
            ) : null}

            <form className="send-form" onSubmit={(event) => void handleReview(event)} noValidate>
              <AddressInput
                label={page.form.recipientLabel}
                hint={page.form.recipientHint}
                placeholder={page.form.recipientPlaceholder}
                value={recipient}
                onChange={(event) => updateRecipient(event.target.value)}
                error={fieldErrors.recipient}
                disabled={stage === 'preparing'}
                maxLength={128}
                autoCapitalize="characters"
                required
              />

              <div className="send-form__row">
                <Select
                  label={page.form.assetLabel}
                  hint={
                    selectedAsset?.code === 'USDC' && selectedAsset.issuer
                      ? `${page.form.assetIssuerLabel}: ${selectedAsset.issuer}`
                      : page.form.assetHint
                  }
                  options={assetOptions}
                  value={assetCode}
                  onChange={(event) => updateAssetCode(event.target.value)}
                  error={fieldErrors.assetCode}
                  disabled={stage === 'preparing' || assetOptions.length <= 1}
                  required
                />
                <AmountInput
                  label={page.form.amountLabel}
                  hint={page.form.amountHint}
                  placeholder={page.form.amountPlaceholder}
                  asset={assetCode}
                  value={amount}
                  onChange={(event) => updateAmount(event.target.value)}
                  error={fieldErrors.amount}
                  disabled={stage === 'preparing'}
                  required
                />
              </div>

              {options?.usdcProblem === 'not_approved' ||
              options?.usdcProblem === 'invalid_issuer' ? (
                <p className="send-form__note">
                  {options.usdcProblem === 'invalid_issuer'
                    ? page.options.usdcInvalid
                    : page.options.usdcUnavailable}
                </p>
              ) : null}

              <div className="send-balance-row">
                <div>
                  <span className="send-balance-row__label">
                    {page.form.availableLabel} {assetCode}
                  </span>
                  <strong className="send-balance-row__value tabular">{availableText}</strong>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Icon name="refresh" size={15} />}
                  isLoading={balanceStatus === 'loading'}
                  onClick={() => void refreshBalances()}
                >
                  {balanceStatus === 'loading' ? en.wallet.refreshing : en.wallet.refreshBalances}
                </Button>
              </div>

              {!balanceReady ? (
                <Alert variant="warning" title={page.form.balanceUnavailableTitle}>
                  {balanceStatus === 'idle' || balanceStatus === 'loading'
                    ? page.form.loadingBalance
                    : balanceUnavailableMessage}
                </Alert>
              ) : null}

              <div className="send-form__actions">
                <Button
                  type="submit"
                  size="lg"
                  isLoading={stage === 'preparing'}
                  disabled={!balanceReady}
                  rightIcon={<Icon name="arrow-right" size={18} />}
                >
                  {stage === 'preparing' ? page.form.reviewing : page.form.reviewButton}
                </Button>
                <p className="send-form__secure">
                  <Icon name="lock" size={14} />
                  {page.form.secureNote}
                </p>
              </div>
            </form>
          </Card>

          <aside
            className="send-sidebar"
            aria-label={`${page.form.availableLabel} & ${page.form.stepsLabel}`}
          >
            <AvailableBalanceCard
              assetCode={assetCode}
              available={availableBalance}
              fetchedAt={balancesFetchedAt}
            />
            <SideNotes assetCode={assetCode} />
          </aside>
        </div>
      </div>
    );
  };

  const renderReview = (): ReactNode => {
    if (prepared === null) return null;
    const intent = prepared.intent;
    const review = page.review;
    const feeXlm = intent.feeXlm ?? '—';
    return (
      <div className="send-content" ref={stageFocusRef} tabIndex={-1}>
        <StepIndicator stage={stage} resultStatus={null} />
        <div className="send-layout">
          <Card className="send-card send-review-card">
            {flowAlert ? (
              <Alert
                variant={flowAlert.variant}
                title={flowAlert.title}
                role={flowAlert.variant === 'danger' ? 'alert' : 'status'}
                action={
                  <Button variant="ghost" size="sm" onClick={() => setFlowAlert(null)}>
                    {en.common.close}
                  </Button>
                }
              >
                {flowAlert.body}
              </Alert>
            ) : null}

            <div className="send-review-heading">
              <div>
                <p className="send-eyebrow">{page.eyebrow}</p>
                <h2>{review.title}</h2>
                <p>{review.description}</p>
              </div>
              <StatusBadge status="pending">{page.form.stepReview}</StatusBadge>
            </div>

            <dl className="send-details">
              <div className="send-details__row">
                <dt>{review.recipientLabel}</dt>
                <dd className="send-details__mono">{intent.recipientAddress}</dd>
              </div>
              <div className="send-details__row">
                <dt>{review.assetLabel}</dt>
                <dd>
                  {intent.assetCode}
                  {intent.assetIssuer ? (
                    <span className="send-details__issuer"> · {intent.assetIssuer}</span>
                  ) : null}
                </dd>
              </div>
              <div className="send-details__row">
                <dt>{review.amountLabel}</dt>
                <dd className="tabular">
                  {intent.amount} {intent.assetCode}
                </dd>
              </div>
              <div className="send-details__row">
                <dt>{review.networkLabel}</dt>
                <dd>{review.networkValue}</dd>
              </div>
              {intent.expiresAt ? (
                <div className="send-details__row">
                  <dt>{review.expiresLabel}</dt>
                  <dd>
                    <time dateTime={intent.expiresAt}>{formatFetchedAt(intent.expiresAt)}</time>
                  </dd>
                </div>
              ) : null}
            </dl>

            <FeeBreakdown
              networkFee={`${feeXlm} XLM`}
              serviceFee="0.0000000 XLM"
              total={intent.totalDebit ?? '—'}
              networkFeeLabel={review.feeLabel}
              serviceFeeLabel={review.serviceFeeLabel}
              totalLabel={review.totalLabel}
              note={review.feeNote}
            />

            {intent.warnings.map((warning) => (
              <Alert key={warning.code} variant="warning" role="note">
                {warning.code === 'DEFAULT_LIMIT_APPLIED'
                  ? review.defaultLimitWarning
                  : warning.message}
              </Alert>
            ))}

            <section className="send-limits" aria-label={review.limitsLabel}>
              <h3>{review.limitsLabel}</h3>
              <dl className="send-limits__grid">
                <div>
                  <dt>{review.maxPerTransaction}</dt>
                  <dd className="tabular">
                    {prepared.limits.maxPerTransaction} {intent.assetCode}
                  </dd>
                </div>
                <div>
                  <dt>{review.dailyLimit}</dt>
                  <dd className="tabular">
                    {prepared.limits.dailyLimit} {intent.assetCode}
                  </dd>
                </div>
                <div>
                  <dt>{review.remainingToday}</dt>
                  <dd className="tabular">
                    {prepared.limits.remainingToday} {intent.assetCode}
                  </dd>
                </div>
              </dl>
            </section>

            {stage === 'signing' ? (
              <div className="send-signing" role="status" aria-live="polite">
                <span className="btn__spinner" aria-hidden="true" />
                <div>
                  <p className="send-signing__title">{review.confirming}</p>
                  <p className="send-signing__body">{review.signingNote}</p>
                </div>
              </div>
            ) : (
              <p className="send-form__secure send-review-note">
                <Icon name="lock" size={14} />
                {review.signingNote}
              </p>
            )}

            <div className="send-review__actions">
              <Button
                variant="secondary"
                size="lg"
                disabled={stage === 'signing'}
                onClick={handleEdit}
              >
                {review.editButton}
              </Button>
              <Button
                size="lg"
                isLoading={stage === 'signing'}
                disabled={stage === 'signing'}
                leftIcon={<Icon name="shield" size={18} />}
                onClick={() => void handleConfirm()}
              >
                {stage === 'signing' ? review.confirming : review.confirmButton}
              </Button>
            </div>
          </Card>

          <aside className="send-sidebar" aria-label={review.limitsLabel}>
            <AvailableBalanceCard
              assetCode={assetCode}
              available={availableBalance}
              fetchedAt={balancesFetchedAt}
            />
            <SideNotes assetCode={intent.assetCode} />
          </aside>
        </div>
      </div>
    );
  };

  const renderResult = (): ReactNode => {
    if (stage === 'submitting') {
      return (
        <div className="send-content" ref={stageFocusRef} tabIndex={-1}>
          <StepIndicator stage={stage} resultStatus={null} />
          <Card className="send-state-card">
            <div className="send-loading" role="status" aria-live="polite">
              <span className="btn__spinner" aria-hidden="true" />
              <div>
                <h2>{resultCopy.submittingTitle}</h2>
                <p>{resultCopy.submittingBody}</p>
              </div>
            </div>
          </Card>
        </div>
      );
    }

    if (resultIntent === null) {
      return (
        <div className="send-content" ref={stageFocusRef} tabIndex={-1}>
          <Card className="send-state-card">
            <Alert variant="danger" title={errorsCopy.submitFailedTitle}>
              {submitError ?? errorsCopy.submitFailedBody}
            </Alert>
            <div className="send-result__actions">
              <Button
                variant="secondary"
                isLoading={checkingVerification}
                onClick={() => void checkVerification(false)}
              >
                {resultCopy.checkStatus}
              </Button>
              <Link to="/dashboard" className="btn btn--secondary btn--md">
                {resultCopy.backToDashboard}
              </Link>
            </div>
          </Card>
        </div>
      );
    }

    const hashBlock = (
      <TransactionHashBlock
        hash={resultHash}
        explorerUrl={resultExplorer}
        label={resultCopy.txHashLabel}
        copyLabel={resultCopy.copyHash}
      />
    );
    const actions = (showNewPayment: boolean) => (
      <div className="send-result__actions">
        {showNewPayment ? (
          <Button size="lg" onClick={handleNewPayment}>
            {resultCopy.newPayment}
          </Button>
        ) : (
          <Button
            size="lg"
            isLoading={checkingVerification}
            disabled={checkingVerification}
            leftIcon={<Icon name="refresh" size={16} />}
            onClick={() => void checkVerification(false)}
          >
            {checkingVerification ? resultCopy.checking : resultCopy.checkAgain}
          </Button>
        )}
        <Link to="/dashboard" className="btn btn--secondary btn--md">
          {resultCopy.backToDashboard}
        </Link>
      </div>
    );

    if (verifyResult === null) {
      return (
        <div className="send-content" ref={stageFocusRef} tabIndex={-1}>
          <Card className="send-state-card">
            <Alert variant="danger" title={errorsCopy.submitFailedTitle}>
              {submitError ?? errorsCopy.submitFailedBody}
            </Alert>
            {broadcastError ? (
              <Alert variant="warning" title={errorsCopy.broadcastFailedTitle}>
                {broadcastError}
              </Alert>
            ) : null}
            {hashBlock}
            {actions(false)}
          </Card>
        </div>
      );
    }

    if (resultStatus === 'SUCCESSFUL') {
      return (
        <div className="send-content" ref={stageFocusRef} tabIndex={-1}>
          <StepIndicator stage={stage} resultStatus={resultStatus} />
          <Card className="send-card send-result-card send-result-card--success">
            <div className="send-result-hero">
              <span
                className="send-result-hero__icon send-result-hero__icon--success"
                aria-hidden="true"
              >
                <Icon name="check" size={28} />
              </span>
              <div>
                <p className="send-eyebrow">{page.eyebrow}</p>
                <h2>{resultCopy.successTitle}</h2>
                <p>{resultCopy.successBody}</p>
              </div>
            </div>
            <ResultDetails intent={resultIntent} ledger={resultLedger} />
            <FeeBreakdown
              networkFee={`${resultIntent.feeXlm ?? '—'} XLM`}
              serviceFee="0.0000000 XLM"
              total={resultIntent.totalDebit ?? '—'}
              networkFeeLabel={page.review.feeLabel}
              serviceFeeLabel={page.review.serviceFeeLabel}
              totalLabel={page.review.totalLabel}
            />
            {hashBlock}
            {actions(true)}
          </Card>
        </div>
      );
    }

    if (resultStatus === 'FAILED') {
      return (
        <div className="send-content" ref={stageFocusRef} tabIndex={-1}>
          <StepIndicator stage={stage} resultStatus={resultStatus} />
          <Card className="send-state-card send-result-card--failed">
            <div className="send-result-hero" role="alert">
              <span
                className="send-result-hero__icon send-result-hero__icon--failed"
                aria-hidden="true"
              >
                <Icon name="alert" size={26} />
              </span>
              <div>
                <p className="send-eyebrow">{page.eyebrow}</p>
                <h2>{resultCopy.failedTitle}</h2>
                <p>
                  {resultIntent.failureReason === 'VERIFICATION_MISMATCH'
                    ? resultCopy.failedMismatchBody
                    : resultCopy.failedBody}
                </p>
              </div>
            </div>
            <ResultDetails intent={resultIntent} ledger={resultLedger} />
            {hashBlock}
            {actions(true)}
          </Card>
        </div>
      );
    }

    if (resultStatus === 'EXPIRED') {
      return (
        <div className="send-content" ref={stageFocusRef} tabIndex={-1}>
          <StepIndicator stage={stage} resultStatus={resultStatus} />
          <Card className="send-state-card">
            <div className="send-result-hero" role="status">
              <span
                className="send-result-hero__icon send-result-hero__icon--pending"
                aria-hidden="true"
              >
                <Icon name="clock" size={26} />
              </span>
              <div>
                <p className="send-eyebrow">{page.eyebrow}</p>
                <h2>{resultCopy.expiredTitle}</h2>
                <p>{resultCopy.expiredBody}</p>
              </div>
            </div>
            {hashBlock}
            {actions(true)}
          </Card>
        </div>
      );
    }

    if (
      resultStatus === 'PENDING_VERIFICATION' ||
      resultStatus === 'SUBMITTED' ||
      resultStatus === 'SIGNED' ||
      resultStatus === 'VERIFICATION_REQUIRED'
    ) {
      const needsMoreChecks =
        resultStatus === 'VERIFICATION_REQUIRED' ||
        pollAttempts >= MAX_POLLS ||
        checkingVerification;
      const title =
        resultStatus === 'VERIFICATION_REQUIRED'
          ? resultCopy.requiredTitle
          : resultCopy.pendingTitle;
      const body =
        resultStatus === 'VERIFICATION_REQUIRED' ? resultCopy.requiredBody : resultCopy.pendingBody;
      return (
        <div className="send-content" ref={stageFocusRef} tabIndex={-1}>
          <StepIndicator stage={stage} resultStatus={resultStatus} />
          <Card className="send-card send-result-card">
            <div className="send-result-hero" role="status" aria-live="polite">
              <span
                className="send-result-hero__icon send-result-hero__icon--pending"
                aria-hidden="true"
              >
                {needsMoreChecks ? (
                  <Icon name="clock" size={26} />
                ) : (
                  <span className="btn__spinner" />
                )}
              </span>
              <div>
                <p className="send-eyebrow">{resultCopy.verifyingTitle}</p>
                <h2>{title}</h2>
                <p>{body}</p>
              </div>
            </div>
            {broadcastError ? (
              <Alert variant="warning" title={errorsCopy.broadcastFailedTitle}>
                {broadcastError}
              </Alert>
            ) : null}
            {submitError ? (
              <Alert variant="danger" title={resultCopy.couldNotVerifyTitle}>
                {submitError}
              </Alert>
            ) : null}
            <ResultDetails intent={resultIntent} ledger={null} />
            {hashBlock}
            <p className="send-form__secure">
              <Icon name="lock" size={14} />
              {resultCopy.limitsHeldNote}
            </p>
            {actions(false)}
          </Card>
        </div>
      );
    }

    return (
      <div className="send-content" ref={stageFocusRef} tabIndex={-1}>
        <Card className="send-state-card">
          <Alert variant="danger" title={resultCopy.unknownTitle}>
            {resultCopy.unknownBody}
          </Alert>
          {hashBlock}
          {actions(false)}
        </Card>
      </div>
    );
  };

  let content: ReactNode;
  if (status !== 'connected' || authStatus !== 'authenticated') {
    content = renderWalletGate();
  } else if (optionsStatus === 'loading' || optionsStatus === 'idle') {
    content = (
      <Card className="send-state-card">
        <div className="send-loading" role="status" aria-live="polite">
          <span className="btn__spinner" aria-hidden="true" />
          <div>
            <h2>{page.options.loading}</h2>
            <p>{page.gate.checkingBody}</p>
          </div>
        </div>
      </Card>
    );
  } else if (optionsStatus === 'error') {
    content = (
      <Card className="send-state-card">
        <ErrorState
          title={page.options.loadErrorTitle}
          message={optionsError || page.options.loadErrorBody}
          onRetry={() => void loadOptions()}
          retryLabel={page.options.retry}
        />
      </Card>
    );
  } else if (options === null || !options.paymentsEnabled) {
    content = (
      <Card className="send-state-card">
        <Alert variant="warning" title={page.options.disabledTitle} role="status">
          {page.options.disabledBody}
        </Alert>
      </Card>
    );
  } else if (stage === 'form' || stage === 'preparing') {
    content = renderForm();
  } else if (stage === 'review' || stage === 'signing') {
    content = renderReview();
  } else {
    content = renderResult();
  }

  return (
    <div className="page-shell send-page">
      <header className="page-header send-header">
        <div className="send-header__copy">
          <p className="send-eyebrow">{page.eyebrow}</p>
          <h1>{page.title}</h1>
          <p className="page-header__description">{page.description}</p>
        </div>
        <div
          className="send-header__badges"
          role="group"
          aria-label={en.pages.dashboard.statusRegionLabel}
        >
          <Badge variant="info" className="send-network-badge">
            <Icon name="globe" size={14} />
            {page.form.testnetValue}
          </Badge>
          {status === 'connected' ? (
            <StatusBadge status="success">{en.wallet.connectedBadge}</StatusBadge>
          ) : null}
          {status === 'connected' ? (
            <StatusBadge status={authBadge.status}>{authBadge.label}</StatusBadge>
          ) : null}
        </div>
      </header>
      {content}
    </div>
  );
}
