import 'express';
import type { AuthenticatedSession } from '../modules/auth/service.ts';

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      authenticated?: AuthenticatedSession;
    }
  }
}
