import type { AiProviderName } from '../../config/env.ts';

export const AI_TOOL_NAMES = [
  'get_wallet_info',
  'get_balances',
  'get_network_status',
  'prepare_payment_draft',
] as const;

export type AiToolName = (typeof AI_TOOL_NAMES)[number];

export interface AiProviderRequest {
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly timeoutMs: number;
}

export interface AiProviderUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface AiProviderRawResult {
  readonly text: string;
  readonly usage?: AiProviderUsage;
}

export interface AiProvider {
  readonly name: AiProviderName;
  readonly model: string;
  chat(request: AiProviderRequest): Promise<AiProviderRawResult>;
}

export type ProviderValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly string[] };
