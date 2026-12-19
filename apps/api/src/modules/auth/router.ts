import { createHash } from 'node:crypto';
import { Router } from 'express';
import type { Request, RequestHandler } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../../config/env.ts';
import { apiError } from '../../lib/errors.ts';
import { createRateLimitMiddleware } from '../../lib/rate-limit.ts';
import type { RateLimitStore } from '../../lib/rate-limit.ts';
import { validateRequestBody } from '../../lib/validation.ts';
import type { AuthService } from './service.ts';
import { requireBearerToken } from './tokens.ts';

export const REFRESH_COOKIE_NAME = 'orbit_refresh';
export const REFRESH_COOKIE_PATH = '/api/v1/auth';

export interface AuthRouterOptions {
  readonly config: Pick<
    AppConfig,
    'appOrigin' | 'nodeEnv' | 'jwtAccessSecret' | 'jwtRefreshSecret' | 'stellarNetwork'
  >;
  readonly service: AuthService;
  readonly rateLimitStore: RateLimitStore | null;
}

const challengeBodySchema = z
  .object({
    publicKey: z.string().min(1).max(128),
    network: z.enum(['testnet', 'mainnet']),
    purpose: z.literal('LOGIN').optional(),
  })
  .strict();

const verifyBodySchema = z
  .object({
    challengeId: z.string().uuid(),
    publicKey: z.string().min(1).max(128),
    network: z.enum(['testnet', 'mainnet']),
    purpose: z.literal('LOGIN').optional(),
    signedMessage: z.string().min(1).max(1024),
  })
  .strict();

function hashRateIdentifier(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 256) return 'invalid';
  return createHash('sha256').update(value, 'utf8').digest('hex').slice(0, 32);
}

function walletRateIdentifier(req: Request): string {
  const body: unknown = req.body;
  if (body !== null && typeof body === 'object' && !Array.isArray(body)) {
    return hashRateIdentifier((body as { publicKey?: unknown }).publicKey);
  }
  return 'invalid';
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (typeof header !== 'string' || header === '') return result;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name !== '' && value !== '') result[name] = value;
  }
  return result;
}

export function serializeRefreshCookie(
  value: string,
  maxAgeSeconds: number,
  _nodeEnv: AppConfig['nodeEnv'],
): string {
  // Secure is always set. Browsers treat localhost as a secure context for
  // local development; production deployment requires HTTPS and same-site hosts.
  void _nodeEnv;
  return [
    `${REFRESH_COOKIE_NAME}=${value}`,
    'HttpOnly',
    'Secure',
    'SameSite=Strict',
    `Path=${REFRESH_COOKIE_PATH}`,
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ].join('; ');
}

export function clearRefreshCookie(): string {
  return [
    `${REFRESH_COOKIE_NAME}=`,
    'HttpOnly',
    'Secure',
    'SameSite=Strict',
    `Path=${REFRESH_COOKIE_PATH}`,
    'Max-Age=0',
  ].join('; ');
}

export function createAuthRouter(options: AuthRouterOptions): Router {
  const { config, service, rateLimitStore } = options;
  const router = Router();
  const policies = {
    challengeIp: { max: 10, windowSeconds: 60, prefix: 'orbitpay:auth:challenge:ip:' },
    challengeWallet: { max: 20, windowSeconds: 3600, prefix: 'orbitpay:auth:challenge:wallet:' },
    verifyIp: { max: 10, windowSeconds: 60, prefix: 'orbitpay:auth:verify:ip:' },
    verifyWallet: { max: 5, windowSeconds: 900, prefix: 'orbitpay:auth:verify:wallet:' },
    refreshIp: { max: 30, windowSeconds: 60, prefix: 'orbitpay:auth:refresh:ip:' },
    logoutIp: { max: 30, windowSeconds: 60, prefix: 'orbitpay:auth:logout:ip:' },
  } as const;

  const requireAllowedOrigin: RequestHandler = (req, _res, next) => {
    const origin = req.get('origin');
    if (origin === undefined || origin !== config.appOrigin) {
      next(apiError('FORBIDDEN', 'Request origin is not allowed.'));
      return;
    }
    next();
  };

  const requestContext = (req: Request) => ({
    ip: req.ip,
    userAgent: req.get('user-agent'),
    requestId: req.requestId,
  });

  const challengeLimits = [
    createRateLimitMiddleware({ ...policies.challengeIp, store: rateLimitStore }),
    createRateLimitMiddleware({
      ...policies.challengeWallet,
      store: rateLimitStore,
      identifier: walletRateIdentifier,
    }),
  ];

  const verifyLimits = [
    createRateLimitMiddleware({ ...policies.verifyIp, store: rateLimitStore }),
    createRateLimitMiddleware({
      ...policies.verifyWallet,
      store: rateLimitStore,
      identifier: walletRateIdentifier,
    }),
  ];

  router.post('/challenge', ...challengeLimits, async (req, res) => {
    const body = validateRequestBody(challengeBodySchema, req);
    const challenge = await service.createChallenge(body, requestContext(req));
    res.status(200).json(challenge);
  });

  router.post('/verify', ...verifyLimits, async (req, res) => {
    const body = validateRequestBody(verifyBodySchema, req);
    const result = await service.verifyChallenge(body, requestContext(req));
    res.setHeader(
      'Set-Cookie',
      serializeRefreshCookie(result.refreshToken, result.refreshMaxAgeSeconds, config.nodeEnv),
    );
    res.status(200).json(result.response);
  });

  router.post(
    '/refresh',
    createRateLimitMiddleware({ ...policies.refreshIp, store: rateLimitStore }),
    requireAllowedOrigin,
    async (req, res) => {
      const cookies = parseCookies(req.headers.cookie);
      const refreshToken = cookies[REFRESH_COOKIE_NAME];
      if (typeof refreshToken !== 'string' || refreshToken === '') {
        res.setHeader('Set-Cookie', clearRefreshCookie());
        throw apiError('UNAUTHENTICATED', 'Authentication is required.');
      }
      try {
        const result = await service.refreshSession(refreshToken, requestContext(req));
        res.setHeader(
          'Set-Cookie',
          serializeRefreshCookie(result.refreshToken, result.refreshMaxAgeSeconds, config.nodeEnv),
        );
        res.status(200).json(result.response);
      } catch (error) {
        res.setHeader('Set-Cookie', clearRefreshCookie());
        throw error;
      }
    },
  );

  router.post(
    '/logout',
    createRateLimitMiddleware({ ...policies.logoutIp, store: rateLimitStore }),
    requireAllowedOrigin,
    async (req, res) => {
      const cookies = parseCookies(req.headers.cookie);
      const refreshToken = cookies[REFRESH_COOKIE_NAME];
      const authorization = req.get('authorization');
      let accessToken: string | undefined;
      if (typeof authorization === 'string' && /^Bearer /u.test(authorization.trim())) {
        try {
          accessToken = requireBearerToken(authorization);
        } catch {
          accessToken = undefined;
        }
      }
      await service.logout({ refreshToken, accessToken }, requestContext(req));
      res.setHeader('Set-Cookie', clearRefreshCookie());
      res.status(204).end();
    },
  );

  router.get('/sessions', async (req, res) => {
    const accessToken = requireBearerToken(req.get('authorization'));
    const authenticated = await service.authenticateAccessToken(accessToken);
    const sessions = await service.listSessions(authenticated);
    res.status(200).json({ data: sessions });
  });

  return router;
}
