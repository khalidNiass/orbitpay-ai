import type { AiConfig } from '../../../config/env.ts';
import { DEFAULT_AI_TIMEOUT_MS } from '../../../config/env.ts';
import { apiError } from '../../../lib/errors.ts';
import { buildRepairPrompt } from '../prompt.ts';
import type { AiProvider, ProviderValidationResult } from '../types.ts';
import { createGeminiProvider } from './gemini.ts';
import { createGroqProvider } from './groq.ts';

export interface ProviderRegistry {
  readonly providers: readonly AiProvider[];
  readonly timeoutMs: number;
}

export interface RegistryOptions {
  readonly fetchImpl?: typeof fetch;
}

export interface GenerationRequest {
  readonly systemPrompt: string;
  readonly userPrompt: string;
}

export interface ProviderAttemptInfo {
  readonly provider: string;
  readonly model: string;
  readonly outcome: 'SUCCESS' | 'PROVIDER_ERROR' | 'INVALID_OUTPUT';
  readonly errorCode: string | null;
  readonly durationMs: number;
  readonly repairAttempt: boolean;
}

export interface OutputRejectedInfo {
  readonly provider: string;
  readonly model: string;
  readonly issues: readonly string[];
}

export interface GenerationCallbacks {
  readonly onProviderAttempt?: (info: ProviderAttemptInfo) => void;
  readonly onOutputRejected?: (info: OutputRejectedInfo) => void;
}

export interface GenerationSuccess<T> {
  readonly value: T;
  readonly provider: string;
  readonly model: string;
  readonly repairs: number;
  readonly durationMs: number;
}

export function createProviderRegistry(
  config: AiConfig | undefined,
  options: RegistryOptions = {},
): ProviderRegistry {
  if (config === undefined) {
    return { providers: [], timeoutMs: DEFAULT_AI_TIMEOUT_MS };
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const providers: AiProvider[] = [createGeminiProvider(config.primary, fetchImpl)];
  if (config.fallback !== undefined) {
    providers.push(createGroqProvider(config.fallback, fetchImpl));
  }
  return { providers, timeoutMs: config.timeoutMs };
}

function safeErrorCode(error: unknown): string {
  if (error instanceof Error && /^provider_[a-z0-9_]{1,40}$/u.test(error.message)) {
    return error.message;
  }
  return 'provider_error';
}

function parseJsonObject(text: string): unknown | null {
  try {
    const value = JSON.parse(text.trim()) as unknown;
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
    return value;
  } catch {
    return null;
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('provider_timeout')), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error('provider_error'));
      },
    );
  });
}

/**
 * Calls providers in order (primary, then optional approved fallback). Each
 * provider gets at most one repair attempt for invalid structured output.
 * Timeouts, HTTP/network errors and invalid output after repair move to the
 * next provider. If every provider fails, a safe AI_UNAVAILABLE error is
 * thrown; raw output and provider errors are never included.
 */
export async function generateValidatedOutput<T>(
  registry: ProviderRegistry,
  request: GenerationRequest,
  validate: (raw: unknown) => ProviderValidationResult<T>,
  callbacks: GenerationCallbacks = {},
): Promise<GenerationSuccess<T>> {
  if (registry.providers.length === 0) {
    throw apiError(
      'AI_UNAVAILABLE',
      'The AI assistant is temporarily unavailable. Please try again later.',
    );
  }
  const overallStart = Date.now();
  // Total budget allows two primary attempts plus at least one full fallback
  // attempt. Extra repair attempts on the fallback are only allowed when time
  // remains. This bounds worst-case latency without removing fallback.
  const totalBudgetMs = (registry.providers.length + 1) * registry.timeoutMs;
  const deadline = overallStart + totalBudgetMs;
  let totalRepairs = 0;

  for (let providerIndex = 0; providerIndex < registry.providers.length; providerIndex += 1) {
    const provider = registry.providers[providerIndex]!;
    const reserveForFallback =
      providerIndex < registry.providers.length - 1 ? registry.timeoutMs : 0;
    let issues: readonly string[] = [];
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) break;
      const attemptWindowMs = remainingMs - reserveForFallback;
      if (attemptWindowMs <= 0) break;
      const attemptTimeoutMs = Math.min(registry.timeoutMs, attemptWindowMs);
      const outerTimeoutMs = Math.min(registry.timeoutMs + 100, attemptWindowMs);
      const repairAttempt = attempt === 1;
      if (repairAttempt) totalRepairs += 1;
      const userPrompt = repairAttempt
        ? `${request.userPrompt}\n\n${buildRepairPrompt(issues)}`
        : request.userPrompt;
      const started = Date.now();
      let rawText: string;
      try {
        const result = await withTimeout(
          provider.chat({
            systemPrompt: request.systemPrompt,
            userPrompt,
            timeoutMs: attemptTimeoutMs,
          }),
          outerTimeoutMs,
        );
        rawText = result.text;
      } catch (error) {
        callbacks.onProviderAttempt?.({
          provider: provider.name,
          model: provider.model,
          outcome: 'PROVIDER_ERROR',
          errorCode: safeErrorCode(error),
          durationMs: Date.now() - started,
          repairAttempt,
        });
        break;
      }

      const parsed = parseJsonObject(rawText);
      const validation: ProviderValidationResult<T> =
        parsed === null ? { ok: false, issues: ['output_not_json'] } : validate(parsed);
      if (validation.ok) {
        callbacks.onProviderAttempt?.({
          provider: provider.name,
          model: provider.model,
          outcome: 'SUCCESS',
          errorCode: null,
          durationMs: Date.now() - started,
          repairAttempt,
        });
        return {
          value: validation.value,
          provider: provider.name,
          model: provider.model,
          repairs: totalRepairs,
          durationMs: Date.now() - overallStart,
        };
      }

      issues = validation.issues.length === 0 ? ['invalid_output'] : validation.issues;
      callbacks.onProviderAttempt?.({
        provider: provider.name,
        model: provider.model,
        outcome: 'INVALID_OUTPUT',
        errorCode: issues[0] ?? 'invalid_output',
        durationMs: Date.now() - started,
        repairAttempt,
      });
      if (repairAttempt) {
        callbacks.onOutputRejected?.({
          provider: provider.name,
          model: provider.model,
          issues,
        });
      }
    }
  }

  throw apiError(
    'AI_UNAVAILABLE',
    'The AI assistant is temporarily unavailable. Please try again later.',
  );
}
