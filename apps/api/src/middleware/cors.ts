import cors from 'cors';
import type { RequestHandler } from 'express';

function isAuthPath(url: string | undefined): boolean {
  if (typeof url !== 'string') return false;
  const path = url.split('?')[0] ?? '';
  return path.startsWith('/api/v1/auth/');
}

export function createCorsMiddleware(allowedOrigin: string): RequestHandler {
  return cors((req, callback) => {
    const requestOrigin = req.headers.origin;
    const allowed = typeof requestOrigin === 'string' && requestOrigin === allowedOrigin;
    const options = {
      origin: allowed ? allowedOrigin : false,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id', 'Idempotency-Key'],
      exposedHeaders: ['X-Request-Id'],
      // Cookies are accepted only on auth endpoints and only for the exact
      // configured origin. Other routes keep non-credentialed CORS.
      ...(allowed && isAuthPath(req.url) ? { credentials: true } : {}),
      maxAge: 600,
      optionsSuccessStatus: 204,
    };
    callback(null, options);
  });
}
