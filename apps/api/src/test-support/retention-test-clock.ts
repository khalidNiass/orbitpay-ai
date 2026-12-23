// Frozen clock for retention verification.
//
// The seed script and the verification worker run must agree on "now", otherwise
// the boundary rows (cutoff - 1 ms, cutoff, cutoff + 1 ms) are classified by two
// different cutoffs and the boundary check proves nothing. Both read this value.

export const DEFAULT_RETENTION_TEST_NOW = '2026-12-22T00:00:00.000Z';

export function resolveRetentionTestNow(
  env: Record<string, string | undefined> = process.env,
): Date {
  const raw = env['RETENTION_TEST_NOW'];
  const value = raw === undefined || raw === '' ? DEFAULT_RETENTION_TEST_NOW : raw;
  if (!value.endsWith('Z')) {
    throw new Error('RETENTION_TEST_NOW must be a UTC timestamp ending in Z.');
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error('RETENTION_TEST_NOW must be an ISO 8601 UTC timestamp.');
  }
  return date;
}
