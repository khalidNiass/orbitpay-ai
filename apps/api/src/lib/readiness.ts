export type DatabaseStatus = 'ok' | 'unavailable';
export type RedisStatus = 'ok' | 'unavailable' | 'not_configured';

export interface ReadinessChecks {
  checkDatabase(): Promise<DatabaseStatus>;
  checkRedis(): Promise<RedisStatus>;
}

// Fail-closed default: without injected checks, readiness never claims a dependency is up.
export const failClosedReadiness: ReadinessChecks = {
  async checkDatabase() {
    return 'unavailable';
  },
  async checkRedis() {
    return 'not_configured';
  },
};

function withTimeout<T>(promise: PromiseLike<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('timeout'));
    }, timeoutMs);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error('failure'));
      },
    );
  });
}

export { withTimeout };
