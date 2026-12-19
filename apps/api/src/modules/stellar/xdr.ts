import { createPublicKey, verify as verifySignature } from 'node:crypto';
import { createRequire } from 'node:module';
import type { Operation, Transaction } from '@stellar/stellar-sdk';
import { decodeStellarPublicKey } from '../auth/signature.ts';
import { TESTNET_NETWORK_PASSPHRASE } from './config.ts';

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const require = createRequire(import.meta.url);
// Load the Stellar SDK lazily so API startup and non-payment routes stay fast.
let sdkCache: typeof import('@stellar/stellar-sdk') | null = null;
function stellarSdk(): typeof import('@stellar/stellar-sdk') {
  if (sdkCache === null) {
    sdkCache = require('@stellar/stellar-sdk') as typeof import('@stellar/stellar-sdk');
  }
  return sdkCache;
}

export interface DecodedPaymentOperation {
  readonly destination: string;
  readonly assetCode: string;
  readonly assetIssuer: string | null;
  readonly amount: string;
}

export interface DecodedSignedTransaction {
  readonly hash: string;
  readonly source: string;
  readonly feeStroops: number;
  readonly sequence: string;
  readonly minTime: number;
  readonly maxTime: number;
  readonly memoType: 'none' | 'text' | 'other';
  readonly memo: string | null;
  readonly operations: readonly DecodedPaymentOperation[];
  readonly signerValid: boolean;
}

export type DecodeSignedTxResult =
  | { readonly ok: true; readonly transaction: DecodedSignedTransaction }
  | { readonly ok: false; readonly reason: string };

function decodeMemo(tx: Transaction): { type: 'none' | 'text' | 'other'; value: string | null } {
  const { Memo } = stellarSdk();
  if (tx.memo.type === Memo.none().type) return { type: 'none', value: null };
  if (tx.memo.type === Memo.text('x').type) {
    const raw = tx.memo.value;
    if (raw instanceof Uint8Array || Buffer.isBuffer(raw)) {
      return { type: 'text', value: Buffer.from(raw).toString('utf8') };
    }
    if (typeof raw === 'string') return { type: 'text', value: raw };
  }
  return { type: 'other', value: null };
}

function verifySigner(tx: Transaction, sourceAddress: string): boolean {
  const rawPublicKey = decodeStellarPublicKey(sourceAddress);
  if (rawPublicKey === null) return false;
  if (!Array.isArray(tx.signatures) || tx.signatures.length === 0) return false;
  const key = createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, rawPublicKey]),
    format: 'der',
    type: 'spki',
  });
  const hash = Buffer.from(tx.hash());
  for (const decorated of tx.signatures) {
    try {
      const signature = Buffer.from(decorated.signature.value);
      if (signature.length !== 64) continue;
      if (verifySignature(null, hash, key, signature)) return true;
    } catch {
      // Ignore malformed signature entries; another signature may still be valid.
    }
  }
  return false;
}

/**
 * Decodes a signed Stellar transaction without signing or modifying it.
 * Only classic single-payment transactions on Testnet are accepted.
 */
export function decodeSignedPaymentTransaction(
  signedXdr: string,
  expectedSource: string,
): DecodeSignedTxResult {
  if (typeof signedXdr !== 'string' || signedXdr.length === 0 || signedXdr.length > 20000) {
    return { ok: false, reason: 'invalid_xdr' };
  }
  const { Transaction, TransactionBuilder } = stellarSdk();
  let parsed: Transaction | unknown;
  try {
    parsed = TransactionBuilder.fromXDR(signedXdr, TESTNET_NETWORK_PASSPHRASE);
  } catch {
    return { ok: false, reason: 'invalid_xdr_or_network' };
  }
  if (!(parsed instanceof Transaction)) {
    return { ok: false, reason: 'unsupported_envelope' };
  }
  const tx = parsed;
  if (typeof tx.source !== 'string' || tx.source !== expectedSource) {
    return { ok: false, reason: 'source_mismatch' };
  }
  if (!Array.isArray(tx.operations) || tx.operations.length !== 1) {
    return { ok: false, reason: 'operation_count' };
  }
  const operation = tx.operations[0];
  if (operation === undefined || operation.type !== 'payment') {
    return { ok: false, reason: 'operation_type' };
  }
  const payment = operation as Operation.Payment;
  const assetCode = payment.asset.code === 'XLM' ? 'XLM' : payment.asset.code;
  const assetIssuer = payment.asset.issuer === undefined ? null : payment.asset.issuer;
  const amount = String(payment.amount);
  const destination = String(payment.destination);
  const feeStroops = Number(tx.fee);
  const timeBounds = tx.timeBounds;
  const minTime = timeBounds ? Number(timeBounds.minTime) : 0;
  const maxTime = timeBounds ? Number(timeBounds.maxTime) : 0;
  const memo = decodeMemo(tx);

  return {
    ok: true,
    transaction: {
      hash: Buffer.from(tx.hash()).toString('hex'),
      source: tx.source,
      feeStroops: Number.isInteger(feeStroops) ? feeStroops : -1,
      sequence: String(tx.sequence),
      minTime: Number.isFinite(minTime) ? minTime : 0,
      maxTime: Number.isFinite(maxTime) ? maxTime : 0,
      memoType: memo.type,
      memo: memo.value,
      operations: [{ destination, assetCode, assetIssuer, amount }],
      signerValid: verifySigner(tx, expectedSource),
    },
  };
}
