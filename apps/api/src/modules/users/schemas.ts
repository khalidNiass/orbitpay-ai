import { z } from 'zod';

export const UserNotificationPreferencesSchema = z
  .object({
    paymentResults: z.boolean(),
    limitWarnings: z.boolean(),
    securityAlerts: z.boolean(),
    productNews: z.boolean(),
  })
  .strict();

export const UpdateUserPreferencesSchema = z
  .object({
    theme: z.enum(['LIGHT', 'DARK', 'SYSTEM']).optional(),
    language: z.literal('en').optional(),
    fiatCurrency: z.union([z.null(), z.string().regex(/^[A-Z]{3}$/u)]).optional(),
    saveConversations: z.boolean().optional(),
    analyticsOptIn: z.boolean().optional(),
    notifications: UserNotificationPreferencesSchema.nullable().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one preference field is required.',
  });

export type UpdateUserPreferencesRequest = z.infer<typeof UpdateUserPreferencesSchema>;
