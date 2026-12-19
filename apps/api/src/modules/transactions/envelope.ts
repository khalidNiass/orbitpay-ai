import { createRequire } from 'node:module';
import type { Operation, Transaction } from '@stellar/stellar-sdk';
import { TESTNET_NETWORK_PASSPHRASE } from '../stellar/config.ts';

const require = createRequire(import.meta.url);
// Load the Stellar SDK lazily so API startup and non-transaction routes stay fast.
let sdkCache: typeof import('@stellar/stellar-sdk') | null = null;
function stellarSdk(): typeof import('@stellar/stellar-sdk') {
  if (sdkCache === null) {
    sdkCache = require('@stellar/stellar-sdk') as typeof import('@stellar/stellar-sdk');
  }
  return sdkCache;
}

export interface DecodedHistoryOperation {
  readonly index: number;
  readonly type: 'payment' | 'other';
  readonly source: string | null;
  readonly destination: string | null;
  readonly assetCode: string | null;
  readonly assetIssuer: string | null;
  readonly amount: string | null;
}

export interface DecodedHistoryTransaction {
  readonly hash: string;
  readonly source: string;
  readonly feeSource: string;
  readonly memoType: 'none' | 'text' | 'other';
  readonly memo: string | null;
  readonly operations: readonly DecodedHistoryOperation[];
}

function decodeMemoTransient(tx: Transaction): {
  readonly type: 'none' | 'text' | 'other';
  readonly value: string | null;
} {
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

function decodeOperations(inner: Transaction): DecodedHistoryOperation[] {
  if (!Array.isArray(inner.operations)) return [];
  return inner.operations.map((operation, index) => {
    const raw = operation as unknown as { type?: string; source?: string };
    const source = typeof raw.source === 'string' ? raw.source : inner.source;
    if (raw.type === 'payment') {
      const payment = operation as Operation.Payment;
      const issuer =
        typeof payment.asset.issuer === 'string' && payment.asset.issuer !== ''
          ? payment.asset.issuer
          : null;
      const assetCode =
        issuer === null && payment.asset.code === 'XLM' ? 'XLM' : payment.asset.code;
      return {
        index,
        type: 'payment' as const,
        source,
        destination: String(payment.destination),
        assetCode,
        assetIssuer: assetCode === 'XLM' ? null : issuer,
        amount: String(payment.amount),
      };
    }
    return {
      index,
      type: 'other' as const,
      source,
      destination: null,
      assetCode: null,
      assetIssuer: null,
      amount: null,
    };
  });
}

/**
 * Decodes a Testnet transaction envelope returned by Horizon without signing or
 * modifying it. Supports classic transactions and fee-bump wrappers. The
 * returned outer hash must equal the hash supplied by Horizon.
 */
export function decodeHistoryTransaction(
  envelopeXdr: string,
  expectedHash: string,
): DecodedHistoryTransaction | null {
  if (typeof envelopeXdr !== 'string' || envelopeXdr.length === 0 || envelopeXdr.length > 20000) {
    return null;
  }
  const sdk = stellarSdk();
  const { TransactionBuilder, Transaction: TransactionClass, FeeBumpTransaction } = sdk;
  let parsed: unknown;
  try {
    parsed = TransactionBuilder.fromXDR(envelopeXdr, TESTNET_NETWORK_PASSPHRASE);
  } catch {
    return null;
  }

  let outerHash: string;
  let inner: Transaction | null;
  let feeSource: string;
  if (parsed instanceof TransactionClass) {
    outerHash = Buffer.from(parsed.hash()).toString('hex');
    inner = parsed;
    feeSource = parsed.source;
  } else if (parsed instanceof FeeBumpTransaction) {
    outerHash = Buffer.from(parsed.hash()).toString('hex');
    inner = parsed.innerTransaction;
    feeSource = parsed.feeSource;
  } else {
    return null;
  }
  if (outerHash !== expectedHash || inner === null || typeof inner.source !== 'string') {
    return null;
  }
  const memo = decodeMemoTransient(inner);
  return {
    hash: outerHash,
    source: inner.source,
    feeSource,
    memoType: memo.type,
    memo: memo.value,
    operations: decodeOperations(inner),
  };
}
