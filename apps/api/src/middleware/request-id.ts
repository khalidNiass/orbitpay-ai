import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/u;

export function isValidRequestId(value: string): boolean {
  return REQUEST_ID_PATTERN.test(value);
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.get('x-request-id');
  const requestId =
    incoming !== undefined && isValidRequestId(incoming) ? incoming : `req_${randomUUID()}`;
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}
