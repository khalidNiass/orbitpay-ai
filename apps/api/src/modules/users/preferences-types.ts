export type UserTheme = 'LIGHT' | 'DARK' | 'SYSTEM';

export interface UserNotificationPreferences {
  readonly paymentResults: boolean;
  readonly limitWarnings: boolean;
  readonly securityAlerts: boolean;
  readonly productNews: boolean;
}

export interface UserPreferencesRecord {
  readonly userId: string;
  readonly theme: UserTheme;
  readonly language: string;
  readonly fiatCurrency: string | null;
  readonly saveConversations: boolean;
  readonly analyticsOptIn: boolean;
  readonly notifications: UserNotificationPreferences | null;
  // null means no preference row exists yet and the values are defaults.
  readonly updatedAt: Date | null;
}

export const DEFAULT_USER_PREFERENCES: Omit<UserPreferencesRecord, 'userId' | 'updatedAt'> =
  Object.freeze({
    theme: 'SYSTEM',
    language: 'en',
    fiatCurrency: null,
    saveConversations: true,
    analyticsOptIn: false,
    notifications: null,
  });

export interface UpdateUserPreferencesInput {
  readonly theme?: UserTheme;
  readonly language?: string;
  readonly fiatCurrency?: string | null;
  readonly saveConversations?: boolean;
  readonly analyticsOptIn?: boolean;
  readonly notifications?: UserNotificationPreferences | null;
}

export interface UserPreferencesRepository {
  findByUserId(userId: string): Promise<UserPreferencesRecord>;
  upsert(
    userId: string,
    updates: UpdateUserPreferencesInput,
    now: Date,
  ): Promise<UserPreferencesRecord>;
}
