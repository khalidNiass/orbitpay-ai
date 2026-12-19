import { apiRequest } from '../api/client';
import type { ApiResult } from '../api/client';

export type UserTheme = 'LIGHT' | 'DARK' | 'SYSTEM';

export interface UserNotificationPreferences {
  readonly paymentResults: boolean;
  readonly limitWarnings: boolean;
  readonly securityAlerts: boolean;
  readonly productNews: boolean;
}

export interface UserPreferences {
  readonly theme: UserTheme;
  readonly language: string;
  readonly fiatCurrency: string | null;
  readonly saveConversations: boolean;
  readonly analyticsOptIn: boolean;
  readonly notifications: UserNotificationPreferences | null;
}

export interface UserPreferencesUpdate {
  readonly saveConversations?: boolean;
}

const PREFERENCE_KEYS = [
  'theme',
  'language',
  'fiatCurrency',
  'saveConversations',
  'analyticsOptIn',
  'notifications',
] as const;

const NOTIFICATION_KEYS = [
  'paymentResults',
  'limitWarnings',
  'securityAlerts',
  'productNews',
] as const;

const INVALID_PREFERENCES_MESSAGE = 'The preferences service returned an unexpected response.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasExactKeys(record: Record<string, unknown>, keys: readonly string[]): boolean {
  const recordKeys = Object.keys(record);
  return recordKeys.length === keys.length && keys.every((key) => recordKeys.includes(key));
}

function isNotificationPreferences(value: unknown): value is UserNotificationPreferences {
  if (!isRecord(value) || !hasExactKeys(value, NOTIFICATION_KEYS)) return false;
  return NOTIFICATION_KEYS.every((key) => typeof value[key] === 'boolean');
}

export function isUserPreferences(value: unknown): value is UserPreferences {
  if (!isRecord(value) || !hasExactKeys(value, PREFERENCE_KEYS)) return false;
  return (
    (value.theme === 'LIGHT' || value.theme === 'DARK' || value.theme === 'SYSTEM') &&
    typeof value.language === 'string' &&
    (value.fiatCurrency === null || typeof value.fiatCurrency === 'string') &&
    typeof value.saveConversations === 'boolean' &&
    typeof value.analyticsOptIn === 'boolean' &&
    (value.notifications === null || isNotificationPreferences(value.notifications))
  );
}

function invalidPreferencesResult<T>(status: number): ApiResult<T> {
  return {
    ok: false,
    status,
    code: 'INVALID_RESPONSE',
    message: INVALID_PREFERENCES_MESSAGE,
  };
}

export async function getUserPreferences(accessToken: string): Promise<ApiResult<UserPreferences>> {
  const result = await apiRequest<unknown>('/api/v1/users/me/preferences', {
    accessToken,
    credentials: 'omit',
  });
  if (!result.ok) return result;
  if (!isUserPreferences(result.data)) {
    return invalidPreferencesResult(result.status);
  }
  return { ok: true, status: result.status, data: result.data };
}

export async function updateUserPreferences(
  accessToken: string,
  updates: UserPreferencesUpdate,
): Promise<ApiResult<UserPreferences>> {
  const result = await apiRequest<unknown>('/api/v1/users/me/preferences', {
    method: 'PATCH',
    accessToken,
    credentials: 'omit',
    body: updates,
  });
  if (!result.ok) return result;
  if (!isUserPreferences(result.data)) {
    return invalidPreferencesResult(result.status);
  }
  return { ok: true, status: result.status, data: result.data };
}
