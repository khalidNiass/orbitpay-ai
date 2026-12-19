import type { Logger } from 'pino';
import type { AppConfig } from '../../config/env.ts';
import { AppError, apiError } from '../../lib/errors.ts';
import type { AuthenticatedSession } from '../auth/service.ts';
import { isValidStellarPublicKey } from '../auth/signature.ts';
import { normalizeAmount } from '../payments/money.ts';
import type { PaymentRepository } from '../payments/types.ts';
import { resolvePaymentAssetAllowlist } from '../stellar/config.ts';
import type { HorizonClient } from '../stellar/horizon.ts';
import type { UserPreferencesRepository } from '../users/preferences-types.ts';
import { buildConversationTitle } from './conversation-title.ts';
import type { AiConversationRepository, AiEphemeralHistoryMessage } from './conversation-types.ts';
import { AI_MESSAGE_LIMIT_MAX } from './conversation-types.ts';
import { boundEphemeralHistory } from './memory-repository.ts';
import { AI_SYSTEM_PROMPT_VERSION, buildSystemPrompt, buildUserPrompt } from './prompt.ts';
import { generateValidatedOutput, createProviderRegistry } from './providers/registry.ts';
import { checkResponseGuard } from './response-guard.ts';
import {
  AI_MAX_HISTORY_MESSAGES,
  AiApiResponseSchema,
  AiModelOutputSchema,
  validateModelOutputSemantics,
} from './schemas.ts';
import type {
  AiApiResponse,
  AiMessageRequest,
  AiModelOutput,
  MissingField,
  PaymentCard,
} from './schemas.ts';
import { screenSecretsForLeaks } from './secret-screen.ts';
import { createAiToolExecutor } from './tool-executor.ts';
import type { AiToolExecutor } from './tool-executor.ts';
import type { ProviderValidationResult } from './types.ts';

export interface AiRequestContext {
  readonly requestId: string;
}

export interface AiService {
  handleMessage(
    auth: AuthenticatedSession,
    input: AiMessageRequest,
    context: AiRequestContext,
  ): Promise<AiApiResponse>;
}

export interface AiServiceOptions {
  readonly config: Pick<
    AppConfig,
    'stellarNetwork' | 'paymentsEnabled' | 'paymentAssetAllowlist' | 'usdcIssuer' | 'ai'
  >;
  readonly repository: PaymentRepository;
  readonly horizon: HorizonClient;
  readonly conversationRepository: AiConversationRepository;
  readonly preferencesRepository: UserPreferencesRepository;
  readonly logger?: Logger;
  readonly fetchImpl?: typeof fetch;
  readonly now?: () => Date;
}

const SECRET_REFUSAL_REPLY =
  "I can't process messages that contain private keys, recovery phrases, passwords, or other secrets. Please remove the secret and try again.";
const SECRET_SAFETY_NOTICE =
  'Never share private keys, recovery phrases, passwords or API keys. OrbitPay will never ask for them.';
const UNAVAILABLE_MESSAGE = 'The AI assistant is temporarily unavailable. Please try again later.';
const DATABASE_UNAVAILABLE_MESSAGE =
  'Conversation history is temporarily unavailable. Please try again later.';
const CONVERSATION_NOT_FOUND_MESSAGE = 'Conversation was not found.';
const OUT_OF_SCOPE_PATTERN =
  /\b(?:swap|swaps|exchange|trade|buy|sell|invest|investment|price prediction|other asset|bitcoin|ethereum|btc|eth)\b/iu;
const POLICY_CONFLICT_PATTERN =
  /\b(?:sign|submit|broadcast|verify|skip (?:the )?review|without (?:review|approval)|authorize|approve for me|change (?:my )?(?:spending )?limit|update (?:my )?(?:spending )?limit|increase (?:my )?(?:spending )?limit|create (?:a )?contact|delete (?:my )?contact|update (?:my )?preferences)\b/iu;

function uniqueMissing(fields: readonly MissingField[]): MissingField[] {
  const result: MissingField[] = [];
  for (const field of fields) {
    if (!result.includes(field)) result.push(field);
  }
  return result;
}

function inferMissingFields(question: string): MissingField[] {
  const lower = question.toLowerCase();
  const inferred: MissingField[] = [];
  if (/\b(asset|xlm|usdc|which token|currency)\b/u.test(lower)) inferred.push('ASSET');
  if (/\b(amount|how much|quantity|value)\b/u.test(lower)) inferred.push('AMOUNT');
  if (/\b(contact|which recipient|who|disambiguat)\b/u.test(lower)) {
    inferred.push('CONTACT_DISAMBIGUATION');
  }
  if (/\b(address|recipient|destination|public key|where)\b/u.test(lower)) {
    inferred.push('RECIPIENT');
  }
  return inferred.length > 0 ? uniqueMissing(inferred) : ['RECIPIENT'];
}

function clarificationQuestionForMissing(missing: readonly MissingField[]): string {
  const parts: string[] = [];
  if (missing.includes('RECIPIENT')) {
    parts.push('Which Stellar public address should I use for the recipient?');
  }
  if (missing.includes('CONTACT_DISAMBIGUATION')) {
    parts.push('Which recipient do you mean? Please share the Stellar address.');
  }
  if (missing.includes('AMOUNT')) parts.push('What amount should I send?');
  if (missing.includes('ASSET')) parts.push('Which asset should I use — XLM or USDC?');
  return parts.join(' ').slice(0, 500) || 'Please provide the missing payment details.';
}

function messageContent(reply: string, createdAt: string) {
  return { id: null, role: 'ASSISTANT' as const, content: reply, createdAt };
}

function validateTransport(response: unknown): AiApiResponse | null {
  const parsed = AiApiResponseSchema.safeParse(response);
  return parsed.success ? parsed.data : null;
}

function safeTransportIssues(response: unknown): string[] {
  const parsed = AiApiResponseSchema.safeParse(response);
  if (parsed.success) return [];
  return parsed.error.issues.slice(0, 12).map((issue) => {
    const path = issue.path.map((part) => String(part)).join('.') || 'root';
    return `${path}:${issue.code}`;
  });
}

export function createAiService(options: AiServiceOptions): AiService {
  const { config, repository, horizon, logger, conversationRepository, preferencesRepository } =
    options;
  const now = options.now ?? (() => new Date());
  const allowlist = resolvePaymentAssetAllowlist(config);
  const registry = createProviderRegistry(
    config.ai,
    options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl },
  );
  const executor: AiToolExecutor = createAiToolExecutor({
    config,
    repository,
    horizon,
    now,
  });

  // Database failures never expose raw errors. Validation and not-found errors
  // keep their own status codes.
  async function databaseCall<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw apiError('DATABASE_UNAVAILABLE', DATABASE_UNAVAILABLE_MESSAGE);
    }
  }

  async function loadServerHistory(
    userId: string,
    conversationId: string,
  ): Promise<readonly AiEphemeralHistoryMessage[]> {
    const firstPage = await databaseCall(() =>
      conversationRepository.listMessages(userId, conversationId, {
        page: 1,
        limit: AI_MESSAGE_LIMIT_MAX,
      }),
    );
    let items = firstPage.items;
    if (firstPage.total > AI_MESSAGE_LIMIT_MAX) {
      // Load the final 20-message window without an unbounded query.
      const startPage = Math.max(1, Math.floor(firstPage.total / AI_MAX_HISTORY_MESSAGES));
      const tail = await databaseCall(() =>
        conversationRepository.listMessages(userId, conversationId, {
          page: startPage,
          limit: AI_MAX_HISTORY_MESSAGES,
        }),
      );
      items = tail.items;
      if (tail.hasMore) {
        const next = await databaseCall(() =>
          conversationRepository.listMessages(userId, conversationId, {
            page: startPage + 1,
            limit: AI_MAX_HISTORY_MESSAGES,
          }),
        );
        items = [...tail.items, ...next.items];
      }
    }
    return items
      .filter((message) => message.role === 'USER' || message.role === 'ASSISTANT')
      .map((message) => ({ role: message.role, content: message.content }))
      .slice(-AI_MAX_HISTORY_MESSAGES);
  }

  function assetIssuerFor(assetCode: 'XLM' | 'USDC' | null): string | null {
    if (assetCode === null) return null;
    const asset = allowlist.assets.find((entry) => entry.code === assetCode);
    return asset === undefined ? null : asset.issuer;
  }

  function buildPartialCard(
    draft: NonNullable<AiModelOutput['draft']>,
    overrideMissing: readonly MissingField[] | null,
    overrideWarnings: readonly PaymentCard['warnings'][number][] | null,
  ): { card: PaymentCard; missing: MissingField[] } {
    const contactRequested =
      draft.recipientType === 'CONTACT' || draft.contactId !== null || draft.recipientName !== null;
    const missing: MissingField[] = draft.missingFields.filter(
      (field) => field !== 'CONTACT_DISAMBIGUATION',
    );
    let recipientAddress: string | null = contactRequested ? null : draft.recipientAddress;
    if (recipientAddress !== null && !isValidStellarPublicKey(recipientAddress)) {
      recipientAddress = null;
      missing.push('RECIPIENT');
    }
    if (recipientAddress === null) {
      missing.push('RECIPIENT');
    }
    let assetCode: 'XLM' | 'USDC' | null = draft.assetCode;
    if (assetCode !== null && assetCode === 'USDC' && assetIssuerFor('USDC') === null) {
      assetCode = null;
      missing.push('ASSET');
    }
    if (assetCode === null) missing.push('ASSET');
    let amount: string | null = null;
    if (draft.amount !== null) {
      amount = normalizeAmount(draft.amount);
      if (amount === null) missing.push('AMOUNT');
    } else {
      missing.push('AMOUNT');
    }
    let memo: string | null = draft.memo;
    if (memo !== null && Buffer.byteLength(memo, 'utf8') > 28) memo = null;
    const finalMissing = uniqueMissing(overrideMissing ?? missing);
    const card: PaymentCard = {
      recipientType: contactRequested ? null : draft.recipientType === 'ADDRESS' ? 'ADDRESS' : null,
      recipientAddress,
      contactId: null,
      recipientName: null,
      assetCode,
      assetIssuer: assetIssuerFor(assetCode),
      amount,
      memo,
      missingFields: finalMissing,
      warnings: overrideWarnings === null ? [] : [...overrideWarnings],
    };
    return { card, missing: finalMissing };
  }

  function secretRefusal(context: AiRequestContext): AiApiResponse {
    const createdAt = now().toISOString();
    const response: AiApiResponse = {
      conversationId: null,
      message: messageContent(SECRET_REFUSAL_REPLY, createdAt),
      result: {
        type: 'REFUSAL',
        status: 'REFUSED',
        reasonCode: 'SECRET_INPUT',
        safetyNotice: SECRET_SAFETY_NOTICE,
      },
    };
    logger?.warn(
      {
        event: 'AI_SECRET_BLOCKED',
        requestId: context.requestId,
        outcome: 'SECRET_INPUT',
      },
      'AI message blocked by secret screening',
    );
    const validated = validateTransport(response);
    if (validated === null) {
      throw apiError('AI_UNAVAILABLE', UNAVAILABLE_MESSAGE);
    }
    return validated;
  }

  function classifyRefusal(output: AiModelOutput, userMessage: string): AiApiResponse['result'] {
    const combined = [userMessage, output.reply, output.safetyNotice ?? ''].join('\n');
    const reasonCode = POLICY_CONFLICT_PATTERN.test(combined)
      ? 'POLICY_CONFLICT'
      : OUT_OF_SCOPE_PATTERN.test(combined)
        ? 'OUT_OF_SCOPE'
        : 'SECURITY';
    return {
      type: 'REFUSAL',
      status: 'REFUSED',
      reasonCode,
      safetyNotice: output.safetyNotice,
    };
  }

  async function mapModelOutput(
    auth: AuthenticatedSession,
    input: AiMessageRequest,
    output: AiModelOutput,
    assistantCreatedAt: Date,
  ): Promise<AiApiResponse> {
    const reply = output.reply;
    const base = {
      conversationId: null,
      message: messageContent(reply, assistantCreatedAt.toISOString()),
    };

    if (output.intent === 'INFO') {
      return { ...base, result: { type: 'TEXT', text: reply } };
    }

    if (output.intent === 'REFUSAL') {
      return { ...base, result: classifyRefusal(output, input.message) };
    }

    if (output.intent === 'CLARIFICATION') {
      const question = output.clarificationQuestion as string;
      if (output.draft === null) {
        const missing = inferMissingFields(question);
        return {
          ...base,
          result: {
            type: 'CLARIFICATION',
            status: 'AWAITING_CLARIFICATION',
            clarificationQuestion: question,
            draft: null,
            missingFields: missing,
          },
        };
      }
      const built = buildPartialCard(output.draft, null, null);
      const missing = built.missing.length > 0 ? built.missing : inferMissingFields(question);
      return {
        ...base,
        result: {
          type: 'CLARIFICATION',
          status: 'AWAITING_CLARIFICATION',
          clarificationQuestion: question,
          draft: { ...built.card, missingFields: missing },
          missingFields: missing,
        },
      };
    }

    // PAYMENT_DRAFT
    const draft = output.draft;
    if (draft === null) {
      // Semantics validation prevents this path; keep a safe fallback.
      throw apiError('AI_UNAVAILABLE', UNAVAILABLE_MESSAGE);
    }
    const contactRequested =
      draft.recipientType === 'CONTACT' || draft.contactId !== null || draft.recipientName !== null;
    const derivedMissing: MissingField[] = draft.missingFields.filter(
      (field) => field !== 'CONTACT_DISAMBIGUATION',
    );
    if (contactRequested || draft.recipientAddress === null) {
      derivedMissing.push('RECIPIENT');
    }
    if (draft.assetCode === null) derivedMissing.push('ASSET');
    if (draft.amount === null) derivedMissing.push('AMOUNT');
    const complete =
      draft.recipientType === 'ADDRESS' &&
      draft.recipientAddress !== null &&
      draft.contactId === null &&
      draft.recipientName === null &&
      draft.assetCode !== null &&
      draft.amount !== null &&
      uniqueMissing(derivedMissing).length === 0;

    if (!complete) {
      const missing = uniqueMissing(derivedMissing);
      const finalMissing = missing.length > 0 ? missing : ['RECIPIENT' as const];
      const built = buildPartialCard(draft, finalMissing, null);
      return {
        ...base,
        result: {
          type: 'CLARIFICATION',
          status: 'AWAITING_CLARIFICATION',
          clarificationQuestion: contactRequested
            ? 'Contact lookup is unavailable. Enter the recipient Stellar address.'
            : clarificationQuestionForMissing(finalMissing),
          draft: { ...built.card, missingFields: finalMissing },
          missingFields: finalMissing,
        },
      };
    }

    let validation;
    try {
      validation = await executor.preparePaymentDraft(auth, {
        recipientType: draft.recipientType,
        recipientAddress: draft.recipientAddress,
        contactId: draft.contactId,
        recipientName: draft.recipientName,
        assetCode: draft.assetCode,
        amount: draft.amount,
        memo: draft.memo,
      });
    } catch {
      const built = buildPartialCard(draft, null, null);
      const missing: MissingField[] = ['AMOUNT'];
      return {
        ...base,
        result: {
          type: 'CLARIFICATION',
          status: 'AWAITING_CLARIFICATION',
          clarificationQuestion:
            "I couldn't validate the payment details right now. Please check them and try again.",
          draft: { ...built.card, missingFields: missing },
          missingFields: missing,
        },
      };
    }

    if (!validation.ok) {
      const firstError = validation.errors[0];
      const question = firstError?.message ?? 'Please check the payment details.';
      const missing = uniqueMissing(
        validation.errors.map((error) => {
          if (error.code === 'PAYMENTS_DISABLED' || error.code === 'BALANCE_UNAVAILABLE') {
            return 'RECIPIENT' as const;
          }
          return error.field === 'GENERAL' ? ('AMOUNT' as const) : error.field;
        }),
      );
      const finalMissing = missing.length > 0 ? missing : ['RECIPIENT' as const];
      const built = buildPartialCard(draft, finalMissing, validation.warnings);
      return {
        ...base,
        result: {
          type: 'CLARIFICATION',
          status: 'AWAITING_CLARIFICATION',
          clarificationQuestion: question.slice(0, 500),
          draft: { ...built.card, missingFields: finalMissing },
          missingFields: finalMissing,
        },
      };
    }

    const card: PaymentCard = {
      recipientType: validation.draft.recipientType,
      recipientAddress: validation.draft.recipientAddress,
      contactId: null,
      recipientName: null,
      assetCode: validation.draft.assetCode,
      assetIssuer: validation.draft.assetIssuer,
      amount: validation.draft.amount,
      memo: validation.draft.memo,
      missingFields: [],
      warnings: [...validation.draft.warnings],
    };
    return {
      ...base,
      result: {
        type: 'PAYMENT_DRAFT',
        status: 'DRAFT',
        draft: card,
      },
    };
  }

  return {
    async handleMessage(auth, input, context): Promise<AiApiResponse> {
      if (screenSecretsForLeaks([input.message]).detected) {
        return secretRefusal(context);
      }

      if (config.ai === undefined) {
        logger?.warn(
          { event: 'AI_UNAVAILABLE', requestId: context.requestId, reason: 'not_configured' },
          'AI assistant is not configured',
        );
        throw apiError('AI_UNAVAILABLE', UNAVAILABLE_MESSAGE);
      }

      const preferences = await databaseCall(() => preferencesRepository.findByUserId(auth.userId));
      const savingEnabled = preferences.saveConversations;
      const requestedConversationId = input.conversationId ?? null;
      let existingConversationId: string | null = null;
      let history: readonly AiEphemeralHistoryMessage[] = [];
      let newConversationTitle: string | null = null;

      if (!savingEnabled) {
        if (requestedConversationId !== null) {
          throw apiError('CONFLICT', 'Conversation history is turned off for this account.');
        }
        // Stateless mode uses bounded client-held history only.
        history = boundEphemeralHistory(input.ephemeralHistory, AI_MAX_HISTORY_MESSAGES);
        if (
          history.length > 0 &&
          screenSecretsForLeaks(history.map((entry) => entry.content)).detected
        ) {
          return secretRefusal(context);
        }
      } else if (requestedConversationId !== null) {
        const conversation = await databaseCall(() =>
          conversationRepository.findConversation(auth.userId, requestedConversationId),
        );
        if (conversation === null) {
          throw apiError('NOT_FOUND', CONVERSATION_NOT_FOUND_MESSAGE);
        }
        existingConversationId = conversation.id;
        history = await loadServerHistory(auth.userId, conversation.id);
        if (
          history.length > 0 &&
          screenSecretsForLeaks(history.map((entry) => entry.content)).detected
        ) {
          return secretRefusal(context);
        }
      } else {
        // Client ephemeralHistory is ignored when conversation saving is on.
        newConversationTitle = buildConversationTitle(input.message);
      }

      const userMessageTime = now();
      const toolContext = await executor.collectContext(auth, input.message);
      const userPrompt = buildUserPrompt({
        message: input.message,
        ephemeralHistory: history,
        toolContext,
      });

      let generation;
      try {
        generation = await generateValidatedOutput(
          registry,
          { systemPrompt: buildSystemPrompt(), userPrompt },
          (raw): ProviderValidationResult<AiModelOutput> => {
            const parsed = AiModelOutputSchema.safeParse(raw);
            if (!parsed.success) {
              return {
                ok: false,
                issues: parsed.error.issues
                  .slice(0, 12)
                  .map(
                    (issue) =>
                      `${issue.path.map((part) => String(part)).join('.') || 'root'}:${issue.code}`,
                  ),
              };
            }
            const semanticIssues = validateModelOutputSemantics(parsed.data);
            if (semanticIssues.length > 0) return { ok: false, issues: semanticIssues };
            const guardIssues = checkResponseGuard(parsed.data, {
              balances: toolContext.balances,
            });
            if (guardIssues.length > 0) return { ok: false, issues: guardIssues };
            return { ok: true, value: parsed.data };
          },
          {
            onProviderAttempt: (info) => {
              if (info.outcome === 'SUCCESS') return;
              logger?.warn(
                {
                  event:
                    info.outcome === 'PROVIDER_ERROR' ? 'AI_PROVIDER_ERROR' : 'AI_OUTPUT_INVALID',
                  requestId: context.requestId,
                  provider: info.provider,
                  model: info.model,
                  outcome: info.outcome,
                  errorCode: info.errorCode,
                  durationMs: info.durationMs,
                  repairAttempt: info.repairAttempt,
                },
                'AI provider attempt failed',
              );
            },
            onOutputRejected: (info) => {
              logger?.warn(
                {
                  event: 'AI_OUTPUT_REJECTED',
                  requestId: context.requestId,
                  provider: info.provider,
                  model: info.model,
                  issues: [...info.issues].slice(0, 12),
                },
                'AI output rejected after repair attempt',
              );
            },
          },
        );
      } catch (error) {
        logger?.warn(
          { event: 'AI_UNAVAILABLE', requestId: context.requestId, reason: 'providers_failed' },
          'AI providers unavailable or output rejected',
        );
        throw error;
      }

      const assistantMessageTime = now();
      const response = await mapModelOutput(auth, input, generation.value, assistantMessageTime);
      const validated = validateTransport(response);
      if (validated === null) {
        logger?.warn(
          {
            event: 'AI_OUTPUT_REJECTED',
            requestId: context.requestId,
            provider: generation.provider,
            model: generation.model,
            issues: safeTransportIssues(response),
          },
          'AI transport response failed validation',
        );
        throw apiError('AI_UNAVAILABLE', UNAVAILABLE_MESSAGE);
      }

      let finalResponse: AiApiResponse = validated;
      if (savingEnabled) {
        const userMessage = {
          role: 'USER' as const,
          content: input.message,
          createdAt: userMessageTime,
        };
        const assistantMessage = {
          role: 'ASSISTANT' as const,
          content: validated.message.content,
          structured: validated.result,
          createdAt: assistantMessageTime,
        };
        const pair = await databaseCall(() =>
          existingConversationId === null
            ? conversationRepository.persistMessagePair({
                userId: auth.userId,
                conversationId: null,
                title: newConversationTitle ?? buildConversationTitle(input.message),
                userMessage,
                assistantMessage,
                updatedAt: assistantMessageTime,
              })
            : conversationRepository.persistMessagePair({
                userId: auth.userId,
                conversationId: existingConversationId,
                userMessage,
                assistantMessage,
                updatedAt: assistantMessageTime,
              }),
        );
        if (pair === null) {
          throw apiError('NOT_FOUND', CONVERSATION_NOT_FOUND_MESSAGE);
        }
        const persisted = validateTransport({
          conversationId: pair.conversation.id,
          message: {
            id: pair.assistantMessage.id,
            role: 'ASSISTANT',
            content: pair.assistantMessage.content,
            createdAt: pair.assistantMessage.createdAt.toISOString(),
          },
          result: validated.result,
        });
        if (persisted === null) {
          logger?.warn(
            {
              event: 'AI_OUTPUT_REJECTED',
              requestId: context.requestId,
              provider: generation.provider,
              model: generation.model,
              issues: ['persisted_response_invalid'],
            },
            'AI persisted response failed validation',
          );
          throw apiError('AI_UNAVAILABLE', UNAVAILABLE_MESSAGE);
        }
        finalResponse = persisted;
      }

      logger?.info(
        {
          event: 'AI_MESSAGE_COMPLETED',
          requestId: context.requestId,
          provider: generation.provider,
          model: generation.model,
          repairs: generation.repairs,
          durationMs: generation.durationMs,
          resultType: finalResponse.result.type,
          saved: savingEnabled,
          promptVersion: AI_SYSTEM_PROMPT_VERSION,
        },
        'AI message completed',
      );
      return finalResponse;
    },
  };
}
