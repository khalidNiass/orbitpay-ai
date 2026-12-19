import type { ErrorRequestHandler } from 'express';
import type { Logger } from 'pino';
import { AppError, errorEnvelope } from '../lib/errors.ts';
import type { ApiErrorCode } from '../lib/errors.ts';
import { safeUrlPath } from '../lib/logger.ts';

interface ClassifiedError {
  readonly statusCode: number;
  readonly code: ApiErrorCode;
  readonly message: string;
  readonly details?: unknown;
}

function classifyError(err: unknown): ClassifiedError {
  if (err instanceof AppError) {
    return err.details === undefined
      ? { statusCode: err.statusCode, code: err.code, message: err.message }
      : {
          statusCode: err.statusCode,
          code: err.code,
          message: err.message,
          details: err.details,
        };
  }

  const parseError =
    err !== null && typeof err === 'object'
      ? (err as { type?: unknown; status?: unknown })
      : undefined;
  const type = typeof parseError?.type === 'string' ? parseError.type : undefined;
  const status = typeof parseError?.status === 'number' ? parseError.status : undefined;

  if (type === 'entity.too.large' || status === 413) {
    return {
      statusCode: 413,
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Request body is too large.',
    };
  }
  if (type === 'entity.parse.failed' || (err instanceof SyntaxError && 'body' in err)) {
    return {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: 'Request body is not valid JSON.',
    };
  }

  return {
    statusCode: 500,
    code: 'INTERNAL_ERROR',
    message: 'An unexpected error occurred.',
  };
}

export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  return (err, req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }

    const classified = classifyError(err);
    const logFields = {
      requestId: req.requestId,
      statusCode: classified.statusCode,
      code: classified.code,
      method: req.method,
      path: safeUrlPath(req.originalUrl),
      errorType: err instanceof AppError ? 'AppError' : 'UnexpectedError',
    };

    if (classified.statusCode >= 500) {
      logger.error(logFields, 'Request failed');
    } else {
      logger.warn(logFields, 'Request rejected');
    }

    res
      .status(classified.statusCode)
      .json(errorEnvelope(req.requestId, classified.code, classified.message, classified.details));
  };
}
