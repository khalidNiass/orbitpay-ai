import { z } from 'zod';

export const AI_MAX_MESSAGE_LENGTH = 2000;
export const AI_MAX_HISTORY_MESSAGES = 20;

// Stage 2 request schema. conversationId is an optional UUID or null.
// ephemeralHistory is bounded client-held context used only when conversation
// saving is disabled; it is never persisted or logged.
export const AiMessageRequestSchema = z
  .object({
    message: z.string().min(1).max(AI_MAX_MESSAGE_LENGTH),
    conversationId: z.string().uuid().nullable().optional(),
    ephemeralHistory: z
      .array(
        z
          .object({
            role: z.enum(['USER', 'ASSISTANT']),
            content: z.string().min(1).max(AI_MAX_MESSAGE_LENGTH),
          })
          .strict(),
      )
      .max(AI_MAX_HISTORY_MESSAGES)
      .optional(),
    clientContext: z
      .object({
        locale: z.literal('en').optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type AiMessageRequest = z.infer<typeof AiMessageRequestSchema>;

export const MissingFieldSchema = z.enum([
  'RECIPIENT',
  'AMOUNT',
  'ASSET',
  'CONTACT_DISAMBIGUATION',
]);
export type MissingField = z.infer<typeof MissingFieldSchema>;

// Internal model output schema (docs/09 §4). Strict: extra fields are rejected.
export const PaymentDraftSchema = z
  .object({
    recipientType: z.enum(['ADDRESS', 'CONTACT']).nullable(),
    recipientAddress: z.string().max(128).nullable(),
    contactId: z.string().max(128).nullable(),
    recipientName: z.string().max(80).nullable(),
    assetCode: z.enum(['XLM', 'USDC']).nullable(),
    amount: z
      .string()
      .regex(/^\d+(\.\d{1,7})?$/u)
      .nullable(),
    memo: z.string().max(28).nullable(),
    missingFields: z.array(MissingFieldSchema),
  })
  .strict();

export const AiModelOutputSchema = z
  .object({
    reply: z.string().min(1).max(2000),
    intent: z.enum(['INFO', 'PAYMENT_DRAFT', 'CLARIFICATION', 'REFUSAL']),
    draft: PaymentDraftSchema.nullable(),
    clarificationQuestion: z.string().max(500).nullable(),
    safetyNotice: z.string().max(300).nullable(),
  })
  .strict();

export type PaymentDraft = z.infer<typeof PaymentDraftSchema>;
export type AiModelOutput = z.infer<typeof AiModelOutputSchema>;

export const AiWarningSchema = z
  .object({
    code: z.string().min(1).max(64),
    severity: z.enum(['INFO', 'WARNING', 'DANGER']),
    message: z.string().min(1).max(200),
  })
  .strict();

export const PaymentCardSchema = z
  .object({
    // Stage 1 has no contact lookup. Transport drafts allow only ADDRESS or
    // partial cards without contact metadata.
    recipientType: z.literal('ADDRESS').nullable(),
    recipientAddress: z.string().nullable(),
    contactId: z.null(),
    recipientName: z.null(),
    assetCode: z.enum(['XLM', 'USDC']).nullable(),
    assetIssuer: z.string().nullable(),
    amount: z
      .string()
      .regex(/^\d+(\.\d{1,7})?$/u)
      .nullable(),
    memo: z.string().max(28).nullable(),
    missingFields: z.array(MissingFieldSchema),
    warnings: z.array(AiWarningSchema),
  })
  .strict();

export const AiMessageSchema = z
  .object({
    id: z.string().uuid().nullable(),
    role: z.literal('ASSISTANT'),
    content: z.string().min(1).max(4000),
    createdAt: z.string().datetime(),
  })
  .strict();

export const AiResultSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('TEXT'),
      text: z.string().min(1).max(4000),
    })
    .strict(),
  z
    .object({
      type: z.literal('PAYMENT_DRAFT'),
      status: z.literal('DRAFT'),
      draft: PaymentCardSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal('CLARIFICATION'),
      status: z.literal('AWAITING_CLARIFICATION'),
      clarificationQuestion: z.string().min(1).max(500),
      draft: PaymentCardSchema.nullable(),
      missingFields: z.array(MissingFieldSchema).min(1),
    })
    .strict(),
  z
    .object({
      type: z.literal('REFUSAL'),
      status: z.literal('REFUSED'),
      reasonCode: z.enum(['OUT_OF_SCOPE', 'POLICY_CONFLICT', 'SECRET_INPUT', 'SECURITY']),
      safetyNotice: z.string().max(300).nullable(),
    })
    .strict(),
]);

export const AiApiResponseSchema = z
  .object({
    conversationId: z.string().uuid().nullable(),
    message: AiMessageSchema,
    result: AiResultSchema,
  })
  .strict();

export type AiApiResponse = z.infer<typeof AiApiResponseSchema>;
export type AiResult = z.infer<typeof AiResultSchema>;
export type PaymentCard = z.infer<typeof PaymentCardSchema>;
export type AiWarning = z.infer<typeof AiWarningSchema>;

// Semantic output rules that are not expressed by the strict object schema.
// Returns safe field/code identifiers only (never raw model values).
export function validateModelOutputSemantics(output: AiModelOutput): string[] {
  const issues: string[] = [];
  if (output.intent === 'PAYMENT_DRAFT' && output.draft === null) {
    issues.push('draft');
  }
  if (output.intent === 'CLARIFICATION') {
    if (output.clarificationQuestion === null || output.clarificationQuestion.trim().length === 0) {
      issues.push('clarificationQuestion');
    }
  }
  if (output.clarificationQuestion !== null && output.clarificationQuestion.trim().length === 0) {
    issues.push('clarificationQuestion');
  }
  return issues;
}
