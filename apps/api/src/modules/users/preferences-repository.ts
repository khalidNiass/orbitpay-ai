import { Prisma } from '../../generated/prisma/client.ts';
import type { PrismaClient } from '../../generated/prisma/client.ts';
import {
  DEFAULT_USER_PREFERENCES,
  type UpdateUserPreferencesInput,
  type UserNotificationPreferences,
  type UserPreferencesRecord,
  type UserPreferencesRepository,
  type UserTheme,
} from './preferences-types.ts';

interface StoredPreferences {
  readonly userId: string;
  readonly theme: string;
  readonly language: string;
  readonly fiatCurrency: string | null;
  readonly saveConversations: boolean;
  readonly analyticsOptIn: boolean;
  readonly notifications: unknown;
  readonly updatedAt: Date;
}

function mapNotifications(value: unknown): UserNotificationPreferences | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  return {
    paymentResults: record.paymentResults === true,
    limitWarnings: record.limitWarnings === true,
    securityAlerts: record.securityAlerts === true,
    productNews: record.productNews === true,
  };
}

function toPreferences(record: StoredPreferences): UserPreferencesRecord {
  return {
    userId: record.userId,
    theme: record.theme as UserTheme,
    language: record.language,
    fiatCurrency: record.fiatCurrency,
    saveConversations: record.saveConversations,
    analyticsOptIn: record.analyticsOptIn,
    notifications: mapNotifications(record.notifications),
    updatedAt: record.updatedAt,
  };
}

function updateData(
  updates: UpdateUserPreferencesInput,
): Prisma.UserPreferenceUncheckedUpdateInput {
  const data: Prisma.UserPreferenceUncheckedUpdateInput = {};
  if (updates.theme !== undefined) data.theme = updates.theme;
  if (updates.language !== undefined) data.language = updates.language;
  if (updates.fiatCurrency !== undefined) data.fiatCurrency = updates.fiatCurrency;
  if (updates.saveConversations !== undefined) {
    data.saveConversations = updates.saveConversations;
  }
  if (updates.analyticsOptIn !== undefined) data.analyticsOptIn = updates.analyticsOptIn;
  if (updates.notifications !== undefined) {
    data.notifications =
      updates.notifications === null
        ? Prisma.DbNull
        : (updates.notifications as unknown as Prisma.InputJsonValue);
  }
  return data;
}

export function createPrismaUserPreferencesRepository(
  client: PrismaClient,
): UserPreferencesRepository {
  return {
    async findByUserId(userId: string): Promise<UserPreferencesRecord> {
      // A missing row is not created on read. The approved defaults are returned.
      const record = await client.userPreference.findUnique({ where: { userId } });
      if (record === null) {
        return { userId, ...DEFAULT_USER_PREFERENCES, updatedAt: null };
      }
      return toPreferences(record);
    },

    async upsert(
      userId: string,
      updates: UpdateUserPreferencesInput,
      now: Date,
    ): Promise<UserPreferencesRecord> {
      const create: Prisma.UserPreferenceUncheckedCreateInput = {
        userId,
        theme: updates.theme ?? DEFAULT_USER_PREFERENCES.theme,
        language: updates.language ?? DEFAULT_USER_PREFERENCES.language,
        fiatCurrency:
          updates.fiatCurrency === undefined
            ? DEFAULT_USER_PREFERENCES.fiatCurrency
            : updates.fiatCurrency,
        saveConversations: updates.saveConversations ?? DEFAULT_USER_PREFERENCES.saveConversations,
        analyticsOptIn: updates.analyticsOptIn ?? DEFAULT_USER_PREFERENCES.analyticsOptIn,
        notifications:
          updates.notifications === undefined || updates.notifications === null
            ? Prisma.DbNull
            : (updates.notifications as unknown as Prisma.InputJsonValue),
        updatedAt: now,
      };
      const update: Prisma.UserPreferenceUncheckedUpdateInput = {
        ...updateData(updates),
        updatedAt: now,
      };
      const record = await client.userPreference.upsert({
        where: { userId },
        create,
        update,
      });
      return toPreferences(record);
    },
  };
}
