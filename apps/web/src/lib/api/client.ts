export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'DELETE' | 'PATCH';
  body?: unknown;
  accessToken?: string | null;
  timeoutMs?: number;
  headers?: Record<string, string>;
  credentials?: RequestCredentials;
}

export type ApiResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; code: string; message: string };

interface ErrorPayload {
  error?: {
    code?: unknown;
    message?: unknown;
  };
}

const DEFAULT_TIMEOUT_MS = 15_000;

export function getApiBaseUrl(env: ImportMetaEnv = import.meta.env): string {
  const configured = typeof env.VITE_API_BASE_URL === 'string' ? env.VITE_API_BASE_URL.trim() : '';
  if (configured !== '') return configured.replace(/\/+$/u, '');
  // A production build must never call a developer machine. Without a configured
  // base URL the client stays on the deployed origin, where the API must be
  // reachable at /api/v1.
  if (env.PROD === true) return '';
  return 'http://localhost:4000';
}

function parseErrorPayload(payload: unknown): { code: string; message: string } | null {
  if (payload === null || typeof payload !== 'object') return null;
  const error = (payload as ErrorPayload).error;
  if (error === undefined || error === null || typeof error !== 'object') return null;
  if (typeof error.code !== 'string') return null;
  return {
    code: error.code,
    message: typeof error.message === 'string' ? error.message : 'Request failed.',
  };
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<ApiResult<T>> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.headers ?? {}),
  };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (typeof options.accessToken === 'string' && options.accessToken !== '') {
    headers.Authorization = `Bearer ${options.accessToken}`;
  }

  try {
    const init: RequestInit = {
      method: options.method ?? 'GET',
      headers,
      credentials: options.credentials ?? 'include',
      signal: controller.signal,
    };
    if (options.body !== undefined) init.body = JSON.stringify(options.body);
    const response = await fetch(`${getApiBaseUrl()}${path}`, init);

    let payload: unknown;
    if (response.status !== 204) {
      const text = await response.text();
      if (text !== '') {
        try {
          payload = JSON.parse(text);
        } catch {
          if (response.ok) {
            return {
              ok: false,
              status: response.status,
              code: 'INVALID_RESPONSE',
              message: 'The server returned an invalid response.',
            };
          }
        }
      }
    }

    if (!response.ok) {
      const error = parseErrorPayload(payload);
      return {
        ok: false,
        status: response.status,
        code: error?.code ?? `HTTP_${response.status}`,
        message: error?.message ?? 'Request failed.',
      };
    }

    return { ok: true, status: response.status, data: payload as T };
  } catch {
    return {
      ok: false,
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'Could not reach the OrbitPay AI API.',
    };
  } finally {
    clearTimeout(timeout);
  }
}
