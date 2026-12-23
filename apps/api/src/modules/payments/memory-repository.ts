import { randomUUID } from 'node:crypto';
import { formatStroops, parseStroops } from './money.ts';
import type {
  AuthorizeReserveInput,
  AuthorizeReserveResult,
  CreateIntentInput,
  CreateIntentResult,
  MarkSignedInput,
  MarkSignedResult,
  PaymentEventInput,
  PaymentIntentRecord,
  PaymentRepository,
  SpendingLimitRecord,
  SpendingUsageSnapshot,
  TransactionRecordInput,
  TransactionVerificationInput,
  TransitionInput,
} from './types.ts';

interface StoredUsage {
  used: bigint;
  reserved: bigint;
}

function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * In-memory payment repository for deterministic integration tests. Mutations
 * are serialized so concurrent authorize and create requests behave atomically.
 */
export function createInMemoryPaymentRepository(): PaymentRepository & {
  readonly intents: () => readonly PaymentIntentRecord[];
  readonly events: () => readonly PaymentEventInput[];
  readonly records: () => readonly TransactionRecordInput[];
  readonly verifications: () => readonly TransactionVerificationInput[];
  readonly usage: () => ReadonlyMap<string, { used: string; reserved: string }>;
  readonly limits: () => readonly SpendingLimitRecord[];
} {
  const intents = new Map<string, PaymentIntentRecord>();
  const eventsList: PaymentEventInput[] = [];
  const recordsList: TransactionRecordInput[] = [];
  const verificationsList: TransactionVerificationInput[] = [];
  const limits = new Map<string, SpendingLimitRecord>();
  const usage = new Map<string, StoredUsage>();
  let chain: Promise<void> = Promise.resolve();

  function exclusive<T>(operation: () => T | Promise<T>): Promise<T> {
    const run = chain.then(operation, operation);
    chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  function limitKey(userId: string, assetKey: string): string {
    return `${userId}:${assetKey}`;
  }

  function usageKey(userId: string, assetKey: string, date: Date | string): string {
    return `${userId}:${assetKey}:${typeof date === 'string' ? date : dateKey(date)}`;
  }

  function getStoredUsage(userId: string, assetKey: string, date: Date): StoredUsage {
    return usage.get(usageKey(userId, assetKey, date)) ?? { used: 0n, reserved: 0n };
  }

  function addEvent(input: PaymentEventInput): void {
    eventsList.push(input);
  }

  return {
    get intents() {
      return () => [...intents.values()];
    },
    events: () => eventsList,
    records: () => recordsList,
    verifications: () => verificationsList,
    limits: () => [...limits.values()],
    usage: () => {
      const snapshot = new Map<string, { used: string; reserved: string }>();
      for (const [key, entry] of usage) {
        snapshot.set(key, {
          used: formatStroops(entry.used),
          reserved: formatStroops(entry.reserved),
        });
      }
      return snapshot;
    },

    async findLimit(userId: string, assetKey: string): Promise<SpendingLimitRecord | null> {
      return limits.get(limitKey(userId, assetKey)) ?? null;
    },

    async ensureDefaultLimit(input): Promise<SpendingLimitRecord> {
      return exclusive(() => {
        const key = limitKey(input.userId, input.assetKey);
        const existing = limits.get(key);
        if (existing) return existing;
        const created: SpendingLimitRecord = {
          userId: input.userId,
          assetKey: input.assetKey,
          assetCode: input.assetCode,
          assetIssuer: input.assetIssuer,
          maxPerTransaction: input.maxPerTransaction,
          dailyLimit: input.dailyLimit,
        };
        limits.set(key, created);
        return created;
      });
    },

    async getUsage(
      userId: string,
      assetKey: string,
      usageDate: Date,
    ): Promise<SpendingUsageSnapshot> {
      const stored = getStoredUsage(userId, assetKey, usageDate);
      return {
        usedAmount: formatStroops(stored.used),
        reservedAmount: formatStroops(stored.reserved),
      };
    },

    async findIntentById(id: string): Promise<PaymentIntentRecord | null> {
      return intents.get(id) ?? null;
    },

    async findIntentByIdempotency(
      userId: string,
      key: string,
    ): Promise<PaymentIntentRecord | null> {
      for (const intent of intents.values()) {
        if (intent.userId === userId && intent.idempotencyKey === key) return intent;
      }
      return null;
    },

    async findIntentByTxHash(txHash: string): Promise<PaymentIntentRecord | null> {
      for (const intent of intents.values()) {
        if (intent.txHash === txHash) return intent;
      }
      return null;
    },

    async createIntent(input: CreateIntentInput): Promise<CreateIntentResult> {
      return exclusive(() => {
        for (const existing of intents.values()) {
          if (
            existing.userId === input.record.userId &&
            existing.idempotencyKey === input.record.idempotencyKey
          ) {
            return { intent: existing, created: false };
          }
        }
        intents.set(input.record.id, input.record);
        addEvent(input.event);
        return { intent: input.record, created: true };
      });
    },

    async addEvent(input: PaymentEventInput): Promise<void> {
      await exclusive(() => addEvent(input));
    },

    async authorizeAndReserve(input: AuthorizeReserveInput): Promise<AuthorizeReserveResult> {
      return exclusive(() => {
        const intent = intents.get(input.intentId);
        if (!intent || intent.userId !== input.userId) return { ok: false, code: 'INVALID_STATE' };
        if (intent.status !== 'PREPARED') return { ok: false, code: 'INVALID_STATE' };
        if (intent.expiresAt !== null && input.now.getTime() >= intent.expiresAt.getTime()) {
          return { ok: false, code: 'INTENT_EXPIRED' };
        }
        const amount = parseStroops(intent.amount);
        const reserve = parseStroops(input.reserveAmount);
        const maxPerTx = parseStroops(input.maxPerTransaction);
        const daily = parseStroops(input.dailyLimit);
        if (amount === null || reserve === null || maxPerTx === null || daily === null) {
          return { ok: false, code: 'LIMIT_EXCEEDED' };
        }
        if (amount > maxPerTx) return { ok: false, code: 'LIMIT_EXCEEDED' };
        const stored = getStoredUsage(input.userId, input.assetKey, input.usageDate);
        if (stored.used + stored.reserved + reserve > daily) {
          return { ok: false, code: 'LIMIT_EXCEEDED' };
        }
        usage.set(usageKey(input.userId, input.assetKey, input.usageDate), {
          used: stored.used,
          reserved: stored.reserved + reserve,
        });
        const updated: PaymentIntentRecord = {
          ...intent,
          status: 'AWAITING_APPROVAL',
          feeStroops: input.feeStroops,
          sequence: input.sequence,
          reservationAssetKey: input.assetKey,
          reservedAmount: input.reserveAmount,
          reservedAt: input.now,
          reservationReleasedAt: null,
          authorizedAt: input.now,
          authorizationExpiresAt: input.authorizationExpiresAt,
          authorizedTxMaxTime: input.authorizedTxMaxTime,
          updatedAt: input.now,
        };
        intents.set(intent.id, updated);
        addEvent({
          paymentIntentId: intent.id,
          fromStatus: 'PREPARED',
          toStatus: 'AWAITING_APPROVAL',
          actor: 'USER',
          metadata: { assetKey: input.assetKey, reservedAmount: input.reserveAmount },
          createdAt: input.now,
        });
        return { ok: true, intent: updated };
      });
    },

    async markSigned(input: MarkSignedInput): Promise<MarkSignedResult> {
      return exclusive(() => {
        const intent = intents.get(input.intentId);
        if (!intent || intent.status !== 'AWAITING_APPROVAL') {
          return { ok: false, code: 'INVALID_STATE' };
        }
        for (const existing of intents.values()) {
          if (existing.txHash === input.txHash && existing.id !== intent.id) {
            return { ok: false, code: 'DUPLICATE_PAYMENT' };
          }
        }
        const updated: PaymentIntentRecord = {
          ...intent,
          status: 'SIGNED',
          txHash: input.txHash,
          signedXdrHash: input.signedXdrHash,
          txMaxTime: input.txMaxTime,
          updatedAt: input.now,
        };
        intents.set(intent.id, updated);
        addEvent(input.event);
        return { ok: true, intent: updated };
      });
    },

    async transition(input: TransitionInput): Promise<PaymentIntentRecord | null> {
      return exclusive(() => {
        const intent = intents.get(input.intentId);
        if (!intent || !input.expected.includes(intent.status)) return null;
        const patch = { ...input.patch };

        if (input.reservationAction !== undefined && intent.reservedAmount !== null) {
          const amountKey = usageKey(
            intent.userId,
            intent.reservationAssetKey ?? '',
            dateKey(intent.reservedAt ?? input.now),
          );
          const stored = usage.get(amountKey);
          const reserved = parseStroops(intent.reservedAmount) ?? 0n;
          if (stored && intent.reservationReleasedAt === null) {
            if (input.reservationAction === 'release') {
              usage.set(amountKey, {
                used: stored.used,
                reserved: stored.reserved >= reserved ? stored.reserved - reserved : 0n,
              });
              patch.reservationReleasedAt = input.now;
            } else {
              usage.set(amountKey, {
                used: stored.used + reserved,
                reserved: stored.reserved >= reserved ? stored.reserved - reserved : 0n,
              });
              patch.reservationReleasedAt = input.now;
              patch.committedAt = input.now;
            }
          } else if (stored === undefined && intent.reservationReleasedAt === null) {
            throw new Error('SPENDING_USAGE_ROW_MISSING');
          }
        }

        const updated: PaymentIntentRecord = {
          ...intent,
          ...patch,
          updatedAt: input.now,
        };
        intents.set(intent.id, updated);
        if (input.event)
          addEvent({ paymentIntentId: intent.id, ...input.event, createdAt: input.now });
        if (input.reservationAction === 'commit' && input.record && input.verification) {
          if (!recordsList.some((record) => record.id === input.record?.id)) {
            recordsList.push(input.record);
          }
          if (!verificationsList.some((item) => item.id === input.verification?.id)) {
            verificationsList.push(input.verification);
          }
        }
        return updated;
      });
    },

    async findExpiredAwaitingApproval(now: Date): Promise<readonly PaymentIntentRecord[]> {
      return [...intents.values()]
        .filter(
          (intent) =>
            intent.status === 'AWAITING_APPROVAL' &&
            intent.authorizationExpiresAt !== null &&
            intent.authorizationExpiresAt.getTime() <= now.getTime(),
        )
        .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    },

    async recordSecurityEvent(input): Promise<void> {
      void input;
      // Security event persistence is optional for the in-memory test repository.
      void randomUUID;
    },
  };
}
