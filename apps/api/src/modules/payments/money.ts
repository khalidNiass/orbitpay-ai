const AMOUNT_PATTERN = /^(?:0|[1-9]\d*)(?:\.\d+)?$/u;
const SCALE = 10_000_000n;
const MAX_INTEGER_DIGITS = 13;

/**
 * Parses a non-negative decimal amount with at most 7 fractional digits into
 * stroops (10^-7 units). Returns null for invalid format, too many digits or
 * values outside DECIMAL(20,7). Uses BigInt; never floating point arithmetic.
 */
export function parseStroops(value: unknown): bigint | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text === '' || !AMOUNT_PATTERN.test(text)) return null;
  const [integerPart = '', fractionPart = ''] = text.split('.');
  if (integerPart.length > MAX_INTEGER_DIGITS) return null;
  if (fractionPart.length > 7) return null;
  const padded = fractionPart.padEnd(7, '0');
  try {
    return BigInt(integerPart) * SCALE + BigInt(padded === '' ? '0' : padded);
  } catch {
    return null;
  }
}

export function formatStroops(stroops: bigint): string {
  if (stroops < 0n) throw new Error('negative amount');
  const integerPart = stroops / SCALE;
  const fractionPart = (stroops % SCALE).toString().padStart(7, '0');
  return `${integerPart.toString()}.${fractionPart}`;
}

export function normalizeAmount(value: string): string | null {
  const stroops = parseStroops(value);
  if (stroops === null || stroops <= 0n) return null;
  return formatStroops(stroops);
}

export function isValidPositiveAmount(value: unknown): value is string {
  const stroops = parseStroops(value);
  return stroops !== null && stroops > 0n;
}

export function isValidStrictAmount(value: unknown): value is string {
  return typeof value === 'string' && /^(?:0|[1-9]\d{0,12})(?:\.\d{1,7})?$/u.test(value);
}

export function utcDateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function utcDateValue(dateKey: string): Date {
  return new Date(`${dateKey}T00:00:00.000Z`);
}
