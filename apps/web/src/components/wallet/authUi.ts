import { en } from '../../locales/en';
import type { AuthErrorCode, AuthStatus, SessionNotice } from '../../stores/walletStore';

export type AuthBadgeTone = 'success' | 'pending' | 'failed' | 'warning' | 'neutral';
export type AuthAlertTone = 'info' | 'warning' | 'danger' | 'success';

export interface AuthBadgeCopy {
  readonly status: AuthBadgeTone;
  readonly label: string;
}

export interface AuthAlertCopy {
  readonly variant: AuthAlertTone;
  readonly title: string;
  readonly body?: string;
}

export function authBadgeCopy(
  authStatus: AuthStatus,
  authErrorCode: AuthErrorCode | null,
): AuthBadgeCopy {
  switch (authStatus) {
    case 'authenticated':
      return { status: 'success', label: en.wallet.authBadgeSignedIn };
    case 'authenticating':
      return { status: 'pending', label: en.wallet.authBadgeSigningIn };
    case 'restoring':
      return { status: 'pending', label: en.wallet.authBadgeRestoring };
    case 'rejected':
      return { status: 'warning', label: en.wallet.authBadgeRejected };
    case 'expired':
      return { status: 'warning', label: en.wallet.authBadgeExpired };
    case 'error':
      return {
        status: authErrorCode === 'network_error' ? 'warning' : 'failed',
        label: en.wallet.authBadgeError,
      };
    case 'unauthenticated':
    case 'idle':
    default:
      return { status: 'warning', label: en.wallet.authBadgeRequired };
  }
}

function authErrorAlert(code: AuthErrorCode | null): AuthAlertCopy {
  switch (code) {
    case 'signature_rejected':
      return { variant: 'warning', title: en.wallet.authRejectedTitle };
    case 'challenge_expired':
      return { variant: 'warning', title: en.wallet.authExpiredTitle };
    case 'invalid_signature':
      return { variant: 'danger', title: en.wallet.authInvalidSignatureTitle };
    case 'wrong_network':
      return { variant: 'danger', title: en.wallet.authWrongNetworkTitle };
    case 'rate_limited':
      return { variant: 'warning', title: en.wallet.authRateLimitedTitle };
    case 'service_unavailable':
      return { variant: 'danger', title: en.wallet.authServiceUnavailableTitle };
    case 'network_error':
      return { variant: 'danger', title: en.wallet.authNetworkErrorTitle };
    default:
      return { variant: 'danger', title: en.wallet.authErrorTitle };
  }
}

export function authAlertCopy(
  authStatus: AuthStatus,
  authErrorCode: AuthErrorCode | null,
): AuthAlertCopy | null {
  switch (authStatus) {
    case 'authenticated':
      return null;
    case 'restoring':
      return { variant: 'info', title: en.wallet.authRestoringTitle };
    case 'authenticating':
      return {
        variant: 'info',
        title: en.wallet.authProgressTitle,
        body: en.wallet.authProgressBody,
      };
    case 'rejected':
      return { variant: 'warning', title: en.wallet.authRejectedTitle };
    case 'expired':
      return { variant: 'warning', title: en.wallet.authExpiredTitle };
    case 'error':
      return authErrorAlert(authErrorCode);
    case 'unauthenticated':
    case 'idle':
    default:
      return { variant: 'info', title: en.wallet.authRequiredTitle };
  }
}

export function sessionNoticeCopy(notice: SessionNotice): AuthAlertCopy | null {
  switch (notice) {
    case 'account_changed':
      return { variant: 'warning', title: en.wallet.authAccountChangedTitle };
    case 'network_changed':
      return { variant: 'warning', title: en.wallet.authNetworkChangedTitle };
    case 'session_mismatch':
      return { variant: 'warning', title: en.wallet.authSessionMismatchTitle };
    case 'none':
    default:
      return null;
  }
}

export function canRetryAuthentication(authStatus: AuthStatus): boolean {
  return (
    authStatus === 'unauthenticated' ||
    authStatus === 'rejected' ||
    authStatus === 'expired' ||
    authStatus === 'error' ||
    authStatus === 'idle'
  );
}
