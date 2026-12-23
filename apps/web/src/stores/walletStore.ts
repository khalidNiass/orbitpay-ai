import { create } from 'zustand';
import { en } from '../locales/en';
import { logoutSession, refreshSession, requestChallenge, verifyChallenge } from '../lib/auth/api';
import type { AuthUser } from '../lib/auth/api';
import { loadTestnetBalances } from '../lib/stellar/balances';
import type { BalanceErrorCode } from '../lib/stellar/balances';
import { isTestnetNetwork, resolveStellarConfig } from '../lib/stellar/network';
import type { StellarTestnetConfig } from '../lib/stellar/network';
import { freighterAdapter, WalletAdapterError } from '../lib/wallet/freighter';
import type {
  WalletAdapterErrorCode,
  WalletChange,
  WalletNetwork,
  WalletSignature,
} from '../lib/wallet/freighter';
import { useUiStore } from './uiStore';

export type WalletStatus =
  | 'idle'
  | 'checking'
  | 'connecting'
  | 'connected'
  | 'wrong_network'
  | 'unavailable'
  | 'rejected'
  | 'disconnected'
  | 'error'
  | 'config_error';

export type WalletErrorCode = WalletAdapterErrorCode | 'config_error';

export type BalanceStatus = 'idle' | 'loading' | 'success' | 'error';

export type UsdcBalanceStatus =
  'not_checked' | 'success' | 'missing_trustline' | 'not_approved' | 'invalid_issuer';

export type AuthStatus =
  | 'idle'
  | 'restoring'
  | 'authenticating'
  | 'authenticated'
  | 'unauthenticated'
  | 'rejected'
  | 'expired'
  | 'error';

export type AuthErrorCode =
  | 'signature_rejected'
  | 'challenge_expired'
  | 'invalid_signature'
  | 'wrong_network'
  | 'rate_limited'
  | 'service_unavailable'
  | 'network_error'
  | 'invalid_response'
  | 'unknown';

export type SessionNotice = 'none' | 'account_changed' | 'network_changed' | 'session_mismatch';

export interface WalletState {
  readonly status: WalletStatus;
  readonly address: string | null;
  readonly walletNetwork: string | null;
  readonly errorCode: WalletErrorCode | null;
  readonly balanceStatus: BalanceStatus;
  readonly xlmBalance: string | null;
  readonly xlmSpendableBalance: string | null;
  readonly usdcBalance: string | null;
  readonly usdcStatus: UsdcBalanceStatus;
  readonly balancesFetchedAt: string | null;
  readonly balanceErrorCode: BalanceErrorCode | null;
  readonly isDisconnecting: boolean;
  readonly disconnectError: boolean;
  readonly authStatus: AuthStatus;
  readonly authAddress: string | null;
  readonly authNetwork: string | null;
  readonly authUser: AuthUser | null;
  readonly accessToken: string | null;
  readonly authExpiresAt: string | null;
  readonly sessionExpiresAt: string | null;
  readonly authErrorCode: AuthErrorCode | null;
  readonly sessionNotice: SessionNotice;
  readonly logoutError: boolean;
  readonly logoutRetryExpiresAt: string | null;
  checkWallet: () => Promise<void>;
  connectWallet: () => Promise<void>;
  authenticateWallet: () => Promise<void>;
  disconnectWallet: () => Promise<void>;
  retryLogout: () => Promise<void>;
  refreshBalances: () => Promise<void>;
  handleWalletChange: (change: WalletChange) => Promise<void>;
  dismissSessionNotice: () => void;
  expireSession: () => void;
  resetWallet: () => void;
}

const EMPTY_ACCOUNT = {
  address: null,
  walletNetwork: null,
  balanceStatus: 'idle' as BalanceStatus,
  xlmBalance: null,
  xlmSpendableBalance: null,
  usdcBalance: null,
  usdcStatus: 'not_checked' as UsdcBalanceStatus,
  balancesFetchedAt: null,
  balanceErrorCode: null,
};

const EMPTY_AUTH = {
  authStatus: 'idle' as AuthStatus,
  authAddress: null,
  authNetwork: null,
  authUser: null,
  accessToken: null,
  authExpiresAt: null,
  sessionExpiresAt: null,
  authErrorCode: null,
};

const INITIAL_STATE = {
  status: 'idle' as WalletStatus,
  ...EMPTY_ACCOUNT,
  errorCode: null,
  isDisconnecting: false,
  disconnectError: false,
  ...EMPTY_AUTH,
  sessionNotice: 'none' as SessionNotice,
  logoutError: false,
  logoutRetryExpiresAt: null,
};

let requestVersion = 0;
let authVersion = 0;
let notificationSequence = 0;

function nextNotificationKey(scope: string): string {
  notificationSequence += 1;
  return `${scope}:${notificationSequence}`;
}

function authFailureNotification(errorCode: AuthErrorCode): {
  message: string;
  variant: 'warning' | 'error';
} {
  switch (errorCode) {
    case 'signature_rejected':
      return { message: en.wallet.authRejectedToast, variant: 'warning' };
    case 'challenge_expired':
      return { message: en.wallet.authExpiredToast, variant: 'warning' };
    case 'rate_limited':
      return { message: en.wallet.authRateLimitedToast, variant: 'warning' };
    case 'wrong_network':
      return { message: en.wallet.authWrongNetworkToast, variant: 'warning' };
    case 'invalid_signature':
      return { message: en.wallet.authInvalidSignatureToast, variant: 'error' };
    case 'service_unavailable':
      return { message: en.wallet.authServiceUnavailableToast, variant: 'error' };
    case 'network_error':
      return { message: en.wallet.authNetworkErrorToast, variant: 'error' };
    default:
      return { message: en.wallet.authFailedToast, variant: 'error' };
  }
}

function notifyAuthFailure(key: string, errorCode: AuthErrorCode): void {
  const notification = authFailureNotification(errorCode);
  useUiStore.getState().addToast(notification.message, {
    variant: notification.variant,
    key,
  });
}

function toErrorCode(error: unknown): WalletErrorCode {
  return error instanceof WalletAdapterError ? error.code : 'freighter_error';
}

type AuthFailureCode = string;

function mapChallengeError(code: AuthFailureCode, status: number): AuthErrorCode {
  if (code === 'RATE_LIMITED') return 'rate_limited';
  if (code === 'RATE_LIMIT_UNAVAILABLE' || code === 'NETWORK_UNAVAILABLE' || status >= 500) {
    return 'service_unavailable';
  }
  if (code === 'NETWORK_ERROR') return 'network_error';
  if (code === 'WRONG_NETWORK') return 'wrong_network';
  if (code === 'INVALID_RESPONSE') return 'invalid_response';
  return 'unknown';
}

function mapVerifyError(code: AuthFailureCode, status: number): AuthErrorCode {
  if (code === 'INVALID_SIGNATURE') return 'invalid_signature';
  if (code === 'RATE_LIMITED') return 'rate_limited';
  if (code === 'RATE_LIMIT_UNAVAILABLE' || code === 'NETWORK_UNAVAILABLE' || status >= 500) {
    return 'service_unavailable';
  }
  if (code === 'NETWORK_ERROR') return 'network_error';
  if (code === 'WRONG_NETWORK') return 'wrong_network';
  if (code === 'INVALID_RESPONSE') return 'invalid_response';
  return 'unknown';
}

function mapRefreshError(code: AuthFailureCode, status: number): AuthErrorCode {
  if (code === 'NETWORK_ERROR') return 'network_error';
  if (code === 'RATE_LIMIT_UNAVAILABLE' || code === 'NETWORK_UNAVAILABLE' || status >= 500) {
    return 'service_unavailable';
  }
  if (code === 'INVALID_RESPONSE') return 'invalid_response';
  return 'unknown';
}

function isSessionInvalidFailure(code: string, status: number): boolean {
  return (
    status === 401 ||
    code === 'UNAUTHENTICATED' ||
    code === 'SESSION_REVOKED' ||
    (code === 'VALIDATION_ERROR' && status === 400)
  );
}

export const useWalletStore = create<WalletState>((set, get) => {
  function preservedNotices() {
    const current = get();
    return {
      sessionNotice: current.sessionNotice,
      logoutError: current.logoutError,
      logoutRetryExpiresAt: current.logoutRetryExpiresAt,
    };
  }

  async function applyBalances(
    version: number,
    address: string,
    config: StellarTestnetConfig,
  ): Promise<void> {
    if (version !== requestVersion) return;

    set({
      balanceStatus: 'loading',
      xlmBalance: null,
      xlmSpendableBalance: null,
      usdcBalance: null,
      usdcStatus: 'not_checked',
      balancesFetchedAt: null,
      balanceErrorCode: null,
    });

    const result = await loadTestnetBalances(address, config);
    if (version !== requestVersion) return;

    if (!result.ok) {
      set({
        balanceStatus: 'error',
        xlmBalance: null,
        xlmSpendableBalance: null,
        usdcBalance: null,
        usdcStatus: 'not_checked',
        balancesFetchedAt: null,
        balanceErrorCode: result.code,
      });
      return;
    }

    set({
      balanceStatus: 'success',
      xlmBalance: result.snapshot.xlmBalance,
      xlmSpendableBalance: result.snapshot.xlmSpendableBalance,
      usdcBalance: result.snapshot.usdc.status === 'success' ? result.snapshot.usdc.balance : null,
      usdcStatus: result.snapshot.usdc.status,
      balancesFetchedAt: result.snapshot.fetchedAt,
      balanceErrorCode: null,
    });
  }

  async function restoreSession(address: string): Promise<void> {
    const version = ++authVersion;
    set({ ...EMPTY_AUTH, authStatus: 'restoring' });

    const result = await refreshSession();
    if (version !== authVersion) return;
    const current = get();
    if (current.status !== 'connected' || current.address !== address) return;

    if (!result.ok) {
      if (isSessionInvalidFailure(result.code, result.status)) {
        set({ ...EMPTY_AUTH, authStatus: 'unauthenticated' });
        return;
      }
      set({
        ...EMPTY_AUTH,
        authStatus: 'error',
        authErrorCode: mapRefreshError(result.code, result.status),
      });
      return;
    }

    const session = result.data;
    if (session.user.walletAddress !== address || session.user.network !== 'testnet') {
      await logoutSession(session.accessToken);
      if (version !== authVersion) return;
      set({ ...EMPTY_AUTH, authStatus: 'unauthenticated', sessionNotice: 'session_mismatch' });
      return;
    }

    set({
      authStatus: 'authenticated',
      authAddress: address,
      authNetwork: 'testnet',
      authUser: session.user,
      accessToken: session.accessToken,
      authExpiresAt: session.expiresAt,
      sessionExpiresAt: session.sessionExpiresAt,
      authErrorCode: null,
      sessionNotice: 'none',
    });
  }

  async function handleAccountChanged(_newAddress: string | null): Promise<void> {
    void _newAddress;
    const previous = get();
    if (previous.status !== 'connected' && previous.status !== 'wrong_network') return;
    const requireLogout =
      previous.authStatus === 'authenticated' ||
      previous.sessionExpiresAt !== null ||
      previous.logoutError;
    const token = previous.accessToken;
    const sessionExpiry = previous.sessionExpiresAt;

    authVersion += 1;
    const version = ++requestVersion;
    set({ ...INITIAL_STATE, status: 'disconnected', sessionNotice: 'account_changed' });
    useUiStore.getState().addToast(en.wallet.authAccountChangedToast, {
      variant: 'warning',
      key: nextNotificationKey('wallet-account-changed'),
    });

    const result = await logoutSession(token);
    if (version !== requestVersion) return;
    if (requireLogout && !result.ok) {
      set({ logoutError: true, logoutRetryExpiresAt: sessionExpiry });
    }
  }

  async function handleNetworkChanged(address: string, network: WalletNetwork): Promise<void> {
    const previous = get();
    if (previous.status !== 'connected' && previous.status !== 'wrong_network') return;
    const requireLogout =
      previous.authStatus === 'authenticated' ||
      previous.sessionExpiresAt !== null ||
      previous.logoutError;
    const token = previous.accessToken;
    const sessionExpiry = previous.sessionExpiresAt;
    const nextIsTestnet = isTestnetNetwork(network);

    authVersion += 1;
    const version = ++requestVersion;
    set({
      ...INITIAL_STATE,
      status: nextIsTestnet ? 'disconnected' : 'wrong_network',
      address,
      walletNetwork: network.network,
      sessionNotice: 'network_changed',
    });
    useUiStore.getState().addToast(en.wallet.authNetworkChangedToast, {
      variant: 'warning',
      key: nextNotificationKey('wallet-network-changed'),
    });

    const result = await logoutSession(token);
    if (version !== requestVersion) return;
    if (requireLogout && !result.ok) {
      set({ logoutError: true, logoutRetryExpiresAt: sessionExpiry });
    }
    if (nextIsTestnet) {
      await get().checkWallet();
    }
  }

  async function authenticateWallet(): Promise<void> {
    const start = get();
    if (start.status !== 'connected' || start.address === null) return;
    const address = start.address;
    const configResult = resolveStellarConfig();
    if (!configResult.ok) {
      set({ ...EMPTY_AUTH, authStatus: 'error', authErrorCode: 'unknown' });
      useUiStore.getState().addToast(en.wallet.walletConfigErrorToast, {
        variant: 'error',
        key: nextNotificationKey('auth-signin'),
      });
      return;
    }

    if (get().logoutError) {
      set({ ...EMPTY_AUTH, authStatus: 'error', authErrorCode: 'service_unavailable' });
      notifyAuthFailure(nextNotificationKey('auth-signin'), 'service_unavailable');
      return;
    }

    const version = ++authVersion;
    const notificationKey = nextNotificationKey('auth-signin');
    set({ ...EMPTY_AUTH, authStatus: 'authenticating' });

    const ensureSameWallet = async (): Promise<boolean> => {
      if (version !== authVersion) return false;
      const current = get();
      if (current.status !== 'connected' || current.address !== address) return false;

      let walletAddress: string | null;
      let network: WalletNetwork;
      try {
        walletAddress = await freighterAdapter.getAuthorizedAddress();
        network = await freighterAdapter.getNetwork();
      } catch (error) {
        if (version !== authVersion) return false;
        const code = toErrorCode(error);
        if (code === 'freighter_unavailable') {
          set({
            ...INITIAL_STATE,
            status: 'unavailable',
            errorCode: code,
            ...preservedNotices(),
          });
          useUiStore.getState().addToast(en.wallet.walletUnavailableToast, {
            variant: 'warning',
            key: notificationKey,
          });
        } else {
          set({ ...EMPTY_AUTH, authStatus: 'error', authErrorCode: 'unknown' });
          notifyAuthFailure(notificationKey, 'unknown');
        }
        return false;
      }
      if (version !== authVersion) return false;

      if (walletAddress !== address) {
        await handleAccountChanged(walletAddress);
        return false;
      }
      if (!isTestnetNetwork(network)) {
        await handleNetworkChanged(address, network);
        return false;
      }
      return true;
    };

    if (!(await ensureSameWallet())) return;

    const challengeResult = await requestChallenge(address);
    if (version !== authVersion) return;
    if (!challengeResult.ok) {
      const errorCode = mapChallengeError(challengeResult.code, challengeResult.status);
      set({ ...EMPTY_AUTH, authStatus: 'error', authErrorCode: errorCode });
      notifyAuthFailure(notificationKey, errorCode);
      return;
    }

    const challenge = challengeResult.data;
    const challengeExpiry = Date.parse(challenge.expiresAt);
    if (challenge.purpose !== 'LOGIN' || Number.isNaN(challengeExpiry)) {
      set({ ...EMPTY_AUTH, authStatus: 'error', authErrorCode: 'invalid_response' });
      notifyAuthFailure(notificationKey, 'invalid_response');
      return;
    }
    if (challengeExpiry <= Date.now()) {
      set({ ...EMPTY_AUTH, authStatus: 'expired', authErrorCode: 'challenge_expired' });
      notifyAuthFailure(notificationKey, 'challenge_expired');
      return;
    }

    if (!(await ensureSameWallet())) return;

    let signature: WalletSignature;
    try {
      signature = await freighterAdapter.signMessage(challenge.message, {
        address,
        networkPassphrase: configResult.config.networkPassphrase,
      });
    } catch (error) {
      if (version !== authVersion) return;
      const code = toErrorCode(error);
      if (code === 'user_rejected') {
        set({ ...EMPTY_AUTH, authStatus: 'rejected', authErrorCode: 'signature_rejected' });
        notifyAuthFailure(notificationKey, 'signature_rejected');
      } else if (code === 'invalid_address') {
        set({ ...EMPTY_AUTH, authStatus: 'error', authErrorCode: 'invalid_signature' });
        notifyAuthFailure(notificationKey, 'invalid_signature');
      } else {
        set({ ...EMPTY_AUTH, authStatus: 'error', authErrorCode: 'unknown' });
        notifyAuthFailure(notificationKey, 'unknown');
      }
      return;
    }
    if (version !== authVersion) return;

    if (signature.signerAddress !== '' && signature.signerAddress !== address) {
      await handleAccountChanged(signature.signerAddress);
      return;
    }
    if (Date.now() >= challengeExpiry) {
      set({ ...EMPTY_AUTH, authStatus: 'expired', authErrorCode: 'challenge_expired' });
      notifyAuthFailure(notificationKey, 'challenge_expired');
      return;
    }

    const verifyResult = await verifyChallenge({
      challengeId: challenge.challengeId,
      publicKey: address,
      signedMessage: signature.signedMessage,
    });
    if (version !== authVersion) return;
    if (!verifyResult.ok) {
      if (verifyResult.code === 'INVALID_SIGNATURE' && Date.now() >= challengeExpiry) {
        set({ ...EMPTY_AUTH, authStatus: 'expired', authErrorCode: 'challenge_expired' });
        notifyAuthFailure(notificationKey, 'challenge_expired');
      } else {
        const errorCode = mapVerifyError(verifyResult.code, verifyResult.status);
        set({ ...EMPTY_AUTH, authStatus: 'error', authErrorCode: errorCode });
        notifyAuthFailure(notificationKey, errorCode);
      }
      return;
    }

    const session = verifyResult.data;
    const latest = get();
    if (
      latest.status !== 'connected' ||
      latest.address !== address ||
      session.user.walletAddress !== address ||
      session.user.network !== 'testnet'
    ) {
      await logoutSession(session.accessToken);
      if (version !== authVersion) return;
      set({ ...EMPTY_AUTH, authStatus: 'error', authErrorCode: 'invalid_response' });
      notifyAuthFailure(notificationKey, 'invalid_response');
      return;
    }

    set({
      authStatus: 'authenticated',
      authAddress: address,
      authNetwork: 'testnet',
      authUser: session.user,
      accessToken: session.accessToken,
      authExpiresAt: session.expiresAt,
      sessionExpiresAt: session.sessionExpiresAt,
      authErrorCode: null,
      sessionNotice: 'none',
    });
    useUiStore.getState().addToast(en.wallet.authSignedInToast, {
      variant: 'success',
      key: notificationKey,
    });
  }

  async function finishWithNetwork(
    version: number,
    address: string,
    network: WalletNetwork,
    config: StellarTestnetConfig,
    mode: 'check' | 'connect',
    eventKey?: string,
  ): Promise<void> {
    if (version !== requestVersion) return;

    if (!isTestnetNetwork(network)) {
      authVersion += 1;
      set({
        ...EMPTY_ACCOUNT,
        ...EMPTY_AUTH,
        status: 'wrong_network',
        address,
        walletNetwork: network.network,
        errorCode: null,
      });
      if (mode === 'connect' && eventKey) {
        useUiStore.getState().addToast(en.wallet.walletWrongNetworkToast, {
          variant: 'warning',
          key: eventKey,
        });
      }
      return;
    }

    set({
      ...EMPTY_ACCOUNT,
      ...EMPTY_AUTH,
      status: 'connected',
      address,
      walletNetwork: network.network,
      errorCode: null,
    });
    if (mode === 'connect' && eventKey) {
      useUiStore.getState().addToast(en.wallet.walletConnectedToast, {
        variant: 'success',
        key: eventKey,
      });
    }

    let authTask: Promise<void>;
    if (mode === 'connect') {
      authTask = authenticateWallet();
    } else if (get().logoutError) {
      set({ authStatus: 'unauthenticated' });
      authTask = Promise.resolve();
    } else {
      authTask = restoreSession(address);
    }
    await Promise.all([applyBalances(version, address, config), authTask]);
  }

  async function retryLogout(): Promise<void> {
    const current = get();
    if (!current.logoutError || current.isDisconnecting) return;
    const version = requestVersion;
    set({ isDisconnecting: true });
    const result = await logoutSession(current.accessToken);
    if (version !== requestVersion) return;
    if (result.ok) {
      set({
        isDisconnecting: false,
        logoutError: false,
        logoutRetryExpiresAt: null,
        ...(current.authStatus === 'error' && current.authErrorCode === 'service_unavailable'
          ? { authStatus: 'unauthenticated' as AuthStatus, authErrorCode: null }
          : {}),
      });
    } else {
      set({ isDisconnecting: false, logoutError: true });
    }
  }

  return {
    ...INITIAL_STATE,

    async checkWallet(): Promise<void> {
      const current = get();
      if (current.status === 'checking' || current.status === 'connecting') return;

      const configResult = resolveStellarConfig();
      const version = ++requestVersion;
      authVersion += 1;
      if (!configResult.ok) {
        set({ ...INITIAL_STATE, status: 'config_error', errorCode: 'config_error' });
        return;
      }

      set({
        ...INITIAL_STATE,
        status: 'checking',
        ...preservedNotices(),
      });

      const available = await freighterAdapter.isAvailable().catch(() => false);
      if (version !== requestVersion) return;
      if (!available) {
        set({ status: 'unavailable' });
        return;
      }

      let address: string | null;
      try {
        address = await freighterAdapter.getAuthorizedAddress();
      } catch (error) {
        if (version !== requestVersion) return;
        const code = toErrorCode(error);
        set({
          status: code === 'freighter_unavailable' ? 'unavailable' : 'error',
          errorCode: code,
        });
        return;
      }
      if (version !== requestVersion) return;
      if (address === null) {
        set({ status: 'disconnected' });
        return;
      }

      let network: WalletNetwork;
      try {
        network = await freighterAdapter.getNetwork();
      } catch (error) {
        if (version !== requestVersion) return;
        const code = toErrorCode(error);
        set({
          status: code === 'freighter_unavailable' ? 'unavailable' : 'error',
          errorCode: code,
        });
        return;
      }
      if (version !== requestVersion) return;

      await finishWithNetwork(version, address, network, configResult.config, 'check');
    },

    async connectWallet(): Promise<void> {
      const current = get();
      if (current.status === 'connecting' || current.status === 'checking') return;

      const eventKey = nextNotificationKey('wallet-connect');
      const configResult = resolveStellarConfig();
      const version = ++requestVersion;
      authVersion += 1;
      if (!configResult.ok) {
        set({ ...INITIAL_STATE, status: 'config_error', errorCode: 'config_error' });
        useUiStore.getState().addToast(en.wallet.walletConfigErrorToast, {
          variant: 'error',
          key: eventKey,
        });
        return;
      }

      set({
        ...INITIAL_STATE,
        status: 'connecting',
        ...preservedNotices(),
      });

      const available = await freighterAdapter.isAvailable().catch(() => false);
      if (version !== requestVersion) return;
      if (!available) {
        set({ status: 'unavailable' });
        useUiStore.getState().addToast(en.wallet.walletUnavailableToast, {
          variant: 'warning',
          key: eventKey,
        });
        return;
      }

      let address: string;
      try {
        address = await freighterAdapter.requestAccess();
      } catch (error) {
        if (version !== requestVersion) return;
        const code = toErrorCode(error);
        if (code === 'user_rejected') {
          set({ status: 'rejected', errorCode: code });
          useUiStore.getState().addToast(en.wallet.walletConnectRejectedToast, {
            variant: 'warning',
            key: eventKey,
          });
        } else if (code === 'freighter_unavailable') {
          set({ status: 'unavailable', errorCode: code });
          useUiStore.getState().addToast(en.wallet.walletUnavailableToast, {
            variant: 'warning',
            key: eventKey,
          });
        } else {
          set({ status: 'error', errorCode: code });
          useUiStore.getState().addToast(en.wallet.walletConnectFailedToast, {
            variant: 'error',
            key: eventKey,
          });
        }
        return;
      }
      if (version !== requestVersion) return;

      let network: WalletNetwork;
      try {
        network = await freighterAdapter.getNetwork();
      } catch (error) {
        if (version !== requestVersion) return;
        const code = toErrorCode(error);
        set({
          status: code === 'freighter_unavailable' ? 'unavailable' : 'error',
          errorCode: code,
        });
        useUiStore
          .getState()
          .addToast(
            code === 'freighter_unavailable'
              ? en.wallet.walletUnavailableToast
              : en.wallet.walletConnectFailedToast,
            {
              variant: code === 'freighter_unavailable' ? 'warning' : 'error',
              key: eventKey,
            },
          );
        return;
      }
      if (version !== requestVersion) return;

      await finishWithNetwork(version, address, network, configResult.config, 'connect', eventKey);
    },

    authenticateWallet,

    async disconnectWallet(): Promise<void> {
      const current = get();
      if (current.isDisconnecting) return;

      const requireLogout =
        current.authStatus === 'authenticated' ||
        current.sessionExpiresAt !== null ||
        current.logoutError;
      const previousToken = current.accessToken;
      const sessionExpiry = current.sessionExpiresAt;
      const version = ++requestVersion;
      authVersion += 1;
      const notificationKey = nextNotificationKey('wallet-disconnect');
      set({ ...INITIAL_STATE, status: 'disconnected', isDisconnecting: true });

      const [logoutResult, freighterResult] = await Promise.allSettled([
        logoutSession(previousToken),
        freighterAdapter.disconnect(),
      ]);
      if (version !== requestVersion) return;

      const logoutOk = logoutResult.status === 'fulfilled' && logoutResult.value.ok;
      const freighterOk = freighterResult.status === 'fulfilled';
      set({
        ...INITIAL_STATE,
        status: 'disconnected',
        disconnectError: !freighterOk,
        logoutError: requireLogout && !logoutOk,
        logoutRetryExpiresAt: requireLogout && !logoutOk ? sessionExpiry : null,
      });
      if (freighterOk && (!requireLogout || logoutOk)) {
        useUiStore.getState().addToast(en.wallet.walletDisconnectedToast, {
          variant: 'info',
          key: notificationKey,
        });
      }
    },

    retryLogout,

    async refreshBalances(): Promise<void> {
      const current = get();
      if (current.status !== 'connected' || current.address === null) return;

      const configResult = resolveStellarConfig();
      const version = ++requestVersion;
      if (!configResult.ok) {
        set({ ...INITIAL_STATE, status: 'config_error', errorCode: 'config_error' });
        return;
      }

      set({
        balanceStatus: 'loading',
        xlmBalance: null,
        xlmSpendableBalance: null,
        usdcBalance: null,
        usdcStatus: 'not_checked',
        balancesFetchedAt: null,
        balanceErrorCode: null,
      });

      let network: WalletNetwork;
      try {
        network = await freighterAdapter.getNetwork();
      } catch {
        if (version !== requestVersion) return;
        set({
          balanceStatus: 'error',
          balanceErrorCode: 'network_unavailable',
          xlmBalance: null,
          xlmSpendableBalance: null,
          usdcBalance: null,
          usdcStatus: 'not_checked',
          balancesFetchedAt: null,
        });
        return;
      }
      if (version !== requestVersion) return;

      if (!isTestnetNetwork(network)) {
        await handleNetworkChanged(current.address, network);
        return;
      }

      set({ walletNetwork: network.network });
      await applyBalances(version, current.address, configResult.config);
    },

    async handleWalletChange(change: WalletChange): Promise<void> {
      const current = get();
      if (current.status !== 'connected' && current.status !== 'wrong_network') return;
      if (current.address === null) return;

      if (change.address !== current.address) {
        await handleAccountChanged(change.address);
        return;
      }

      const nextNetwork = { network: change.network, networkPassphrase: change.networkPassphrase };
      const nextIsTestnet = isTestnetNetwork(nextNetwork);
      const currentIsTestnet = current.status === 'connected';
      if (currentIsTestnet === nextIsTestnet) {
        if (!nextIsTestnet && change.network !== current.walletNetwork) {
          set({ walletNetwork: change.network });
        }
        return;
      }
      await handleNetworkChanged(current.address, nextNetwork);
    },

    dismissSessionNotice(): void {
      set({ sessionNotice: 'none' });
    },

    expireSession(): void {
      const current = get();
      if (current.authStatus !== 'authenticated') return;
      authVersion += 1;
      set({ ...EMPTY_AUTH, authStatus: 'unauthenticated' });
    },

    resetWallet(): void {
      requestVersion += 1;
      authVersion += 1;
      set({ ...INITIAL_STATE });
    },
  };
});
