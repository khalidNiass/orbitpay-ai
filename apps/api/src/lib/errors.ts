export const ERROR_STATUS = {
  VALIDATION_ERROR: 400,
  EXPORT_TOO_LARGE: 400,
  UNAUTHENTICATED: 401,
  INVALID_SIGNATURE: 401,
  SESSION_REVOKED: 401,
  WRONG_NETWORK: 400,
  INVALID_RECIPIENT: 400,
  UNSUPPORTED_ASSET: 400,
  AMOUNT_INVALID: 400,
  INSUFFICIENT_BALANCE: 400,
  LIMIT_NOT_CONFIGURED: 403,
  LIMIT_EXCEEDED: 403,
  WALLET_MISMATCH: 403,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  IDEMPOTENCY_CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  INTENT_EXPIRED: 409,
  INTENT_NOT_SIGNED: 409,
  XDR_MISMATCH: 422,
  DUPLICATE_PAYMENT: 409,
  VERIFICATION_FAILED: 422,
  UNPROCESSABLE: 422,
  RATE_LIMITED: 429,
  AI_RATE_LIMITED: 429,
  RATE_LIMIT_UNAVAILABLE: 503,
  NETWORK_UNAVAILABLE: 503,
  AI_UNAVAILABLE: 503,
  PAYMENTS_DISABLED: 503,
  DATABASE_UNAVAILABLE: 503,
  INTERNAL_ERROR: 500,
} as const;

export type ApiErrorCode = keyof typeof ERROR_STATUS;

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: ApiErrorCode;
  readonly details?: unknown;

  constructor(statusCode: number, code: ApiErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export function apiError(code: ApiErrorCode, message: string, details?: unknown): AppError {
  return new AppError(ERROR_STATUS[code], code, message, details);
}

export interface ErrorEnvelope {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly requestId: string;
    readonly details?: unknown;
  };
}

export function errorEnvelope(
  requestId: string,
  code: ApiErrorCode,
  message: string,
  details?: unknown,
): ErrorEnvelope {
  const error: {
    code: string;
    message: string;
    requestId: string;
    details?: unknown;
  } = { code, message, requestId };
  if (details !== undefined) error.details = details;
  return { error };
}
