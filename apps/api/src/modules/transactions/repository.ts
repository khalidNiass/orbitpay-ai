import type { PrismaClient } from '../../generated/prisma/client.ts';
import type {
  StoredPaymentIntent,
  StoredTransactionRecord,
  TransactionRepository,
} from './types.ts';

function decimalString(value: { toFixed(digits: number): string } | string | null): string | null {
  if (value === null) return null;
  if (typeof value === 'string') return value;
  return value.toFixed(7);
}

function mapRecord(record: {
  [key: string]: unknown;
  verifications?: readonly { outcome: string; verifiedAt: Date }[];
}): StoredTransactionRecord {
  const r = record;
  const verification = Array.isArray(r.verifications) ? r.verifications[0] : undefined;
  return {
    id: String(r.id),
    userId: String(r.userId),
    walletAddress: String(r.walletAddress),
    txHash: String(r.txHash),
    ledger: r.ledger === null || r.ledger === undefined ? null : Number(r.ledger),
    direction: String(r.direction),
    counterparty: r.counterparty === null ? null : String(r.counterparty),
    assetCode: String(r.assetCode),
    assetIssuer: r.assetIssuer === null ? null : String(r.assetIssuer),
    amount:
      decimalString(r.amount as { toFixed(digits: number): string } | string | null) ?? '0.0000000',
    feeAmount: decimalString(
      (r.feeAmount ?? null) as { toFixed(digits: number): string } | string | null,
    ),
    memo: r.memo === null ? null : String(r.memo),
    status: String(r.status) as StoredTransactionRecord['status'],
    source: String(r.source) as StoredTransactionRecord['source'],
    isOrbitPayAi: r.isOrbitPayAi === true,
    paymentIntentId: r.paymentIntentId === null ? null : String(r.paymentIntentId),
    operationIndex: Number(r.operationIndex ?? 0),
    occurredAt: r.occurredAt as Date,
    createdAt: r.createdAt as Date,
    verificationOutcome:
      verification === undefined
        ? null
        : (String(verification.outcome) as StoredTransactionRecord['verificationOutcome']),
    verifiedAt: verification === undefined ? null : (verification.verifiedAt as Date),
  };
}

function mapIntent(record: {
  id: string;
  userId: string;
  txHash: string | null;
  sourceAddress: string;
  recipientAddress: string;
  assetCode: string;
  assetIssuer: string | null;
  amount: { toFixed(digits: number): string } | string | null;
  feeStroops: number | null;
  status: string;
  createdAt: Date;
  submittedAt: Date | null;
  txMaxTime: Date | null;
  failureReason: string | null;
}): StoredPaymentIntent {
  return {
    id: record.id,
    userId: record.userId,
    txHash: record.txHash ?? '',
    sourceAddress: record.sourceAddress,
    recipientAddress: record.recipientAddress,
    assetCode: record.assetCode,
    assetIssuer: record.assetIssuer,
    amount: decimalString(record.amount) ?? '0.0000000',
    feeStroops: record.feeStroops,
    status: record.status,
    createdAt: record.createdAt,
    submittedAt: record.submittedAt,
    txMaxTime: record.txMaxTime,
    failureReason: record.failureReason,
  };
}

export function createPrismaTransactionRepository(client: PrismaClient): TransactionRepository {
  return {
    async listRecords(userId, walletAddress): Promise<readonly StoredTransactionRecord[]> {
      const records = await client.transactionRecord.findMany({
        where: { userId, walletAddress, network: 'TESTNET' },
        orderBy: { occurredAt: 'desc' },
        include: { verifications: { orderBy: { verifiedAt: 'desc' }, take: 1 } },
      });
      return records.map((record) => mapRecord(record as unknown as { [key: string]: unknown }));
    },

    async listPaymentIntents(userId, walletAddress): Promise<readonly StoredPaymentIntent[]> {
      const intents = await client.paymentIntent.findMany({
        where: {
          userId,
          network: 'TESTNET',
          sourceAddress: walletAddress,
          txHash: { not: null },
        },
        orderBy: { createdAt: 'desc' },
      });
      return intents.filter((intent) => intent.txHash !== null).map((intent) => mapIntent(intent));
    },

    async findRecordByOperation(
      userId,
      walletAddress,
      _network,
      txHash,
      operationIndex,
    ): Promise<StoredTransactionRecord | null> {
      const record = await client.transactionRecord.findFirst({
        where: { userId, walletAddress, network: 'TESTNET', txHash, operationIndex },
        include: { verifications: { orderBy: { verifiedAt: 'desc' }, take: 1 } },
      });
      return record === null ? null : mapRecord(record as unknown as { [key: string]: unknown });
    },

    async findPaymentIntentByTxHash(
      userId,
      walletAddress,
      _network,
      txHash,
    ): Promise<StoredPaymentIntent | null> {
      const intent = await client.paymentIntent.findFirst({
        where: { userId, network: 'TESTNET', sourceAddress: walletAddress, txHash },
      });
      return intent === null ? null : mapIntent(intent);
    },
  };
}
