import type { RequestHandler } from 'express';
import { errorEnvelope } from '../lib/errors.ts';

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json(errorEnvelope(req.requestId, 'NOT_FOUND', 'Route not found.'));
};
