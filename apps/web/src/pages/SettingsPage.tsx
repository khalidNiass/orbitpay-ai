import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Button, Card, Icon, SegmentedControl, Select } from '../components/ui';
import { en } from '../locales/en';
import { getUserPreferences, updateUserPreferences } from '../lib/preferences/api';
import type { UserPreferences } from '../lib/preferences/api';
import { useThemeStore } from '../stores/themeStore';
import type { ThemePreference } from '../stores/themeStore';
import { useUiStore } from '../stores/uiStore';
import { useWalletStore } from '../stores/walletStore';

const themeOptions = [
  { value: 'light', label: en.common.themeLight },
  { value: 'dark', label: en.common.themeDark },
  { value: 'system', label: en.common.themeSystem },
];

type PreferenceLoadStatus = 'idle' | 'loading' | 'success' | 'error';

function isSessionFailure(status: number, code: string): boolean {
  return (
    status === 401 ||
    code === 'UNAUTHENTICATED' ||
    code === 'SESSION_REVOKED' ||
    code === 'INVALID_TOKEN'
  );
}

export function SettingsPage() {
  const page = en.pages.settings;
  const preference = useThemeStore((state) => state.preference);
  const setTheme = useThemeStore((state) => state.setTheme);

  const walletStatus = useWalletStore((state) => state.status);
  const authStatus = useWalletStore((state) => state.authStatus);
  const accessToken = useWalletStore((state) => state.accessToken);
  const sessionExpiresAt = useWalletStore((state) => state.sessionExpiresAt);
  const checkWallet = useWalletStore((state) => state.checkWallet);
  const expireSession = useWalletStore((state) => state.expireSession);

  const [preferences, setPreferences] = useState<UserPreferences | null>(null);
  const [loadStatus, setLoadStatus] = useState<PreferenceLoadStatus>('idle');
  const [loadError, setLoadError] = useState('');
  const [updating, setUpdating] = useState(false);
  const [updateError, setUpdateError] = useState('');

  const requestRef = useRef(0);

  const languageOptions = page.languageOptions.map((option) => ({
    value: option.value,
    label: option.available ? option.label : `${option.label} (${en.common.comingLater})`,
    disabled: !option.available,
  }));

  const canLoad =
    walletStatus === 'connected' && authStatus === 'authenticated' && accessToken !== null;

  useEffect(() => {
    if (walletStatus === 'idle') void checkWallet();
  }, [walletStatus, checkWallet]);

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

  const loadPreferences = useCallback(async () => {
    if (accessToken === null) return;
    const requestId = ++requestRef.current;
    setLoadStatus('loading');
    setLoadError('');
    const result = await getUserPreferences(accessToken);
    if (requestId !== requestRef.current) return;
    if (result.ok) {
      setPreferences(result.data);
      setLoadStatus('success');
      return;
    }
    if (isSessionFailure(result.status, result.code)) {
      expireSession();
      setPreferences(null);
      setLoadStatus('idle');
      useUiStore.getState().addToast(page.sessionExpired, {
        variant: 'warning',
        key: `settings-session-expired:${Date.now()}`,
      });
      return;
    }
    setLoadError(page.saveConversationsLoadError);
    setLoadStatus('error');
  }, [accessToken, expireSession, page.saveConversationsLoadError, page.sessionExpired]);

  useEffect(() => {
    if (!canLoad) {
      requestRef.current += 1;
      const timer = window.setTimeout(() => {
        setPreferences(null);
        setLoadStatus('idle');
        setLoadError('');
        setUpdating(false);
        setUpdateError('');
      }, 0);
      return () => window.clearTimeout(timer);
    }
    if (loadStatus !== 'idle') return;
    const timer = window.setTimeout(() => void loadPreferences(), 0);
    return () => window.clearTimeout(timer);
  }, [canLoad, loadStatus, loadPreferences]);

  const handleToggleSaveConversations = async () => {
    if (accessToken === null || preferences === null || updating) return;
    const nextValue = !preferences.saveConversations;
    setUpdating(true);
    setUpdateError('');
    const result = await updateUserPreferences(accessToken, { saveConversations: nextValue });
    setUpdating(false);
    if (result.ok) {
      setPreferences(result.data);
      useUiStore
        .getState()
        .addToast(
          result.data.saveConversations
            ? page.saveConversationsUpdatedOn
            : page.saveConversationsUpdatedOff,
          {
            variant: 'success',
            key: `settings-save-conversations:${Date.now()}`,
          },
        );
      return;
    }
    if (isSessionFailure(result.status, result.code)) {
      setPreferences(null);
      setLoadStatus('idle');
      expireSession();
      useUiStore.getState().addToast(page.sessionExpired, {
        variant: 'warning',
        key: `settings-session-expired:${Date.now()}`,
      });
      return;
    }
    setUpdateError(page.saveConversationsUpdateError);
  };

  const renderConversationSettings = () => {
    if (!canLoad) {
      const checking =
        walletStatus === 'idle' ||
        walletStatus === 'checking' ||
        walletStatus === 'connecting' ||
        authStatus === 'idle' ||
        authStatus === 'restoring' ||
        authStatus === 'authenticating';
      if (checking) {
        return (
          <p className="settings-note" role="status" aria-live="polite">
            {page.saveConversationsLoading}
          </p>
        );
      }
      return (
        <div className="settings-connect">
          <div>
            <h3>{page.saveConversationsSignInTitle}</h3>
            <p className="settings-note">{page.saveConversationsSignInBody}</p>
          </div>
          <Link to="/wallet" className="btn btn--secondary btn--md">
            {en.pages.assistant.gate.openWallet}
          </Link>
        </div>
      );
    }

    if (loadStatus === 'loading' || loadStatus === 'idle') {
      return (
        <p className="settings-note settings-inline-status" role="status" aria-live="polite">
          <span className="btn__spinner" aria-hidden="true" />
          {page.saveConversationsLoading}
        </p>
      );
    }

    if (loadStatus === 'error') {
      return (
        <Alert
          variant="warning"
          title={page.saveConversationsUnavailable}
          action={
            <Button variant="secondary" size="sm" onClick={() => void loadPreferences()}>
              {page.saveConversationsRetry}
            </Button>
          }
        >
          {loadError || page.saveConversationsLoadError}
        </Alert>
      );
    }

    if (preferences === null) return null;

    const isOn = preferences.saveConversations;
    return (
      <div className="settings-preference">
        <div className="settings-preference__row">
          <div className="settings-preference__copy">
            <p className="settings-preference__label" id="save-ai-conversations-label">
              {page.saveConversationsLabel}
            </p>
            <p className="settings-note">
              {isOn ? page.saveConversationsHintOn : page.saveConversationsHintOff}
            </p>
          </div>
          <div className="settings-preference__control">
            <span className="settings-switch__state" aria-hidden="true">
              {updating
                ? page.saveConversationsSaving
                : isOn
                  ? page.saveConversationsStateOn
                  : page.saveConversationsStateOff}
            </span>
            <button
              type="button"
              role="switch"
              className="settings-switch"
              aria-checked={isOn}
              aria-labelledby="save-ai-conversations-label"
              disabled={updating}
              onClick={() => void handleToggleSaveConversations()}
            >
              <span className="settings-switch__track" aria-hidden="true">
                <span className="settings-switch__thumb" />
              </span>
            </button>
          </div>
        </div>
        {updateError !== '' ? (
          <Alert
            variant="danger"
            className="settings-preference__error"
            action={
              <Button variant="ghost" size="sm" onClick={() => setUpdateError('')}>
                {page.saveConversationsDismiss}
              </Button>
            }
          >
            {updateError}
          </Alert>
        ) : null}
      </div>
    );
  };

  return (
    <div className="page-shell">
      <header className="page-header">
        <h1>{page.title}</h1>
        <p className="page-header__description">{page.description}</p>
      </header>

      <div className="settings-grid">
        <Card title={page.appearanceTitle} description={page.appearanceNote} headingLevel={2}>
          <SegmentedControl
            label={page.appearanceThemeLabel}
            value={preference}
            options={themeOptions}
            onChange={(value) => setTheme(value as ThemePreference)}
          />
        </Card>

        <Card title={page.languageTitle} headingLevel={2}>
          <Select
            label={page.languageFieldLabel}
            value="en"
            options={languageOptions}
            onChange={() => undefined}
            hint={page.languageNote}
          />
        </Card>

        <Card title={page.currencyTitle} headingLevel={2}>
          <p className="settings-note">{page.currencyNote}</p>
        </Card>

        <Card title={page.notificationTitle} headingLevel={2}>
          <p className="settings-note">{page.notificationNote}</p>
        </Card>

        <Card
          title={page.conversationTitle}
          description={page.conversationNote}
          headingLevel={2}
          className="settings-grid__wide"
        >
          {renderConversationSettings()}
        </Card>

        <Card title={page.plannedTitle} headingLevel={2} className="settings-grid__wide">
          <ul className="check-list">
            {page.planned.map((item) => (
              <li key={item}>
                <Icon name="clock" size={17} />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}
