import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  clearAiConversations,
  deleteAiConversation,
  getAiConversation,
  listAiConversations,
  sendAiMessage,
  AI_CONVERSATION_PAGE_SIZE,
  AI_MAX_MESSAGE_LENGTH,
  AI_MESSAGE_PAGE_SIZE,
} from '../lib/ai/api';
import type {
  AiConversationDetailResponse,
  AiConversationListResponse,
  AiConversationMetadata,
} from '../lib/ai/api';
import {
  buildEphemeralHistory,
  displayMessageFromLocal,
  displayMessageFromSaved,
  isSecretRefusal,
  isSessionFailure,
  prependOlderMessages,
} from '../lib/ai/assistant';
import type { AssistantDisplayMessage } from '../lib/ai/assistant';
import { getUserPreferences } from '../lib/preferences/api';
import type { UserPreferences } from '../lib/preferences/api';
import { describeWalletNetwork, formatFetchedAt } from '../lib/wallet/format';
import { useFocusTrap } from '../lib/focusTrap';
import { en } from '../locales/en';
import { useUiStore } from '../stores/uiStore';
import { useWalletStore } from '../stores/walletStore';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Icon,
  Modal,
  Skeleton,
} from '../components/ui';
import { WalletAuthPanel } from '../components/wallet/WalletAuthPanel';
import { AssistantConversationList } from '../components/assistant/AssistantConversationList';
import { AssistantMessageCard } from '../components/assistant/AssistantMessageCard';

const copy = en.pages.assistant;

type LoadStatus = 'idle' | 'loading' | 'success' | 'error';

interface SendErrorState {
  readonly title: string;
  readonly body: string;
  readonly uncertain: boolean;
}

function isSessionError(status: number, code: string): boolean {
  return isSessionFailure(status, code);
}

function preferenceErrorCopy(code: string): string {
  return code === 'NETWORK_ERROR' ? copy.errors.listNetwork : copy.preference.loadErrorBody;
}

function conversationListErrorCopy(code: string): string {
  if (code === 'NETWORK_ERROR') return copy.errors.listNetwork;
  if (code === 'DATABASE_UNAVAILABLE') return copy.errors.listUnavailable;
  if (code === 'INVALID_RESPONSE') return copy.errors.listInvalid;
  return copy.errors.listBody;
}

function conversationHistoryErrorCopy(code: string, status: number): string {
  if (status === 404 || code === 'NOT_FOUND') return copy.errors.historyNotFound;
  if (code === 'NETWORK_ERROR') return copy.errors.historyNetwork;
  if (code === 'DATABASE_UNAVAILABLE') return copy.errors.historyUnavailable;
  if (code === 'INVALID_RESPONSE') return copy.errors.historyInvalid;
  return copy.errors.historyBody;
}

function sendErrorCopy(
  code: string,
  status: number,
  message: string,
): { readonly body: string; readonly uncertain: boolean } {
  if (code === 'NETWORK_ERROR') {
    return { body: copy.errors.sendUncertain, uncertain: true };
  }
  if (code === 'AI_RATE_LIMITED') {
    const daily = message.toLowerCase().includes('daily');
    return {
      body: daily ? copy.errors.sendDailyLimit : copy.errors.sendRateLimit,
      uncertain: false,
    };
  }
  if (code === 'AI_UNAVAILABLE') return { body: copy.errors.sendUnavailable, uncertain: false };
  if (code === 'RATE_LIMIT_UNAVAILABLE') {
    return { body: copy.errors.sendLimitUnavailable, uncertain: false };
  }
  if (code === 'DATABASE_UNAVAILABLE') return { body: copy.errors.sendDatabase, uncertain: false };
  if (code === 'CONFLICT') return { body: copy.errors.sendConflict, uncertain: false };
  if (code === 'NOT_FOUND') return { body: copy.errors.sendNotFound, uncertain: false };
  if (code === 'VALIDATION_ERROR') return { body: copy.errors.sendValidation, uncertain: false };
  if (code === 'INVALID_RESPONSE') return { body: copy.errors.sendInvalid, uncertain: true };
  if (status >= 500) return { body: copy.errors.sendUncertain, uncertain: true };
  return { body: copy.errors.sendBody, uncertain: false };
}

function AssistantDrawer({
  children,
  onClose,
}: {
  readonly children: ReactNode;
  readonly onClose: () => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useFocusTrap(true, onClose, panelRef);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  return (
    <div
      className="assistant-drawer-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        ref={panelRef}
        className="assistant-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={copy.sidebar.label}
        tabIndex={-1}
      >
        <div className="assistant-drawer__head">
          <h2>{copy.sidebar.heading}</h2>
          <button
            ref={closeRef}
            type="button"
            className="btn btn--ghost btn--icon"
            aria-label={copy.sidebar.close}
            onClick={onClose}
          >
            <Icon name="close" size={20} />
          </button>
        </div>
        {children}
      </aside>
    </div>
  );
}

export function AssistantPage() {
  const walletStatus = useWalletStore((state) => state.status);
  const walletNetwork = useWalletStore((state) => state.walletNetwork);
  const authStatus = useWalletStore((state) => state.authStatus);
  const accessToken = useWalletStore((state) => state.accessToken);
  const sessionExpiresAt = useWalletStore((state) => state.sessionExpiresAt);
  const checkWallet = useWalletStore((state) => state.checkWallet);
  const connectWallet = useWalletStore((state) => state.connectWallet);
  const expireSession = useWalletStore((state) => state.expireSession);

  const [preferences, setPreferences] = useState<UserPreferences | null>(null);
  const [prefStatus, setPrefStatus] = useState<LoadStatus>('idle');
  const [prefError, setPrefError] = useState('');

  const [conversations, setConversations] = useState<AiConversationListResponse | null>(null);
  const [listStatus, setListStatus] = useState<LoadStatus>('idle');
  const [listError, setListError] = useState('');
  const [loadingMoreConversations, setLoadingMoreConversations] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AssistantDisplayMessage[]>([]);
  const [messagesStatus, setMessagesStatus] = useState<LoadStatus>('idle');
  const [messagesError, setMessagesError] = useState('');
  const [oldestPage, setOldestPage] = useState(1);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState('');

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [composerError, setComposerError] = useState('');
  const [sendError, setSendError] = useState<SendErrorState | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<AiConversationMetadata | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const prefRequestRef = useRef(0);
  const listRequestRef = useRef(0);
  const conversationVersionRef = useRef(0);
  const sendRequestRef = useRef(0);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const composerId = useId();
  const composerHintId = useId();
  const composerCounterId = useId();
  const composerErrorId = useId();

  const resetDataState = useCallback(() => {
    prefRequestRef.current += 1;
    listRequestRef.current += 1;
    conversationVersionRef.current += 1;
    sendRequestRef.current += 1;
    setPreferences(null);
    setPrefStatus('idle');
    setPrefError('');
    setConversations(null);
    setListStatus('idle');
    setListError('');
    setLoadingMoreConversations(false);
    setSelectedId(null);
    setMessages([]);
    setMessagesStatus('idle');
    setMessagesError('');
    setOldestPage(1);
    setLoadingOlder(false);
    setOlderError('');
    setInput('');
    setSending(false);
    setComposerError('');
    setSendError(null);
    setDeleteTarget(null);
    setClearOpen(false);
    setDeleteBusy(false);
    setDeleteError(null);
    setDrawerOpen(false);
  }, []);

  const handleSessionExpired = useCallback(() => {
    resetDataState();
    expireSession();
    useUiStore.getState().addToast(copy.errors.sessionExpired, {
      variant: 'warning',
      key: `assistant-session-expired:${Date.now()}`,
    });
  }, [expireSession, resetDataState]);

  useEffect(() => {
    if (walletStatus === 'idle') void checkWallet();
  }, [walletStatus, checkWallet]);

  useEffect(() => {
    if (authStatus !== 'authenticated' || sessionExpiresAt === null) return;
    const expiresAt = Date.parse(sessionExpiresAt);
    if (Number.isNaN(expiresAt)) return;
    const remaining = expiresAt - Date.now();
    const delay = remaining <= 0 ? 0 : remaining;
    const timer = window.setTimeout(() => handleSessionExpired(), delay);
    return () => window.clearTimeout(timer);
  }, [authStatus, sessionExpiresAt, handleSessionExpired]);

  useEffect(() => {
    if (walletStatus === 'connected' && authStatus === 'authenticated') return;
    const timer = window.setTimeout(() => resetDataState(), 0);
    return () => window.clearTimeout(timer);
  }, [walletStatus, authStatus, resetDataState]);

  const loadPreferences = useCallback(async () => {
    if (accessToken === null) return;
    const requestId = ++prefRequestRef.current;
    setPrefStatus('loading');
    setPrefError('');
    const result = await getUserPreferences(accessToken);
    if (requestId !== prefRequestRef.current) return;
    if (result.ok) {
      setPreferences(result.data);
      setPrefStatus('success');
      if (!result.data.saveConversations) {
        listRequestRef.current += 1;
        conversationVersionRef.current += 1;
        sendRequestRef.current += 1;
        setConversations(null);
        setListStatus('idle');
        setListError('');
        setLoadingMoreConversations(false);
        setSelectedId(null);
        setMessages([]);
        setMessagesStatus('idle');
        setMessagesError('');
        setOldestPage(1);
        setLoadingOlder(false);
        setOlderError('');
        setSending(false);
        setDeleteTarget(null);
        setClearOpen(false);
      }
      return;
    }
    if (isSessionError(result.status, result.code)) {
      handleSessionExpired();
      return;
    }
    setPrefStatus('error');
    setPrefError(preferenceErrorCopy(result.code));
  }, [accessToken, handleSessionExpired]);

  useEffect(() => {
    if (walletStatus !== 'connected' || authStatus !== 'authenticated' || accessToken === null) {
      return;
    }
    if (prefStatus !== 'idle') return;
    const timer = window.setTimeout(() => void loadPreferences(), 0);
    return () => window.clearTimeout(timer);
  }, [walletStatus, authStatus, accessToken, prefStatus, loadPreferences]);

  const loadConversations = useCallback(
    async (page: number, append: boolean) => {
      if (accessToken === null) return;
      const requestId = ++listRequestRef.current;
      if (append) {
        setLoadingMoreConversations(true);
      } else {
        setListStatus('loading');
      }
      setListError('');
      const result = await listAiConversations(accessToken, {
        page,
        limit: AI_CONVERSATION_PAGE_SIZE,
      });
      if (requestId !== listRequestRef.current) return;
      setLoadingMoreConversations(false);
      if (result.ok) {
        if (append) {
          setConversations((current) => {
            if (current === null) return result.data;
            const existingIds = new Set(current.items.map((item) => item.id));
            return {
              ...result.data,
              items: [
                ...current.items,
                ...result.data.items.filter((item) => !existingIds.has(item.id)),
              ],
            };
          });
        } else {
          setConversations(result.data);
        }
        setListStatus('success');
        return;
      }
      if (isSessionError(result.status, result.code)) {
        handleSessionExpired();
        return;
      }
      setListError(conversationListErrorCopy(result.code));
      setListStatus('error');
    },
    [accessToken, handleSessionExpired],
  );

  const savingEnabled =
    prefStatus === 'success' && preferences !== null && preferences.saveConversations;

  useEffect(() => {
    if (
      walletStatus !== 'connected' ||
      authStatus !== 'authenticated' ||
      accessToken === null ||
      prefStatus !== 'success' ||
      preferences === null ||
      !preferences.saveConversations
    ) {
      return;
    }
    if (listStatus !== 'idle') return;
    const timer = window.setTimeout(() => void loadConversations(1, false), 0);
    return () => window.clearTimeout(timer);
  }, [
    walletStatus,
    authStatus,
    accessToken,
    prefStatus,
    preferences,
    listStatus,
    loadConversations,
  ]);

  const loadConversationDetail = useCallback(
    async (conversationId: string, version: number) => {
      if (accessToken === null) return;
      setMessagesStatus('loading');
      setMessagesError('');
      const first = await getAiConversation(accessToken, conversationId, {
        page: 1,
        limit: AI_MESSAGE_PAGE_SIZE,
      });
      if (version !== conversationVersionRef.current) return;
      if (!first.ok) {
        if (isSessionError(first.status, first.code)) {
          handleSessionExpired();
          return;
        }
        setMessagesError(conversationHistoryErrorCopy(first.code, first.status));
        setMessagesStatus('error');
        return;
      }

      let detail: AiConversationDetailResponse = first.data;
      if (first.data.totalPages > 1) {
        const latest = await getAiConversation(accessToken, conversationId, {
          page: first.data.totalPages,
          limit: AI_MESSAGE_PAGE_SIZE,
        });
        if (version !== conversationVersionRef.current) return;
        if (!latest.ok) {
          if (isSessionError(latest.status, latest.code)) {
            handleSessionExpired();
            return;
          }
          setMessagesError(conversationHistoryErrorCopy(latest.code, latest.status));
          setMessagesStatus('error');
          return;
        }
        detail = latest.data;
      }

      setMessages(detail.messages.map(displayMessageFromSaved));
      setOldestPage(detail.page);
      setMessagesStatus('success');
    },
    [accessToken, handleSessionExpired],
  );

  const handleSelectConversation = (conversation: AiConversationMetadata) => {
    conversationVersionRef.current += 1;
    sendRequestRef.current += 1;
    setSending(false);
    setSelectedId(conversation.id);
    setMessages([]);
    setMessagesStatus('loading');
    setMessagesError('');
    setOldestPage(1);
    setLoadingOlder(false);
    setOlderError('');
    setInput('');
    setComposerError('');
    setSendError(null);
    setDrawerOpen(false);
    void loadConversationDetail(conversation.id, conversationVersionRef.current);
  };

  const handleNewChat = () => {
    conversationVersionRef.current += 1;
    sendRequestRef.current += 1;
    setSending(false);
    setSelectedId(null);
    setMessages([]);
    setMessagesStatus('idle');
    setMessagesError('');
    setOldestPage(1);
    setLoadingOlder(false);
    setOlderError('');
    setInput('');
    setComposerError('');
    setSendError(null);
    setDrawerOpen(false);
    window.setTimeout(() => composerRef.current?.focus(), 0);
  };

  const handleRetryHistory = () => {
    if (selectedId === null) return;
    conversationVersionRef.current += 1;
    setMessages([]);
    setMessagesStatus('loading');
    setMessagesError('');
    setOlderError('');
    setOldestPage(1);
    void loadConversationDetail(selectedId, conversationVersionRef.current);
  };

  const handleLoadOlder = async () => {
    if (accessToken === null || selectedId === null || loadingOlder || oldestPage <= 1) return;
    const version = conversationVersionRef.current;
    const targetPage = oldestPage - 1;
    setLoadingOlder(true);
    setOlderError('');
    const result = await getAiConversation(accessToken, selectedId, {
      page: targetPage,
      limit: AI_MESSAGE_PAGE_SIZE,
    });
    if (version !== conversationVersionRef.current) return;
    setLoadingOlder(false);
    if (!result.ok) {
      if (isSessionError(result.status, result.code)) {
        handleSessionExpired();
        return;
      }
      setOlderError(conversationHistoryErrorCopy(result.code, result.status));
      return;
    }
    setMessages((current) =>
      prependOlderMessages(current, result.data.messages.map(displayMessageFromSaved)),
    );
    setOldestPage(result.data.page);
  };

  const handleSuggestion = (suggestion: string) => {
    setInput(suggestion);
    setComposerError('');
    window.setTimeout(() => composerRef.current?.focus(), 0);
  };

  const handleSend = async () => {
    if (accessToken === null || preferences === null || prefStatus !== 'success' || sending) {
      return;
    }
    if (input.trim().length === 0 || input.length > AI_MAX_MESSAGE_LENGTH) {
      setComposerError(copy.composer.invalid);
      return;
    }

    const message = input;
    const saving = preferences.saveConversations;
    const ephemeralHistory = saving ? undefined : buildEphemeralHistory(messages);
    const conversationId = saving && selectedId !== null ? selectedId : undefined;
    const sendId = ++sendRequestRef.current;
    const version = conversationVersionRef.current;
    const localCreatedAt = new Date().toISOString();
    const localUserKey = `local-user-${sendId}-${Date.now()}`;

    setComposerError('');
    setSendError(null);
    setSending(true);

    const result = await sendAiMessage(accessToken, {
      message,
      ...(conversationId !== undefined ? { conversationId } : {}),
      ...(ephemeralHistory !== undefined ? { ephemeralHistory } : {}),
    });

    if (sendId !== sendRequestRef.current) return;
    setSending(false);
    if (version !== conversationVersionRef.current) return;

    if (!result.ok) {
      if (isSessionError(result.status, result.code)) {
        handleSessionExpired();
        return;
      }
      const mapped = sendErrorCopy(result.code, result.status, result.message);
      setSendError({
        title: copy.errors.sendTitle,
        body: mapped.body,
        uncertain: mapped.uncertain,
      });
      if (result.code === 'CONFLICT') void loadPreferences();
      return;
    }

    const data = result.data;
    const secret = isSecretRefusal(data.result);
    if (saving && !secret && data.conversationId === null) {
      setSendError({
        title: copy.errors.sendTitle,
        body: copy.errors.sendInvalid,
        uncertain: true,
      });
      return;
    }

    const assistantKey = data.message.id ?? `local-assistant-${sendId}-${Date.now()}`;
    const localUser = displayMessageFromLocal(
      localUserKey,
      'USER',
      message,
      null,
      localCreatedAt,
      secret,
    );
    const localAssistant = displayMessageFromLocal(
      assistantKey,
      'ASSISTANT',
      data.message.content,
      data.result,
      data.message.createdAt,
      secret,
    );

    if (saving && !secret) {
      const nextConversationId = data.conversationId as string;
      if (selectedId === null) {
        conversationVersionRef.current += 1;
        setSelectedId(nextConversationId);
        setMessages([localUser, localAssistant]);
        setOldestPage(1);
      } else {
        setMessages((current) => [...current, localUser, localAssistant]);
      }
      setMessagesStatus('success');
      setMessagesError('');
      setInput('');
      setComposerError('');
      void loadConversations(1, false);
      return;
    }

    setMessages((current) => [...current, localUser, localAssistant]);
    setMessagesStatus('success');
    setMessagesError('');
    setInput('');
    setComposerError('');
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void handleSend();
  };

  const handleComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!sending) void handleSend();
  };

  const openDeleteDialog = (conversation: AiConversationMetadata) => {
    setDeleteError(null);
    setDeleteTarget(conversation);
    setDrawerOpen(false);
  };

  const openClearDialog = () => {
    setDeleteError(null);
    setClearOpen(true);
    setDrawerOpen(false);
  };

  const handleConfirmDelete = async () => {
    if (accessToken === null || deleteTarget === null || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    const target = deleteTarget;
    const result = await deleteAiConversation(accessToken, target.id);
    setDeleteBusy(false);
    if (!result.ok) {
      if (isSessionError(result.status, result.code)) {
        handleSessionExpired();
        return;
      }
      setDeleteError(copy.errors.deleteFailed);
      return;
    }
    setDeleteTarget(null);
    if (selectedId === target.id) {
      conversationVersionRef.current += 1;
      sendRequestRef.current += 1;
      setSending(false);
      setSelectedId(null);
      setMessages([]);
      setMessagesStatus('idle');
      setMessagesError('');
      setOldestPage(1);
      setLoadingOlder(false);
      setOlderError('');
      setInput('');
      setComposerError('');
      setSendError(null);
    }
    setConversations((current) =>
      current === null
        ? current
        : {
            ...current,
            items: current.items.filter((item) => item.id !== target.id),
            total: Math.max(0, current.total - 1),
          },
    );
    useUiStore.getState().addToast(copy.toasts.deleted, {
      variant: 'success',
      key: `assistant-deleted:${Date.now()}`,
    });
    void loadConversations(1, false);
  };

  const handleConfirmClear = async () => {
    if (accessToken === null || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    const result = await clearAiConversations(accessToken);
    setDeleteBusy(false);
    if (!result.ok) {
      if (isSessionError(result.status, result.code)) {
        handleSessionExpired();
        return;
      }
      setDeleteError(copy.errors.clearFailed);
      return;
    }
    setClearOpen(false);
    conversationVersionRef.current += 1;
    sendRequestRef.current += 1;
    setSending(false);
    setSelectedId(null);
    setMessages([]);
    setMessagesStatus('idle');
    setMessagesError('');
    setOldestPage(1);
    setLoadingOlder(false);
    setOlderError('');
    setInput('');
    setComposerError('');
    setSendError(null);
    setListError('');
    setLoadingMoreConversations(false);
    setConversations((current) => ({
      items: [],
      total: 0,
      page: 1,
      limit: current?.limit ?? AI_CONVERSATION_PAGE_SIZE,
      totalPages: 1,
      hasMore: false,
    }));
    setListStatus('success');
    useUiStore.getState().addToast(copy.toasts.cleared, {
      variant: 'success',
      key: `assistant-cleared:${Date.now()}`,
    });
  };

  const selectedConversation = useMemo(
    () => conversations?.items.find((item) => item.id === selectedId) ?? null,
    [conversations, selectedId],
  );

  const isAuthenticatedView =
    walletStatus === 'connected' && authStatus === 'authenticated' && accessToken !== null;
  const networkName = describeWalletNetwork(walletNetwork);
  const wrongNetworkMessage = copy.gate.wrongNetworkBody.replace('{network}', networkName);

  const renderWalletGate = (): ReactNode => {
    if (walletStatus === 'idle' || walletStatus === 'checking' || walletStatus === 'connecting') {
      return (
        <Card className="assistant-state-card">
          <div className="assistant-loading" role="status" aria-live="polite">
            <span className="btn__spinner" aria-hidden="true" />
            <div>
              <h2>
                {walletStatus === 'connecting'
                  ? copy.gate.connectingTitle
                  : copy.gate.checkingTitle}
              </h2>
              <p>
                {walletStatus === 'connecting' ? copy.gate.connectingBody : copy.gate.checkingBody}
              </p>
            </div>
          </div>
        </Card>
      );
    }
    if (walletStatus === 'connected' && authStatus === 'authenticated') return null;
    if (
      walletStatus === 'connected' &&
      (authStatus === 'idle' || authStatus === 'restoring' || authStatus === 'authenticating')
    ) {
      return (
        <Card className="assistant-state-card">
          <div className="assistant-loading" role="status" aria-live="polite">
            <span className="btn__spinner" aria-hidden="true" />
            <div>
              <h2>{copy.gate.checkingTitle}</h2>
              <p>{copy.gate.checkingBody}</p>
            </div>
          </div>
        </Card>
      );
    }
    if (walletStatus === 'connected') {
      return (
        <Card className="assistant-state-card">
          <div className="assistant-state-card__head">
            <span className="assistant-state-card__icon" aria-hidden="true">
              <Icon name="shield" size={24} />
            </span>
            <div>
              <h2>{copy.gate.signInTitle}</h2>
              <p>{copy.gate.signInBody}</p>
            </div>
          </div>
          <WalletAuthPanel showAuth showSessionNotice />
          <Link to="/wallet" className="btn btn--secondary btn--md">
            {copy.gate.openWallet}
          </Link>
        </Card>
      );
    }
    if (walletStatus === 'wrong_network') {
      return (
        <Card className="assistant-state-card">
          <Alert variant="danger" title={copy.gate.wrongNetworkTitle} role="alert">
            {wrongNetworkMessage}
          </Alert>
          <Button variant="secondary" onClick={() => void checkWallet()}>
            {copy.gate.checkNetwork}
          </Button>
        </Card>
      );
    }
    if (walletStatus === 'disconnected') {
      return (
        <Card className="assistant-state-card assistant-state-card--connect">
          <span className="assistant-state-card__icon" aria-hidden="true">
            <Icon name="wallet" size={26} />
          </span>
          <h2>{copy.gate.connectTitle}</h2>
          <p>{copy.gate.connectBody}</p>
          <Button
            size="lg"
            leftIcon={<Icon name="wallet" size={18} />}
            onClick={() => void connectWallet()}
          >
            {copy.gate.connectButton}
          </Button>
        </Card>
      );
    }
    if (walletStatus === 'unavailable') {
      return (
        <Card className="assistant-state-card">
          <Alert
            variant="warning"
            title={copy.gate.unavailableTitle}
            action={
              <Button variant="secondary" size="sm" onClick={() => void checkWallet()}>
                {copy.gate.checkAgain}
              </Button>
            }
          >
            {copy.gate.unavailableBody}
          </Alert>
        </Card>
      );
    }
    if (walletStatus === 'rejected') {
      return (
        <Card className="assistant-state-card">
          <Alert
            variant="warning"
            title={copy.gate.rejectedTitle}
            action={
              <Button variant="secondary" size="sm" onClick={() => void connectWallet()}>
                {copy.gate.tryAgain}
              </Button>
            }
          >
            {copy.gate.rejectedBody}
          </Alert>
        </Card>
      );
    }
    if (walletStatus === 'config_error') {
      return (
        <Card className="assistant-state-card">
          <Alert variant="danger" title={copy.gate.configTitle}>
            {copy.gate.configBody}
          </Alert>
        </Card>
      );
    }
    return (
      <Card className="assistant-state-card">
        <Alert
          variant="danger"
          title={copy.gate.errorTitle}
          action={
            <Button variant="secondary" size="sm" onClick={() => void checkWallet()}>
              {copy.gate.checkAgain}
            </Button>
          }
        >
          {copy.gate.errorBody}
        </Alert>
      </Card>
    );
  };

  const renderPreferenceState = (): ReactNode => {
    if (prefStatus === 'loading' || prefStatus === 'idle') {
      return (
        <Card className="assistant-state-card">
          <div className="assistant-loading" role="status" aria-live="polite">
            <span className="btn__spinner" aria-hidden="true" />
            <div>
              <h2>{copy.preference.loading}</h2>
              <p>{copy.gate.checkingBody}</p>
            </div>
          </div>
        </Card>
      );
    }
    if (prefStatus === 'error') {
      return (
        <Card className="assistant-state-card">
          <ErrorState
            title={copy.preference.loadErrorTitle}
            message={prefError || copy.preference.loadErrorBody}
            onRetry={() => void loadPreferences()}
            retryLabel={copy.preference.retry}
          />
        </Card>
      );
    }
    return null;
  };

  const conversationList = (
    <AssistantConversationList
      conversations={conversations?.items ?? []}
      listStatus={listStatus}
      listError={listError}
      hasMore={conversations?.hasMore ?? false}
      loadingMore={loadingMoreConversations}
      selectedId={selectedId}
      savingEnabled={savingEnabled}
      busy={sending || deleteBusy}
      onSelect={handleSelectConversation}
      onNew={handleNewChat}
      onDelete={openDeleteDialog}
      onClear={openClearDialog}
      onLoadMore={() => void loadConversations((conversations?.page ?? 1) + 1, true)}
      onRetry={() => void loadConversations(1, false)}
    />
  );

  const renderThread = (): ReactNode => {
    if (messagesStatus === 'loading') {
      return (
        <div className="assistant-thread__loading" role="status" aria-live="polite">
          <Skeleton variant="card" />
          <Skeleton variant="card" />
          <span className="sr-only">{copy.thread.loadingHistory}</span>
        </div>
      );
    }

    if (messagesStatus === 'error') {
      return (
        <div className="assistant-thread__error">
          <ErrorState
            title={copy.thread.historyErrorTitle}
            message={messagesError || copy.thread.historyErrorBody}
            onRetry={handleRetryHistory}
            retryLabel={copy.errors.retry}
          />
        </div>
      );
    }

    const hasMessages = messages.length > 0;
    return (
      <div className="assistant-thread__scroll" tabIndex={0}>
        {hasMessages && oldestPage > 1 ? (
          <div className="assistant-thread__earlier">
            <Button
              variant="secondary"
              size="sm"
              isLoading={loadingOlder}
              disabled={loadingOlder || sending}
              onClick={() => void handleLoadOlder()}
            >
              {loadingOlder ? copy.thread.loadingEarlier : copy.thread.loadEarlier}
            </Button>
          </div>
        ) : null}

        {olderError !== '' ? (
          <Alert
            variant="warning"
            title={copy.thread.olderError}
            action={
              <Button
                variant="secondary"
                size="sm"
                disabled={loadingOlder || sending}
                onClick={() => void handleLoadOlder()}
              >
                {copy.errors.retry}
              </Button>
            }
          >
            {olderError}
          </Alert>
        ) : null}

        {!hasMessages && !sending ? (
          <div className="assistant-empty">
            <EmptyState
              icon="sparkles"
              title={copy.thread.emptyTitle}
              description={copy.thread.emptyBody}
            />
            <div className="assistant-suggestions" aria-label={copy.thread.suggestionsLabel}>
              <p className="assistant-suggestions__label">{copy.thread.suggestionsLabel}</p>
              <div className="assistant-suggestions__list">
                {copy.thread.suggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    className="assistant-suggestion"
                    disabled={sending}
                    onClick={() => handleSuggestion(suggestion)}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        {hasMessages ? (
          <ol className="assistant-messages" aria-label={copy.thread.label}>
            {messages.map((message) => (
              <li key={message.key}>
                <AssistantMessageCard message={message} />
              </li>
            ))}
          </ol>
        ) : null}

        {sending ? (
          <div className="assistant-typing" role="status" aria-live="polite">
            <span className="btn__spinner" aria-hidden="true" />
            <span>{copy.thread.thinking}</span>
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="page-shell assistant-page">
      <header className="page-header assistant-header">
        <div>
          <h1>{copy.title}</h1>
          <p className="page-header__description">{copy.description}</p>
        </div>
        <div className="assistant-header__badges" role="group" aria-label={copy.title}>
          <Badge variant="info" className="assistant-network-badge">
            <Icon name="globe" size={14} />
            {copy.testnet}
          </Badge>
        </div>
      </header>

      {renderWalletGate()}

      {isAuthenticatedView ? (
        <>
          {prefStatus !== 'success' ? renderPreferenceState() : null}
          {prefStatus === 'success' && preferences !== null ? (
            <div
              className={`assistant-workspace${sidebarCollapsed ? ' assistant-workspace--collapsed' : ''}`}
            >
              {sidebarCollapsed ? null : (
                <aside
                  className="assistant-sidebar"
                  id="assistant-conversations"
                  aria-label={copy.sidebar.label}
                >
                  <div className="assistant-sidebar__head">
                    <h2>{copy.sidebar.heading}</h2>
                  </div>
                  {conversationList}
                </aside>
              )}

              <section className="assistant-chat" aria-label={copy.thread.label}>
                <div className="assistant-chat__bar">
                  <div className="assistant-chat__identity">
                    <Button
                      variant="secondary"
                      size="sm"
                      className="assistant-mobile-toggle"
                      leftIcon={<Icon name="list" size={16} />}
                      onClick={() => setDrawerOpen(true)}
                    >
                      {copy.sidebar.open}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="assistant-desktop-toggle btn--icon"
                      aria-label={sidebarCollapsed ? copy.sidebar.show : copy.sidebar.hide}
                      aria-expanded={!sidebarCollapsed}
                      aria-controls={sidebarCollapsed ? undefined : 'assistant-conversations'}
                      onClick={() => setSidebarCollapsed((current) => !current)}
                    >
                      <Icon name="list" size={16} />
                    </Button>
                    <div>
                      <h2 className="assistant-chat__title">
                        {selectedConversation?.title ?? copy.thread.newChat}
                      </h2>
                      {selectedConversation !== null ? (
                        <p className="assistant-chat__meta">
                          {formatFetchedAt(selectedConversation.updatedAt)}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  {savingEnabled ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={sending || deleteBusy}
                      onClick={handleNewChat}
                    >
                      {copy.thread.newChat}
                    </Button>
                  ) : null}
                </div>

                {!savingEnabled ? (
                  <Alert variant="info" role="status" className="assistant-saving-banner">
                    {copy.savingOff}
                  </Alert>
                ) : null}

                {renderThread()}

                {sendError !== null ? (
                  <Alert
                    variant={sendError.uncertain ? 'warning' : 'danger'}
                    title={sendError.title}
                    className="assistant-send-error"
                    action={
                      <Button variant="ghost" size="sm" onClick={() => setSendError(null)}>
                        {copy.composer.dismiss}
                      </Button>
                    }
                  >
                    <p>{sendError.body}</p>
                  </Alert>
                ) : null}

                <form className="assistant-composer" onSubmit={handleSubmit}>
                  <label className="assistant-composer__label" htmlFor={composerId}>
                    {copy.composer.label}
                  </label>
                  <textarea
                    ref={composerRef}
                    id={composerId}
                    className="assistant-composer__input"
                    rows={2}
                    value={input}
                    maxLength={AI_MAX_MESSAGE_LENGTH}
                    placeholder={copy.composer.placeholder}
                    disabled={sending}
                    aria-invalid={composerError !== '' ? true : undefined}
                    aria-describedby={[
                      composerHintId,
                      composerError !== '' ? composerErrorId : undefined,
                      composerCounterId,
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onChange={(event) => {
                      setInput(event.target.value);
                      if (composerError !== '') setComposerError('');
                    }}
                    onKeyDown={handleComposerKeyDown}
                  />
                  <div className="assistant-composer__meta">
                    <p className="assistant-composer__hint" id={composerHintId}>
                      {copy.composer.hint}
                    </p>
                    <span className="assistant-composer__counter tabular" id={composerCounterId}>
                      {copy.composer.counter.replace('{count}', String(input.length))}
                    </span>
                  </div>
                  {composerError !== '' ? (
                    <p className="assistant-composer__error" id={composerErrorId} role="alert">
                      {composerError}
                    </p>
                  ) : null}
                  <div className="assistant-composer__actions">
                    <Button
                      type="submit"
                      size="md"
                      isLoading={sending}
                      disabled={sending || input.trim().length === 0}
                      leftIcon={<Icon name="send" size={16} />}
                    >
                      {sending ? copy.composer.sending : copy.composer.send}
                    </Button>
                  </div>
                </form>
              </section>

              {drawerOpen ? (
                <AssistantDrawer onClose={() => setDrawerOpen(false)}>
                  {conversationList}
                </AssistantDrawer>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}

      <Modal
        open={deleteTarget !== null}
        onClose={() => {
          if (!deleteBusy) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        title={copy.deleteConfirm.title}
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              disabled={deleteBusy}
              onClick={() => {
                setDeleteTarget(null);
                setDeleteError(null);
              }}
            >
              {copy.deleteConfirm.cancel}
            </Button>
            <Button
              variant="danger"
              isLoading={deleteBusy}
              onClick={() => void handleConfirmDelete()}
            >
              {deleteBusy ? copy.deleteConfirm.deleting : copy.deleteConfirm.confirm}
            </Button>
          </>
        }
      >
        {deleteError !== null ? (
          <Alert variant="danger" className="assistant-confirm__error">
            {deleteError}
          </Alert>
        ) : null}
        <p className="assistant-confirm__body">{copy.deleteConfirm.body}</p>
      </Modal>

      <Modal
        open={clearOpen}
        onClose={() => {
          if (!deleteBusy) {
            setClearOpen(false);
            setDeleteError(null);
          }
        }}
        title={copy.clearConfirm.title}
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              disabled={deleteBusy}
              onClick={() => {
                setClearOpen(false);
                setDeleteError(null);
              }}
            >
              {copy.clearConfirm.cancel}
            </Button>
            <Button
              variant="danger"
              isLoading={deleteBusy}
              onClick={() => void handleConfirmClear()}
            >
              {deleteBusy ? copy.clearConfirm.clearing : copy.clearConfirm.confirm}
            </Button>
          </>
        }
      >
        {deleteError !== null ? (
          <Alert variant="danger" className="assistant-confirm__error">
            {deleteError}
          </Alert>
        ) : null}
        <p className="assistant-confirm__body">{copy.clearConfirm.body}</p>
      </Modal>
    </div>
  );
}
