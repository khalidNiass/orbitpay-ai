import type { AiProviderConfig } from '../../../config/env.ts';
import type { AiProvider, AiProviderRawResult, AiProviderRequest } from '../types.ts';

const GROQ_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';

function nullable(type: 'string'): Record<string, unknown> {
  return { type: [type, 'null'] };
}

function groqResponseSchema(): Record<string, unknown> {
  const draftProperties: Record<string, unknown> = {
    recipientType: { type: ['string', 'null'], enum: ['ADDRESS', 'CONTACT', null] },
    recipientAddress: nullable('string'),
    contactId: nullable('string'),
    recipientName: nullable('string'),
    assetCode: { type: ['string', 'null'], enum: ['XLM', 'USDC', null] },
    amount: nullable('string'),
    memo: nullable('string'),
    missingFields: {
      type: 'array',
      items: {
        type: 'string',
        enum: ['RECIPIENT', 'AMOUNT', 'ASSET', 'CONTACT_DISAMBIGUATION'],
      },
    },
  };
  const draftRequired = [
    'recipientType',
    'recipientAddress',
    'contactId',
    'recipientName',
    'assetCode',
    'amount',
    'memo',
    'missingFields',
  ];
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      reply: { type: 'string', minLength: 1, maxLength: 2000 },
      intent: {
        type: 'string',
        enum: ['INFO', 'PAYMENT_DRAFT', 'CLARIFICATION', 'REFUSAL'],
      },
      draft: {
        anyOf: [
          {
            type: 'object',
            additionalProperties: false,
            properties: draftProperties,
            required: draftRequired,
          },
          { type: 'null' },
        ],
      },
      clarificationQuestion: nullable('string'),
      safetyNotice: nullable('string'),
    },
    required: ['reply', 'intent', 'draft', 'clarificationQuestion', 'safetyNotice'],
  };
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function extractGroqText(data: unknown): string | null {
  const root = recordOf(data);
  if (root === null) return null;
  const choices = root.choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const choice = recordOf(choices[0]);
  const message = recordOf(choice?.message);
  if (message === null || typeof message.content !== 'string') return null;
  return message.content;
}

function extractUsage(data: unknown): AiProviderRawResult['usage'] {
  const root = recordOf(data);
  const usage = recordOf(root?.usage);
  if (usage === null) return undefined;
  const inputTokens = usage.prompt_tokens;
  const outputTokens = usage.completion_tokens;
  if (typeof inputTokens !== 'number' || typeof outputTokens !== 'number') return undefined;
  if (!Number.isFinite(inputTokens) || !Number.isFinite(outputTokens)) return undefined;
  return { inputTokens, outputTokens };
}

/**
 * Groq adapter using direct HTTP fetch with strict JSON schema structured
 * output. The API key is sent only in the Authorization header and is never
 * logged or returned in errors.
 */
export function createGroqProvider(
  config: AiProviderConfig,
  fetchImpl: typeof fetch = fetch,
): AiProvider {
  return {
    name: 'groq',
    model: config.model,
    async chat(request: AiProviderRequest): Promise<AiProviderRawResult> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), request.timeoutMs);
      try {
        let response: Response;
        try {
          response = await fetchImpl(GROQ_ENDPOINT, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${config.apiKey}`,
            },
            body: JSON.stringify({
              model: config.model,
              messages: [
                { role: 'system', content: request.systemPrompt },
                { role: 'user', content: request.userPrompt },
              ],
              temperature: 0.1,
              max_tokens: 1200,
              response_format: {
                type: 'json_schema',
                json_schema: {
                  name: 'orbitpay_ai_output',
                  strict: true,
                  schema: groqResponseSchema(),
                },
              },
            }),
            signal: controller.signal,
          });
        } catch {
          if (controller.signal.aborted) throw new Error('provider_timeout');
          throw new Error('provider_network_error');
        }
        if (!response.ok) throw new Error(`provider_http_${response.status}`);
        let data: unknown;
        try {
          data = await response.json();
        } catch {
          if (controller.signal.aborted) throw new Error('provider_timeout');
          throw new Error('provider_invalid_response');
        }
        if (controller.signal.aborted) throw new Error('provider_timeout');
        const text = extractGroqText(data);
        if (text === null) throw new Error('provider_invalid_response');
        const usage = extractUsage(data);
        return usage === undefined ? { text } : { text, usage };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
