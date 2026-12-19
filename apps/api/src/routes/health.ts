import { Router } from 'express';
import { API_VERSION } from '../version.ts';
import { failClosedReadiness } from '../lib/readiness.ts';
import type { DatabaseStatus, ReadinessChecks, RedisStatus } from '../lib/readiness.ts';

async function safeDatabaseCheck(checks: ReadinessChecks): Promise<DatabaseStatus> {
  try {
    return await checks.checkDatabase();
  } catch {
    return 'unavailable';
  }
}

async function safeRedisCheck(checks: ReadinessChecks): Promise<RedisStatus> {
  try {
    return await checks.checkRedis();
  } catch {
    return 'unavailable';
  }
}

export function createHealthRouter(checks: ReadinessChecks = failClosedReadiness): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      version: API_VERSION,
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/ready', (_req, res, next) => {
    void Promise.all([safeDatabaseCheck(checks), safeRedisCheck(checks)])
      .then(([database, redis]) => {
        const ready = database === 'ok' && redis === 'ok';
        res.status(ready ? 200 : 503).json({
          status: ready ? 'ready' : 'not_ready',
          version: API_VERSION,
          timestamp: new Date().toISOString(),
          checks: {
            configuration: 'ok',
            database,
            redis,
          },
          notes: ready ? [] : ['One or more required dependencies are unavailable.'],
        });
      })
      .catch(next);
  });

  return router;
}
