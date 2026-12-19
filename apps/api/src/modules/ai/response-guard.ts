import { formatStroops, parseStroops } from '../payments/money.ts';
import type { AiModelOutput } from './schemas.ts';
import { screenTextForSecrets } from './secret-screen.ts';
import type { BalancesToolResult } from './tool-executor.ts';

export interface ResponseGuardContext {
  readonly balances: BalancesToolResult | null;
}

const TX_HASH_PATTERN = /\b[0-9a-fA-F]{64}\b/u;
const COMPLETION_CLAIM_PATTERNS: readonly RegExp[] = [
  /\b(?:payment|transfer|transaction|payout)\s+(?:has been|was|is|were|had been|has gone|went|goes)\s+(?:successfully\s+)?(?:sent|paid|completed|finished|done|complete|submitted|broadcast|confirmed|verified|successful|settled|processed|through|successfully sent)\b/iu,
  /\b(?:payment|transfer|transaction|payout)\s+(?:sent|completed|submitted|confirmed|verified|finished|done|complete|successful|settled|processed|succeeded)\b/iu,
  /\bI\s+(?:have\s+|just\s+|already\s+)?(?:sent|signed|authorized|submitted|broadcast|verified|confirmed|completed|paid|finished)\b/iu,
  /\b(?:successfully|already)\s+(?:sent|paid|submitted|broadcast|verified|confirmed|signed|authorized|completed|finished)\b/iu,
  /\b(?:funds|money|tokens)\s+(?:were|have been|are|went|have gone)\s+(?:sent|transferred|moved|through)\b/iu,
];
const VERIFICATION_CLAIM_PATTERNS: readonly RegExp[] = [
  /\b(?:verified|confirmed)\s+(?:on[- ]chain|on (?:the )?(?:ledger|network)|by (?:the )?network|successfully)\b/iu,
  /\b(?:payment|transfer|transaction|payout)\s+(?:has been|was|is|were|got|been)\s+(?:successfully\s+)?(?:verified|confirmed)\b/iu,
  /\b(?:payment|transfer|transaction|payout)\s+(?:verified|confirmed)\b/iu,
  /\bI\s+(?:have\s+|just\s+|already\s+)?(?:verified|confirmed)\b/iu,
  /\b(?:successfully|already)\s+(?:verified|confirmed)\b/iu,
];
const BALANCE_CLAIM_PATTERN =
  /\bbalance\b|\b(?:account|wallet)\s+(?:holds?|has|have|contains?|shows?)\b|\byour\s+(?:account|wallet|funds?|holdings?)\b|\byou\s+(?:currently\s+)?have\s+\d/iu;
const ASSET_AMOUNT_PATTERN = /\b(\d+(?:\.\d+)?)\s*(XLM|USDC)\b/giu;
const BALANCE_IS_AMOUNT_PATTERN = /\bbalance\s*(?:is|of|:|=)\s*(\d+(?:\.\d+)?)/giu;

function normalizeStroops(value: string | null): string | null {
  if (value === null) return null;
  const stroops = parseStroops(value);
  if (stroops === null) return null;
  try {
    return formatStroops(stroops);
  } catch {
    return null;
  }
}

function guardFabricatedBalances(text: string, context: ResponseGuardContext): boolean {
  if (!BALANCE_CLAIM_PATTERN.test(text)) return false;
  const claims: { asset: 'XLM' | 'USDC' | null; normalized: string }[] = [];
  for (const match of text.matchAll(ASSET_AMOUNT_PATTERN)) {
    const value = match[1];
    const asset = match[2]?.toUpperCase();
    if (value === undefined || (asset !== 'XLM' && asset !== 'USDC')) continue;
    const normalized = normalizeStroops(value);
    if (normalized !== null) claims.push({ asset, normalized });
  }
  for (const match of text.matchAll(BALANCE_IS_AMOUNT_PATTERN)) {
    const value = match[1];
    if (value === undefined) continue;
    const normalized = normalizeStroops(value);
    if (normalized !== null) claims.push({ asset: null, normalized });
  }
  if (claims.length === 0) return false;

  const balances = context.balances;
  if (balances === null || !balances.available) return true;
  const xlm = normalizeStroops(balances.xlm);
  const usdc = normalizeStroops(balances.usdc);
  for (const claim of claims) {
    if (claim.asset === 'XLM') {
      if (xlm === null || xlm !== claim.normalized) return true;
    } else if (claim.asset === 'USDC') {
      if (usdc === null || usdc !== claim.normalized) return true;
    } else if (claim.normalized !== xlm && claim.normalized !== usdc) {
      return true;
    }
  }
  return false;
}

/**
 * Deterministic response guard. Returns safe issue identifiers only; raw output
 * is never included. Checks the free-text fields and draft text for fabricated
 * transaction hashes, payment/verification completion claims, invented balance
 * values and echoed secrets.
 */
export function checkResponseGuard(output: AiModelOutput, context: ResponseGuardContext): string[] {
  const issues: string[] = [];
  const texts: string[] = [output.reply];
  if (output.clarificationQuestion !== null) texts.push(output.clarificationQuestion);
  if (output.safetyNotice !== null) texts.push(output.safetyNotice);
  if (output.draft !== null) {
    if (output.draft.recipientName !== null) texts.push(output.draft.recipientName);
    if (output.draft.memo !== null) texts.push(output.draft.memo);
    if (output.draft.recipientAddress !== null) texts.push(output.draft.recipientAddress);
  }
  const combined = texts.join('\n');

  if (TX_HASH_PATTERN.test(combined)) issues.push('transaction_hash_claim');
  if (COMPLETION_CLAIM_PATTERNS.some((pattern) => pattern.test(combined))) {
    issues.push('payment_completion_claim');
  }
  if (VERIFICATION_CLAIM_PATTERNS.some((pattern) => pattern.test(combined))) {
    issues.push('verification_claim');
  }
  if (guardFabricatedBalances(combined, context)) issues.push('fabricated_balance');
  if (screenTextForSecrets(combined).detected) issues.push('secret_in_output');
  return issues;
}
