import type {
  StoredPaymentIntent,
  StoredTransactionRecord,
  TransactionRepository,
} from './types.ts';

/**
 * In-memory transaction repository for deterministic API tests. It uses the
 * same wallet and user scoping rules as the Prisma repository.
 */
export function createInMemoryTransactionRepository(
  seed: {
    records?: readonly StoredTransactionRecord[];
    intents?: readonly StoredPaymentIntent[];
  } = {},
): TransactionRepository & {
  readonly records: () => readonly StoredTransactionRecord[];
  readonly intents: () => readonly StoredPaymentIntent[];
  setRecords: (records: readonly StoredTransactionRecord[]) => void;
  setIntents: (intents: readonly StoredPaymentIntent[]) => void;
} {
  let records = [...(seed.records ?? [])];
  let intents = [...(seed.intents ?? [])];

  return {
    records: () => records,
    intents: () => intents,
    setRecords(next) {
      records = [...next];
    },
    setIntents(next) {
      intents = [...next];
    },

    async listRecords(userId, walletAddress): Promise<readonly StoredTransactionRecord[]> {
      return records.filter(
        (record) => record.userId === userId && record.walletAddress === walletAddress,
      );
    },

    async listPaymentIntents(userId, walletAddress): Promise<readonly StoredPaymentIntent[]> {
      return intents.filter(
        (intent) =>
          intent.userId === userId &&
          intent.sourceAddress === walletAddress &&
          intent.txHash !== '',
      );
    },

    async findRecordByOperation(
      userId,
      walletAddress,
      _network,
      txHash,
      operationIndex,
    ): Promise<StoredTransactionRecord | null> {
      return (
        records.find(
          (record) =>
            record.userId === userId &&
            record.walletAddress === walletAddress &&
            record.txHash === txHash &&
            record.operationIndex === operationIndex,
        ) ?? null
      );
    },

    async findPaymentIntentByTxHash(
      userId,
      walletAddress,
      _network,
      txHash,
    ): Promise<StoredPaymentIntent | null> {
      return (
        intents.find(
          (intent) =>
            intent.userId === userId &&
            intent.sourceAddress === walletAddress &&
            intent.txHash === txHash,
        ) ?? null
      );
    },
  };
}
