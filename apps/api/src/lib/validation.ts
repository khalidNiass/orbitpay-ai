import type { z } from 'zod';
import { apiError } from './errors.ts';

export interface ValidationIssue {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

const SAFE_MESSAGES: Record<string, string> = {
  invalid_type: 'Invalid type.',
  invalid_value: 'Invalid value.',
  too_big: 'Value is too large.',
  too_small: 'Value is too small.',
  invalid_format: 'Invalid format.',
  unrecognized_keys: 'Unknown fields are not allowed.',
  custom: 'Invalid value.',
};

function safeIssueMessage(code: string): string {
  return SAFE_MESSAGES[code] ?? 'Invalid value.';
}

// Converts Zod issues to safe details. Raw input values are never included.
export function formatValidationIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map((part) => String(part)).join('.'),
    code: issue.code,
    message: safeIssueMessage(issue.code),
  }));
}

export function parseWithSchema<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw apiError('VALIDATION_ERROR', 'Request validation failed.', {
      issues: formatValidationIssues(result.error),
    });
  }
  return result.data;
}

export function validateRequestBody<T>(schema: z.ZodType<T>, req: { readonly body?: unknown }): T {
  return parseWithSchema(schema, req.body);
}

export function validateRequestQuery<T>(
  schema: z.ZodType<T>,
  req: { readonly query?: unknown },
): T {
  return parseWithSchema(schema, req.query);
}

export function validateRequestParams<T>(
  schema: z.ZodType<T>,
  req: { readonly params?: unknown },
): T {
  return parseWithSchema(schema, req.params);
}
