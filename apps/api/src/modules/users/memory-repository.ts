import {
  DEFAULT_USER_PREFERENCES,
  type UpdateUserPreferencesInput,
  type UserPreferencesRecord,
  type UserPreferencesRepository,
} from './preferences-types.ts';

function copyRecord(record: UserPreferencesRecord): UserPreferencesRecord {
  return {
    ...record,
    notifications: record.notifications === null ? null : { ...record.notifications },
  };
}

/**
 * In-memory preference repository for deterministic API tests. A read never
 * inserts a row; it returns the approved defaults until an upsert occurs.
 */
export function createInMemoryUserPreferencesRepository(): UserPreferencesRepository & {
  readonly records: () => readonly UserPreferencesRecord[];
} {
  const preferences = new Map<string, UserPreferencesRecord>();

  return {
    records: () => [...preferences.values()].map(copyRecord),

    async findByUserId(userId: string): Promise<UserPreferencesRecord> {
      const existing = preferences.get(userId);
      if (existing !== undefined) return copyRecord(existing);
      return { userId, ...DEFAULT_USER_PREFERENCES, updatedAt: null };
    },

    async upsert(
      userId: string,
      updates: UpdateUserPreferencesInput,
      now: Date,
    ): Promise<UserPreferencesRecord> {
      const existing =
        preferences.get(userId) ??
        ({ userId, ...DEFAULT_USER_PREFERENCES, updatedAt: null } as UserPreferencesRecord);
      const next: UserPreferencesRecord = {
        userId,
        theme: updates.theme ?? existing.theme,
        language: updates.language ?? existing.language,
        fiatCurrency:
          updates.fiatCurrency === undefined ? existing.fiatCurrency : updates.fiatCurrency,
        saveConversations: updates.saveConversations ?? existing.saveConversations,
        analyticsOptIn: updates.analyticsOptIn ?? existing.analyticsOptIn,
        notifications:
          updates.notifications === undefined
            ? existing.notifications === null
              ? null
              : { ...existing.notifications }
            : updates.notifications === null
              ? null
              : { ...updates.notifications },
        updatedAt: now,
      };
      preferences.set(userId, next);
      return copyRecord(next);
    },
  };
}
