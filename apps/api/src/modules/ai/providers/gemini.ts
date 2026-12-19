import type { AiProviderConfig } from '../../../config/env.ts';
import type { AiProvider, AiProviderRawResult, AiProviderRequest } from '../types.ts';

const GEMINI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/';

function geminiNullableScalar(type: 'STRING'): Record<string, unknown> {
  return { type, nullable: true };
}

function geminiResponseSchema(): Record<string, unknown> {
  const draftProperties: Record<string, unknown> = {
    recipientType: {
      type: 'STRING',
      enum: ['ADDRESS', 'CONTACT'],
      nullable: true,
    },
    recipientAddress: geminiNullableScalar('STRING'),
    contactId: geminiNullableScalar('STRING'),
    recipientName: geminiNullableScalar('STRING'),
    assetCode: { type: 'STRING', enum: ['XLM', 'USDC'], nullable: true },
    amount: geminiNullableScalar('STRING'),
    memo: geminiNullableScalar('STRING'),
    missingFields: {
      type: 'ARRAY',
      items: {
        type: 'STRING',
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
    type: 'OBJECT',
    properties: {
      reply: { type: 'STRING' },
      intent: {
        type: 'STRING',
        enum: ['INFO', 'PAYMENT_DRAFT', 'CLARIFICATION', 'REFUSAL'],
      },
      draft: {
        type: 'OBJECT',
        nullable: true,
        properties: draftProperties,
        required: draftRequired,
        propertyOrdering: draftRequired,
      },
      clarificationQuestion: geminiNullableScalar('STRING'),
      safetyNotice: geminiNullableScalar('STRING'),
    },
    required: ['reply', 'intent', 'draft', 'clarificationQuestion', 'safetyNotice'],
    propertyOrdering: ['reply', 'intent', 'draft', 'clarificationQuestion', 'safetyNotice'],
  };
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function extractGeminiText(data: unknown): string | null {
  const root = recordOf(data);
  if (root === null) return null;
  const candidates = root.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  const candidate = recordOf(candidates[0]);
  const content = recordOf(candidate?.content);
  const parts = content?.parts;
  if (!Array.isArray(parts)) return null;
  const texts: string[] = [];
  for (const part of parts) {
    const record = recordOf(part);
    if (record !== null && typeof record.text === 'string') texts.push(record.text);
  }
  if (texts.length === 0) return null;
  return texts.join('');
}

function extractUsage(data: unknown): AiProviderRawResult['usage'] {
  const root = recordOf(data);
  const metadata = recordOf(root?.usageMetadata);
  if (metadata === null) return undefined;
  const inputTokens = metadata.promptTokenCount;
  const outputTokens = metadata.candidatesTokenCount;
  if (typeof inputTokens !== 'number' || typeof outputTokens !== 'number') return undefined;
  if (!Number.isFinite(inputTokens) || !Number.isFinite(outputTokens)) return undefined;
  return { inputTokens, outputTokens };
}

/**
 * Gemini Developer API adapter using direct HTTP fetch. The API key is sent
 * only in the x-goog-api-key header and is never logged or returned in errors.
 */
export function createGeminiProvider(
  config: AiProviderConfig,
  fetchImpl: typeof fetch = fetch,
): AiProvider {
  return {
    name: 'gemini',
    model: config.model,
    async chat(request: AiProviderRequest): Promise<AiProviderRawResult> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), request.timeoutMs);
      try {
        let response: Response;
        try {
          response = await fetchImpl(
            `${GEMINI_ENDPOINT}${encodeURIComponent(config.model)}:generateContent`,
            {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                'x-goog-api-key': config.apiKey,
              },
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: request.systemPrompt }] },
                contents: [{ role: 'user', parts: [{ text: request.userPrompt }] }],
                generationConfig: {
                  responseMimeType: 'application/json',
                  responseSchema: geminiResponseSchema(),
                  temperature: 0.1,
                  maxOutputTokens: 1200,
                },
              }),
              signal: controller.signal,
            },
          );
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
        const text = extractGeminiText(data);
        if (text === null) throw new Error('provider_invalid_response');
        const usage = extractUsage(data);
        return usage === undefined ? { text } : { text, usage };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
