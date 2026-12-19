import type { Request, RequestHandler } from 'express';
import type { Redis } from 'ioredis';
import { apiError, errorEnvelope } from './errors.ts';
import type { ApiErrorCode } from './errors.ts';

export interface RateLimitStore {
  increment(key: string, windowSeconds: number): Promise<{ count: number; ttlSeconds: number }>;
}

export interface RateLimitPolicy {
  readonly max: number;
  readonly windowSeconds: number;
}

export interface RateLimitResult {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterSeconds: number;
}

export interface RateLimitMiddlewareOptions extends RateLimitPolicy {
  readonly store: RateLimitStore | null;
  readonly prefix?: string;
  readonly code?: ApiErrorCode;
  readonly identifier?: (req: Request) => string;
  readonly message?: string;
  readonly retryAfterSeconds?: (req: Request) => number;
}

const INCREMENT_SCRIPT = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('TTL', KEYS[1])
if ttl < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return { current, ttl }
`;

export function createRedisRateLimitStore(redis: Redis | null): RateLimitStore | null {
  if (redis === null) return null;
  return {
    async increment(
      key: string,
      windowSeconds: number,
    ): Promise<{
      count: number;
      ttlSeconds: number;
    }> {
      const result = (await redis.eval(INCREMENT_SCRIPT, 1, key, String(windowSeconds))) as unknown;
      if (!Array.isArray(result) || result.length < 2) {
        throw new Error('invalid rate limit response');
      }
      const count = Number(result[0]);
      const ttlSeconds = Number(result[1]);
      if (!Number.isFinite(count) || !Number.isFinite(ttlSeconds)) {
        throw new Error('invalid rate limit response');
      }
      return { count, ttlSeconds };
    },
  };
}

export async function consumeRateLimit(
  store: RateLimitStore,
  key: string,
  policy: RateLimitPolicy,
): Promise<RateLimitResult> {
  const { count, ttlSeconds } = await store.increment(key, policy.windowSeconds);
  if (count > policy.max) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil(ttlSeconds)),
    };
  }
  return {
    allowed: true,
    remaining: Math.max(0, policy.max - count),
    retryAfterSeconds: 0,
  };
}

const DEFAULT_PREFIX = 'orbitpay:ratelimit:';

function defaultIdentifier(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

// Base middleware for later endpoint classes. Fails closed (503) when Redis is
// not configured or not reachable. Not mounted on public health routes.
export function createRateLimitMiddleware(options: RateLimitMiddlewareOptions): RequestHandler {
  const store = options.store;
  const prefix = options.prefix ?? DEFAULT_PREFIX;
  const identify = options.identifier ?? defaultIdentifier;
  const code = options.code ?? 'RATE_LIMITED';
  const message = options.message ?? 'Too many requests. Please try again later.';

  return (req, res, next) => {
    void (async () => {
      if (store === null) {
        res
          .status(503)
          .json(
            errorEnvelope(req.requestId, 'RATE_LIMIT_UNAVAILABLE', 'Rate limiting is unavailable.'),
          );
        return;
      }
      try {
        const key = `${prefix}${identify(req)}`;
        const result = await consumeRateLimit(store, key, options);
        res.setHeader('X-RateLimit-Limit', String(options.max));
        res.setHeader('X-RateLimit-Remaining', String(result.remaining));
        if (!result.allowed) {
          const override = options.retryAfterSeconds?.(req);
          const retryAfterSeconds =
            override !== undefined && Number.isFinite(override)
              ? Math.max(1, Math.ceil(override))
              : result.retryAfterSeconds;
          res.setHeader('Retry-After', String(retryAfterSeconds));
          res.status(429).json(errorEnvelope(req.requestId, code, message));
          return;
        }
        next();
      } catch {
        // Do not log raw errors: they can contain connection details.
        res
          .status(503)
          .json(
            errorEnvelope(req.requestId, 'RATE_LIMIT_UNAVAILABLE', 'Rate limiting is unavailable.'),
          );
      }
    })();
  };
}

export function rateLimitError(code: ApiErrorCode, message: string): Error {
  return apiError(code, message);
}
