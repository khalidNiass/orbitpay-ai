import type { RequestHandler } from 'express';
import { requireBearerToken } from './tokens.ts';
import type { AuthService } from './service.ts';

export function createRequireAuth(authService: AuthService): RequestHandler {
  return (req, _res, next) => {
    void (async () => {
      try {
        const token = requireBearerToken(req.get('authorization'));
        const authenticated = await authService.authenticateAccessToken(token);
        req.authenticated = authenticated;
        next();
      } catch (error) {
        next(error);
      }
    })();
  };
}
