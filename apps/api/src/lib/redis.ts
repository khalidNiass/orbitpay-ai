import { Redis } from 'ioredis';
import type { RedisConfig } from '../config/env.ts';
import type { RedisStatus } from './readiness.ts';
import { withTimeout } from './readiness.ts';

export interface RedisService {
  readonly client: Redis | null;
  check(): Promise<RedisStatus>;
  close(): Promise<void>;
}

const noop = (): void => {};

const CONNECT_TIMEOUT_MS = 2000;
const CHECK_TIMEOUT_MS = 2000;
const CLOSE_TIMEOUT_MS = 1000;
const MAX_RECONNECT_ATTEMPTS = 3;
const RECONNECT_BASE_DELAY_MS = 200;
const RECONNECT_MAX_DELAY_MS = 1000;

export function createRedisService(config: RedisConfig | undefined): RedisService {
  if (config === undefined) {
    return {
      client: null,
      async check() {
        return 'not_configured';
      },
      async close() {
        // Nothing to close.
      },
    };
  }

  const parsed = new URL(config.url);
  const hasUrlPassword = parsed.password !== '';
  const client = new Redis(config.url, {
    // Connect during API startup so the first rate-limited request does not
    // fail while waiting for the initial TLS connection.
    lazyConnect: false,
    connectTimeout: CONNECT_TIMEOUT_MS,
    maxRetriesPerRequest: 1,
    // Queue commands while connecting/reconnecting. Genuine outages still
    // reject queued commands and rate limiting remains fail-closed.
    enableOfflineQueue: true,
    retryStrategy: (times) => {
      if (times > MAX_RECONNECT_ATTEMPTS) return null;
      return Math.min(times * RECONNECT_BASE_DELAY_MS, RECONNECT_MAX_DELAY_MS);
    },
    // Upstash TCP endpoints accept the token as the Redis password.
    ...(hasUrlPassword ? {} : { password: config.token }),
  });
  // Never log Redis errors here: they can contain endpoint or credential fragments.
  client.on('error', noop);

  return {
    client,
    async check(): Promise<RedisStatus> {
      try {
        if (client.status === 'wait' || client.status === 'end') await client.connect();
        await withTimeout(client.ping(), CHECK_TIMEOUT_MS);
        return 'ok';
      } catch {
        return 'unavailable';
      }
    },
    async close(): Promise<void> {
      if (client.status === 'end') return;
      if (client.status !== 'ready') {
        client.disconnect();
        return;
      }
      try {
        await withTimeout(client.quit(), CLOSE_TIMEOUT_MS);
      } catch {
        client.disconnect();
      }
    },
  };
}
