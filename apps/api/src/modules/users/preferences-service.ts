import { apiError } from '../../lib/errors.ts';
import type { AuthenticatedSession } from '../auth/service.ts';
import type {
  UpdateUserPreferencesInput,
  UserNotificationPreferences,
  UserPreferencesRecord,
  UserPreferencesRepository,
} from './preferences-types.ts';

export interface UserPreferencesView {
  readonly theme: string;
  readonly language: string;
  readonly fiatCurrency: string | null;
  readonly saveConversations: boolean;
  readonly analyticsOptIn: boolean;
  readonly notifications: UserNotificationPreferences | null;
}

export interface UserPreferencesService {
  getPreferences(auth: AuthenticatedSession): Promise<UserPreferencesView>;
  updatePreferences(
    auth: AuthenticatedSession,
    updates: UpdateUserPreferencesInput,
  ): Promise<UserPreferencesView>;
}

export interface UserPreferencesServiceOptions {
  readonly repository: UserPreferencesRepository;
  readonly now?: () => Date;
}

const DATABASE_UNAVAILABLE_MESSAGE =
  'User preferences are temporarily unavailable. Please try again later.';

function toView(record: UserPreferencesRecord): UserPreferencesView {
  return {
    theme: record.theme,
    language: record.language,
    fiatCurrency: record.fiatCurrency,
    saveConversations: record.saveConversations,
    analyticsOptIn: record.analyticsOptIn,
    notifications: record.notifications === null ? null : { ...record.notifications },
  };
}

export function createUserPreferencesService(
  options: UserPreferencesServiceOptions,
): UserPreferencesService {
  const { repository } = options;
  const now = options.now ?? (() => new Date());

  // Database errors are never exposed. The caller gets a safe 503 response.
  async function databaseCall<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      throw apiError('DATABASE_UNAVAILABLE', DATABASE_UNAVAILABLE_MESSAGE);
    }
  }

  return {
    async getPreferences(auth: AuthenticatedSession): Promise<UserPreferencesView> {
      const record = await databaseCall(() => repository.findByUserId(auth.userId));
      return toView(record);
    },

    async updatePreferences(
      auth: AuthenticatedSession,
      updates: UpdateUserPreferencesInput,
    ): Promise<UserPreferencesView> {
      const record = await databaseCall(() => repository.upsert(auth.userId, updates, now()));
      return toView(record);
    },
  };
}
