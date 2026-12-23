import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StrKey } from '@stellar/stellar-sdk';
import { en } from '../../locales/en';
import { WalletAdapterError, freighterAdapter } from '../../lib/wallet/freighter';
import { buildUnsignedPaymentXdr } from '../../lib/payments/transaction';
import {
  authorizePayment,
  broadcastSignedTransaction,
  markPaymentSubmitted,
  preparePayment,
  registerSignedPayment,
  rejectPayment,
  verifyPayment,
} from '../../lib/payments/api';
import type {
  AuthorizePaymentResponse,
  PreparePaymentResponse,
  VerifyPaymentResponse,
} from '../../lib/payments/api';
import {
  TESTNET_NETWORK_PASSPHRASE,
  isTestnetNetwork,
  resolveStellarConfig,
} from '../../lib/stellar/network';
import { useUiStore } from '../../stores/uiStore';
import { useWalletStore } from '../../stores/walletStore';
import { Alert, Badge, Button, Card, CopyButton, Icon } from '../ui';
import { WalletAuthPanel } from '../wallet/WalletAuthPanel';
import type { PaymentCard } from '../../lib/ai/api';

const MAX_POLLS = 20;
const POLL_INTERVAL_MS = 2500;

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

function isSessionFailure(status: number, code: string): boolean {
  return (
    status === 401 ||
    code === 'UNAUTHENTICATED' ||
    code === 'SESSION_REVOKED' ||
    code === 'INVALID_TOKEN'
  );
}

export function AssistantPaymentCard({ draft }: { readonly draft: PaymentCard }) {
  const page = en.pages.send;
  const resultCopy = page.result;
  const errorsCopy = page.errors;

  const status = useWalletStore((state) => state.status);
  const address = useWalletStore((state) => state.address);
  const walletNetwork = useWalletStore((state) => state.walletNetwork);
  const authStatus = useWalletStore((state) => state.authStatus);
  const accessToken = useWalletStore((state) => state.accessToken);
  const sessionExpiresAt = useWalletStore((state) => state.sessionExpiresAt);
  const checkWallet = useWalletStore((state) => state.checkWallet);
  const connectWallet = useWalletStore((state) => state.connectWallet);
  const expireSession = useWalletStore((state) => state.expireSession);

  const recipient = draft.recipientAddress ?? '';
  const assetCode = draft.assetCode ?? 'XLM';
  const amount = draft.amount ?? '';

  const [phase, setPhase] = useState<'review' | 'preparing' | 'signing' | 'submitting' | 'result'>(
    'review',
  );
  const [prepared, setPrepared] = useState<PreparePaymentResponse | null>(null);
  const [verifyResult, setVerifyResult] = useState<VerifyPaymentResponse | null>(null);
  const [flowAlert, setFlowAlert] = useState<{
    variant: 'warning' | 'danger';
    title: string;
    body: string;
  } | null>(null);
  const [broadcastError, setBroadcastError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pollAttempts, setPollAttempts] = useState(0);
  const [checkingVerification, setCheckingVerification] = useState(false);

  const flowVersionRef = useRef(0);
  const idempotencyKeyRef = useRef<string | null>(null);
  const confirmBusyRef = useRef(false);
  const lastNotifiedStatusRef = useRef<string | null>(null);

  const handleSessionExpired = useCallback(() => {
    flowVersionRef.current += 1;
    expireSession();
    useUiStore.getState().addToast(page.toasts.sessionExpired, {
      variant: 'warning',
      key: `assistant-payment-session-expired:${Date.now()}`,
    });
  }, [expireSession, page.toasts.sessionExpired]);

  const resetPayment = useCallback(() => {
    flowVersionRef.current += 1;
    confirmBusyRef.current = false;
    idempotencyKeyRef.current = null;
    lastNotifiedStatusRef.current = null;
    setPhase('review');
    setPrepared(null);
    setVerifyResult(null);
    setFlowAlert(null);
    setBroadcastError(null);
    setSubmitError(null);
    setPollAttempts(0);
    setCheckingVerification(false);
  }, []);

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

  const walletGate = useMemo(() => {
    if (status === 'idle' || status === 'checking' || status === 'connecting') {
      return (
        <Card className="assistant-state-card">
          <div className="assistant-loading" role="status" aria-live="polite">
            <span className="btn__spinner" aria-hidden="true" />
            <div>
              <h2>
                {status === 'connecting' ? page.gate.connectingTitle : page.gate.checkingTitle}
              </h2>
              <p>{status === 'connecting' ? page.gate.connectingBody : page.gate.checkingBody}</p>
            </div>
          </div>
        </Card>
      );
    }
    if (status === 'connected' && authStatus === 'authenticated') return null;
    if (status === 'connected') {
      return (
        <Card className="assistant-state-card">
          <div className="assistant-state-card__head">
            <span className="assistant-state-card__icon" aria-hidden="true">
              <Icon name="shield" size={24} />
            </span>
            <div>
              <h2>{page.gate.signInTitle}</h2>
              <p>{page.gate.signInBody}</p>
            </div>
          </div>
          <WalletAuthPanel showAuth showSessionNotice />
        </Card>
      );
    }
    if (status === 'wrong_network') {
      return (
        <Card className="assistant-state-card">
          <Alert variant="danger" title={page.gate.wrongNetworkTitle} role="alert">
            {page.gate.wrongNetworkBody.replace('{network}', walletNetwork ?? '')}
          </Alert>
          <Button variant="secondary" onClick={() => void checkWallet()}>
            {page.gate.checkNetwork}
          </Button>
        </Card>
      );
    }
    if (status === 'disconnected') {
      return (
        <Card className="assistant-state-card assistant-state-card--connect">
          <span className="assistant-state-card__icon" aria-hidden="true">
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
    return null;
  }, [status, authStatus, walletNetwork, checkWallet, connectWallet]); // eslint-disable-line react-hooks/exhaustive-deps

  const checkVerification = useCallback(async () => {
    if (accessToken === null || prepared === null) return;
    const version = flowVersionRef.current;
    setCheckingVerification(true);
    const result = await verifyPayment(accessToken, prepared.intent.id);
    if (version !== flowVersionRef.current) return;
    setCheckingVerification(false);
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
  }, [accessToken, prepared, handleSessionExpired, resultCopy.couldNotVerifyBody]);

  useEffect(() => {
    if (phase !== 'result' || verifyResult === null || prepared === null) return;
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
      setPollAttempts((c) => c + 1);
      void checkVerification();
    }, POLL_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [phase, verifyResult, prepared, pollAttempts, checkVerification]);

  useEffect(() => {
    if (phase !== 'result' || verifyResult === null || prepared === null) return;
    const intentId = prepared.intent.id;
    const currentStatus = verifyResult.status;
    if (lastNotifiedStatusRef.current === currentStatus) return;
    lastNotifiedStatusRef.current = currentStatus;
    if (currentStatus === 'SUCCESSFUL') {
      useUiStore.getState().addToast(page.toasts.verifiedSuccess, {
        variant: 'success',
        key: `assistant-payment-success:${intentId}`,
      });
    }
  }, [phase, verifyResult, prepared, page.toasts]);

  const gate = walletGate;
  if (gate !== null) return gate;

  if (accessToken === null || address === null) {
    return null;
  }

  const handleConfirm = async () => {
    if (phase !== 'review' || confirmBusyRef.current) return;
    if (!StrKey.isValidEd25519PublicKey(recipient) || recipient === address) return;
    confirmBusyRef.current = true;
    const token = accessToken;
    const version = flowVersionRef.current;
    setFlowAlert(null);
    setPhase('preparing');
    if (idempotencyKeyRef.current === null) {
      idempotencyKeyRef.current = createIdempotencyKey();
    }
    const idempotencyKey = idempotencyKeyRef.current;

    const prepareResult = await preparePayment(
      token,
      { recipient, assetCode, amount, source: 'AI' },
      idempotencyKey,
    );
    if (version !== flowVersionRef.current) return;
    if (!prepareResult.ok) {
      setPhase('review');
      if (isSessionFailure(prepareResult.status, prepareResult.code)) {
        handleSessionExpired();
        return;
      }
      setFlowAlert({
        variant:
          prepareResult.code === 'INSUFFICIENT_BALANCE' || prepareResult.code === 'LIMIT_EXCEEDED'
            ? 'warning'
            : 'danger',
        title: errorsCopy.prepareTitle,
        body: prepareResult.message,
      });
      return;
    }
    const intent = prepareResult.data.intent;
    setPrepared(prepareResult.data);
    setPhase('signing');

    // Authorize
    const authorizeResult = await authorizePayment(token, intent.id);
    if (version !== flowVersionRef.current) return;
    if (!authorizeResult.ok) {
      setPhase('review');
      if (isSessionFailure(authorizeResult.status, authorizeResult.code)) {
        handleSessionExpired();
        return;
      }
      setFlowAlert({
        variant: 'danger',
        title: errorsCopy.authorizeTitle,
        body: authorizeResult.message,
      });
      return;
    }
    const authorization: AuthorizePaymentResponse = authorizeResult.data;
    if (authorization.networkPassphrase !== TESTNET_NETWORK_PASSPHRASE) {
      await rejectPayment(token, intent.id);
      resetPayment();
      setFlowAlert({
        variant: 'danger',
        title: errorsCopy.networkMismatchTitle,
        body: errorsCopy.networkMismatchBody,
      });
      return;
    }

    // Wallet checks
    let walletNetwork;
    try {
      walletNetwork = await freighterAdapter.getNetwork();
    } catch {
      await rejectPayment(token, intent.id);
      resetPayment();
      setFlowAlert({
        variant: 'warning',
        title: errorsCopy.walletUnavailableTitle,
        body: errorsCopy.walletUnavailableBody,
      });
      return;
    }
    if (!isTestnetNetwork(walletNetwork)) {
      await rejectPayment(token, intent.id);
      resetPayment();
      setFlowAlert({
        variant: 'danger',
        title: errorsCopy.networkMismatchTitle,
        body: errorsCopy.networkMismatchBody,
      });
      return;
    }

    const built = buildUnsignedPaymentXdr({
      sourceAddress: intent.sourceAddress,
      sequence: authorization.sequence,
      networkPassphrase: authorization.networkPassphrase,
      feeStroops: authorization.baseFeeStroops,
      txMaxTime: authorization.txMaxTime,
      recipient: intent.recipientAddress,
      assetCode: intent.assetCode,
      assetIssuer: intent.assetIssuer,
      amount: intent.amount,
    });
    if (!built.ok) {
      await rejectPayment(token, intent.id);
      resetPayment();
      setFlowAlert({
        variant: 'danger',
        title: errorsCopy.invalidBuildTitle,
        body:
          built.code === 'NETWORK_MISMATCH'
            ? errorsCopy.networkMismatchBody
            : errorsCopy.invalidBuildBody,
      });
      return;
    }

    let signed;
    try {
      signed = await freighterAdapter.signTransaction(built.xdr, {
        address,
        networkPassphrase: authorization.networkPassphrase,
      });
    } catch (error) {
      await rejectPayment(token, intent.id);
      resetPayment();
      const code = error instanceof WalletAdapterError ? error.code : 'freighter_error';
      setFlowAlert({
        variant: code === 'user_rejected' ? 'warning' : 'danger',
        title:
          code === 'user_rejected'
            ? errorsCopy.signingRejectedTitle
            : code === 'freighter_unavailable'
              ? errorsCopy.walletUnavailableTitle
              : errorsCopy.signingFailedTitle,
        body:
          code === 'user_rejected'
            ? errorsCopy.signingRejectedBody
            : code === 'freighter_unavailable'
              ? errorsCopy.walletUnavailableBody
              : errorsCopy.signingFailedBody,
      });
      if (code === 'user_rejected') {
        useUiStore.getState().addToast(page.toasts.signingRejected, {
          variant: 'warning',
          key: `assistant-payment-sign-rejected:${intent.id}`,
        });
      }
      return;
    }
    if (signed.signerAddress !== '' && signed.signerAddress !== address) {
      await rejectPayment(token, intent.id);
      resetPayment();
      setFlowAlert({
        variant: 'danger',
        title: errorsCopy.walletMismatchTitle,
        body: errorsCopy.walletMismatchBody,
      });
      return;
    }

    const signedResult = await registerSignedPayment(token, intent.id, signed.signedTxXdr);
    if (version !== flowVersionRef.current) return;
    if (!signedResult.ok) {
      if (isSessionFailure(signedResult.status, signedResult.code)) {
        handleSessionExpired();
        return;
      }
      await rejectPayment(token, intent.id);
      resetPayment();
      setFlowAlert({
        variant: 'danger',
        title: errorsCopy.signedRegisterFailedTitle,
        body: signedResult.message,
      });
      return;
    }
    const signedIntent = signedResult.data.intent;
    if (signedIntent.txHash === null) {
      await rejectPayment(token, intent.id);
      resetPayment();
      setFlowAlert({
        variant: 'danger',
        title: errorsCopy.signedRegisterFailedTitle,
        body: errorsCopy.invalidResponse,
      });
      return;
    }
    setPrepared({ ...prepareResult.data, intent: signedIntent });

    // Submit
    setPhase('submitting');
    const horizonConfig = resolveStellarConfig();
    let accepted = false;
    let broadcastCode: string | undefined;
    if (horizonConfig.ok) {
      const broadcast = await broadcastSignedTransaction(
        horizonConfig.config.horizonUrl,
        signed.signedTxXdr,
      );
      accepted = broadcast.ok && broadcast.hash === signedIntent.txHash;
      broadcastCode = broadcast.code;
      if (!accepted) {
        setBroadcastError(
          broadcast.code === 'NETWORK_ERROR'
            ? errorsCopy.broadcastNetworkBody
            : `Horizon error code: ${broadcast.code}. ${errorsCopy.broadcastFailedBody}`,
        );
      }
    } else {
      setBroadcastError(errorsCopy.horizonConfigBody);
    }

    const submitted = await markPaymentSubmitted(token, intent.id, {
      txHash: signedIntent.txHash,
      outcomeHint: accepted ? 'ACCEPTED' : 'ERROR',
      ...(accepted || broadcastCode === undefined ? {} : { errorCode: broadcastCode }),
    });
    if (version !== flowVersionRef.current) return;
    if (!submitted.ok) {
      if (isSessionFailure(submitted.status, submitted.code)) {
        handleSessionExpired();
        return;
      }
      setPhase('result');
      setSubmitError(errorsCopy.submitFailedBody);
      return;
    }
    setVerifyResult(submitted.data);
    setPollAttempts(0);
    setPhase('result');
    confirmBusyRef.current = false;
  };

  const handleCancel = async () => {
    if (prepared !== null) {
      await rejectPayment(accessToken as string, prepared.intent.id);
    }
    resetPayment();
  };

  const handleNewPayment = () => {
    resetPayment();
  };

  const resultStatus = verifyResult?.status ?? null;
  const resultIntent = verifyResult?.intent ?? prepared?.intent ?? null;
  const resultHash = verifyResult?.txHash ?? resultIntent?.txHash ?? null;
  const resultExplorer = verifyResult?.explorerUrl ?? resultIntent?.explorerUrl ?? null;
  const resultLedger = verifyResult?.ledger ?? resultIntent?.verifiedLedger ?? null;

  const isSuccess = resultStatus === 'SUCCESSFUL';
  const isFailed = resultStatus === 'FAILED' || resultStatus === 'EXPIRED';

  // Wallet not ready gate already handled above.

  if (phase === 'result' && resultIntent !== null) {
    return (
      <Card className="assistant-payment-result" aria-label={page.review.title}>
        <div className="assistant-payment-result__head">
          <Badge variant={isSuccess ? 'success' : isFailed ? 'danger' : 'warning'}>
            {isSuccess
              ? resultCopy.successTitle
              : isFailed
                ? resultCopy.failedTitle
                : resultCopy.pendingTitle}
          </Badge>
          <h3>
            {isSuccess
              ? resultCopy.successTitle
              : isFailed
                ? resultCopy.failedTitle
                : resultCopy.pendingTitle}
          </h3>
        </div>
        <dl className="send-details">
          <div className="send-details__row">
            <dt>{page.review.recipientLabel}</dt>
            <dd className="send-details__mono">{resultIntent.recipientAddress}</dd>
          </div>
          <div className="send-details__row">
            <dt>{page.review.amountLabel}</dt>
            <dd className="tabular">
              {resultIntent.amount} {resultIntent.assetCode}
            </dd>
          </div>
          {resultLedger !== null ? (
            <div className="send-details__row">
              <dt>{resultCopy.ledgerLabel}</dt>
              <dd className="tabular">{resultLedger}</dd>
            </div>
          ) : null}
        </dl>
        {resultHash ? (
          <div className="send-hash">
            <div className="send-hash__row">
              <span className="send-hash__label">{resultCopy.txHashLabel}</span>
              <CopyButton value={resultHash} label={resultCopy.copyHash} />
            </div>
            <code className="send-hash__value" aria-label={resultCopy.txHashLabel}>
              {resultHash}
            </code>
            {resultExplorer ? (
              <a
                className="send-hash__link"
                href={resultExplorer}
                target="_blank"
                rel="noopener noreferrer"
              >
                {resultCopy.explorerLink}
                <Icon name="external" size={16} />
              </a>
            ) : null}
          </div>
        ) : null}
        {broadcastError ? (
          <Alert variant="warning" title={errorsCopy.broadcastFailedTitle}>
            {broadcastError}
          </Alert>
        ) : null}
        {submitError ? (
          <Alert variant="danger" title={errorsCopy.submitFailedTitle}>
            {submitError}
          </Alert>
        ) : null}
        {resultStatus === 'PENDING_VERIFICATION' ||
        resultStatus === 'SUBMITTED' ||
        resultStatus === 'SIGNED' ? (
          <Button
            variant="secondary"
            isLoading={checkingVerification}
            onClick={() => void checkVerification()}
          >
            {resultCopy.checkAgain}
          </Button>
        ) : null}
        <div className="assistant-payment-result__actions">
          <Button variant="secondary" onClick={handleNewPayment}>
            {resultCopy.newPayment}
          </Button>
        </div>
      </Card>
    );
  }

  if (phase === 'submitting') {
    return (
      <Card className="assistant-payment-status">
        <span className="btn__spinner" aria-hidden="true" />
        <div>
          <h3>{resultCopy.submittingTitle}</h3>
          <p>{resultCopy.submittingBody}</p>
        </div>
      </Card>
    );
  }

  if (phase === 'preparing' || phase === 'signing') {
    return (
      <Card className="assistant-payment-status">
        <span className="btn__spinner" aria-hidden="true" />
        <div>
          <h3>{phase === 'preparing' ? page.form.reviewing : page.review.confirming}</h3>
          <p>{phase === 'signing' ? page.review.signingNote : ''}</p>
        </div>
      </Card>
    );
  }

  // review phase
  return (
    <Card className="assistant-payment-review" aria-label={page.review.title}>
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
      <div className="assistant-payment-review__head">
        <h3>{page.review.title}</h3>
        <Badge variant="info">{page.review.networkValue}</Badge>
      </div>
      <dl className="send-details">
        <div className="send-details__row">
          <dt>{page.review.recipientLabel}</dt>
          <dd className="send-details__mono">{recipient}</dd>
        </div>
        <div className="send-details__row">
          <dt>{page.review.assetLabel}</dt>
          <dd>
            {assetCode}
            {draft.assetIssuer ? (
              <span className="send-details__issuer"> · {draft.assetIssuer}</span>
            ) : null}
          </dd>
        </div>
        <div className="send-details__row">
          <dt>{page.review.amountLabel}</dt>
          <dd className="tabular">
            {amount} {assetCode}
          </dd>
        </div>
        <div className="send-details__row">
          <dt>{page.review.networkLabel}</dt>
          <dd>{page.review.networkValue}</dd>
        </div>
        {draft.memo ? (
          <div className="send-details__row">
            <dt>Memo</dt>
            <dd>{draft.memo}</dd>
          </div>
        ) : null}
      </dl>
      {draft.warnings.map((warning) => (
        <Alert key={warning.code} variant="warning" role="note">
          {warning.message}
        </Alert>
      ))}
      <p className="send-form__secure">
        <Icon name="lock" size={14} />
        {page.review.signingNote}
      </p>
      <div className="assistant-payment-review__actions">
        <Button variant="secondary" size="lg" onClick={() => void handleCancel()}>
          Cancel
        </Button>
        <Button
          size="lg"
          leftIcon={<Icon name="shield" size={18} />}
          onClick={() => void handleConfirm()}
        >
          {page.review.confirmButton}
        </Button>
      </div>
      <p className="assistant-payment-review__note">{en.pages.assistant.cards.reviewNote}</p>
    </Card>
  );
}
