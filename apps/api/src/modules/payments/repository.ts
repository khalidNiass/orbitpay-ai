import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '../../generated/prisma/client.ts';
import type { PaymentStatus as PrismaPaymentStatus } from '../../generated/prisma/client.ts';
import { formatStroops, parseStroops } from './money.ts';
import type {
  AuthorizeReserveInput,
  AuthorizeReserveResult,
  CreateIntentInput,
  CreateIntentResult,
  IntentPatch,
  MarkSignedInput,
  MarkSignedResult,
  PaymentEventInput,
  PaymentIntentRecord,
  PaymentRepository,
  PaymentStatus,
  SpendingLimitRecord,
  SpendingUsageSnapshot,
  TransactionRecordInput,
  TransactionVerificationInput,
  TransitionInput,
} from './types.ts';

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error !== null && typeof error === 'object' && (error as { code?: unknown }).code === 'P2002'
  );
}

function decimalString(value: { toFixed(digits: number): string } | string | null): string | null {
  if (value === null) return null;
  if (typeof value === 'string') return value;
  return value.toFixed(7);
}

function toIntent(record: { [key: string]: unknown }): PaymentIntentRecord {
  const r = record;
  return {
    id: String(r.id),
    userId: String(r.userId),
    network: 'TESTNET',
    sourceAddress: String(r.sourceAddress),
    recipientAddress: String(r.recipientAddress),
    assetCode: String(r.assetCode),
    assetIssuer: r.assetIssuer === null ? null : String(r.assetIssuer),
    amount:
      decimalString(r.amount as { toFixed(digits: number): string } | string | null) ?? '0.0000000',
    memo: r.memo === null ? null : String(r.memo),
    memoType: r.memoType === null ? null : String(r.memoType),
    status: String(r.status) as PaymentStatus,
    source: (r.source === 'AI' || r.source === 'PREFILLED' ? r.source : 'MANUAL') as
      'MANUAL' | 'AI' | 'PREFILLED',
    idempotencyKey: String(r.idempotencyKey),
    payloadHash: String(r.payloadHash),
    warnings: Array.isArray(r.warnings) ? (r.warnings as PaymentIntentRecord['warnings']) : [],
    feeStroops: r.feeStroops === null ? null : Number(r.feeStroops),
    sequence: r.sequence === null ? null : String(r.sequence),
    txHash: r.txHash === null ? null : String(r.txHash),
    signedXdrHash: r.signedXdrHash === null ? null : String(r.signedXdrHash),
    reservationAssetKey: r.reservationAssetKey === null ? null : String(r.reservationAssetKey),
    reservedAmount: decimalString(
      (r.reservedAmount ?? null) as { toFixed(digits: number): string } | string | null,
    ),
    reservedAt: (r.reservedAt as Date | null) ?? null,
    reservationReleasedAt: (r.reservationReleasedAt as Date | null) ?? null,
    committedAt: (r.committedAt as Date | null) ?? null,
    txMaxTime: (r.txMaxTime as Date | null) ?? null,
    failureReason: r.failureReason === null ? null : String(r.failureReason),
    createdAt: r.createdAt as Date,
    updatedAt: r.updatedAt as Date,
    preparedAt: (r.preparedAt as Date | null) ?? null,
    authorizedAt: (r.authorizedAt as Date | null) ?? null,
    submittedAt: (r.submittedAt as Date | null) ?? null,
    resolvedAt: (r.resolvedAt as Date | null) ?? null,
    expiresAt: (r.expiresAt as Date | null) ?? null,
    authorizationExpiresAt: (r.authorizationExpiresAt as Date | null) ?? null,
    authorizedTxMaxTime: (r.authorizedTxMaxTime as Date | null) ?? null,
  };
}

async function addEvent(
  tx: Pick<PrismaClient, 'paymentEvent'>,
  input: PaymentEventInput,
): Promise<void> {
  await tx.paymentEvent.create({
    data: {
      id: randomUUID(),
      paymentIntentId: input.paymentIntentId,
      fromStatus: input.fromStatus as PrismaPaymentStatus | null,
      toStatus: input.toStatus as PrismaPaymentStatus,
      actor: input.actor,
      metadata: input.metadata as never,
      createdAt: input.createdAt,
    },
  });
}

function patchData(patch: IntentPatch): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const key of [
    'status',
    'feeStroops',
    'sequence',
    'txHash',
    'signedXdrHash',
    'reservationAssetKey',
    'reservedAmount',
    'reservedAt',
    'reservationReleasedAt',
    'committedAt',
    'txMaxTime',
    'failureReason',
    'authorizedAt',
    'submittedAt',
    'resolvedAt',
    'authorizationExpiresAt',
    'authorizedTxMaxTime',
  ] as const) {
    if (patch[key] !== undefined) data[key] = patch[key];
  }
  return data;
}

export function createPrismaPaymentRepository(client: PrismaClient): PaymentRepository {
  return {
    async findLimit(userId, assetKey): Promise<SpendingLimitRecord | null> {
      const record = await client.spendingLimit.findUnique({
        where: { userId_assetKey: { userId, assetKey } },
      });
      if (record === null) return null;
      return {
        userId: record.userId,
        assetKey: record.assetKey,
        assetCode: record.assetCode,
        assetIssuer: record.assetIssuer,
        maxPerTransaction: decimalString(record.maxPerTransaction) ?? '0.0000000',
        dailyLimit: decimalString(record.dailyLimit) ?? '0.0000000',
      };
    },

    async ensureDefaultLimit(input): Promise<SpendingLimitRecord> {
      try {
        const record = await client.spendingLimit.create({
          data: {
            id: randomUUID(),
            userId: input.userId,
            assetKey: input.assetKey,
            assetCode: input.assetCode,
            assetIssuer: input.assetIssuer,
            maxPerTransaction: input.maxPerTransaction,
            dailyLimit: input.dailyLimit,
            createdAt: input.now,
            updatedAt: input.now,
          },
        });
        return {
          userId: record.userId,
          assetKey: record.assetKey,
          assetCode: record.assetCode,
          assetIssuer: record.assetIssuer,
          maxPerTransaction: decimalString(record.maxPerTransaction) ?? input.maxPerTransaction,
          dailyLimit: decimalString(record.dailyLimit) ?? input.dailyLimit,
        };
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          const existing = await client.spendingLimit.findUnique({
            where: { userId_assetKey: { userId: input.userId, assetKey: input.assetKey } },
          });
          if (existing) {
            return {
              userId: existing.userId,
              assetKey: existing.assetKey,
              assetCode: existing.assetCode,
              assetIssuer: existing.assetIssuer,
              maxPerTransaction:
                decimalString(existing.maxPerTransaction) ?? input.maxPerTransaction,
              dailyLimit: decimalString(existing.dailyLimit) ?? input.dailyLimit,
            };
          }
        }
        throw error;
      }
    },

    async getUsage(userId, assetKey, usageDate): Promise<SpendingUsageSnapshot> {
      const record = await client.spendingUsage.findUnique({
        where: { userId_assetKey_usageDate: { userId, assetKey, usageDate } },
      });
      if (record === null) return { usedAmount: '0.0000000', reservedAmount: '0.0000000' };
      return {
        usedAmount: decimalString(record.usedAmount) ?? '0.0000000',
        reservedAmount: decimalString(record.reservedAmount) ?? '0.0000000',
      };
    },

    async findIntentById(id): Promise<PaymentIntentRecord | null> {
      const record = await client.paymentIntent.findUnique({ where: { id } });
      return record === null ? null : toIntent(record);
    },

    async findIntentByIdempotency(userId, key): Promise<PaymentIntentRecord | null> {
      const record = await client.paymentIntent.findUnique({
        where: { userId_idempotencyKey: { userId, idempotencyKey: key } },
      });
      return record === null ? null : toIntent(record);
    },

    async findIntentByTxHash(txHash): Promise<PaymentIntentRecord | null> {
      const record = await client.paymentIntent.findUnique({ where: { txHash } });
      return record === null ? null : toIntent(record);
    },

    async createIntent(input: CreateIntentInput): Promise<CreateIntentResult> {
      const r = input.record;
      try {
        const created = await client.paymentIntent.create({
          data: {
            id: r.id,
            userId: r.userId,
            network: r.network,
            sourceAddress: r.sourceAddress,
            recipientAddress: r.recipientAddress,
            assetCode: r.assetCode,
            assetIssuer: r.assetIssuer,
            amount: r.amount,
            memo: r.memo,
            memoType: r.memoType,
            status: r.status,
            source: r.source,
            idempotencyKey: r.idempotencyKey,
            payloadHash: r.payloadHash,
            warnings: r.warnings as never,
            feeStroops: r.feeStroops,
            createdAt: r.createdAt,
            updatedAt: r.updatedAt,
            preparedAt: r.preparedAt,
            expiresAt: r.expiresAt,
            events: {
              create: {
                id: randomUUID(),
                fromStatus: input.event.fromStatus as PrismaPaymentStatus | null,
                toStatus: input.event.toStatus as PrismaPaymentStatus,
                actor: input.event.actor,
                metadata: input.event.metadata as never,
                createdAt: input.event.createdAt,
              },
            },
          },
        });
        return { intent: toIntent(created), created: true };
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          const existing = await client.paymentIntent.findUnique({
            where: {
              userId_idempotencyKey: { userId: r.userId, idempotencyKey: r.idempotencyKey },
            },
          });
          if (existing) return { intent: toIntent(existing), created: false };
        }
        throw error;
      }
    },

    async addEvent(input: PaymentEventInput): Promise<void> {
      await addEvent(client, input);
    },

    async authorizeAndReserve(input: AuthorizeReserveInput): Promise<AuthorizeReserveResult> {
      return client.$transaction(async (tx) => {
        const lockedIntent = await tx.$queryRawUnsafe<Array<{ id: string }>>(
          'SELECT id FROM payment_intents WHERE id = $1 FOR UPDATE',
          input.intentId,
        );
        if (lockedIntent.length !== 1) return { ok: false, code: 'INVALID_STATE' };
        const intentRow = await tx.paymentIntent.findUnique({ where: { id: input.intentId } });
        if (intentRow === null || intentRow.userId !== input.userId) {
          return { ok: false, code: 'INVALID_STATE' };
        }
        if (intentRow.status !== 'PREPARED') return { ok: false, code: 'INVALID_STATE' };
        if (intentRow.expiresAt !== null && input.now.getTime() >= intentRow.expiresAt.getTime()) {
          return { ok: false, code: 'INTENT_EXPIRED' };
        }
        const amount = parseStroops(decimalString(intentRow.amount) ?? '');
        const reserve = parseStroops(input.reserveAmount);
        const maxPerTx = parseStroops(input.maxPerTransaction);
        const daily = parseStroops(input.dailyLimit);
        if (amount === null || reserve === null || maxPerTx === null || daily === null) {
          return { ok: false, code: 'LIMIT_EXCEEDED' };
        }
        if (amount > maxPerTx) return { ok: false, code: 'LIMIT_EXCEEDED' };

        await tx.$executeRawUnsafe(
          `INSERT INTO spending_usage (id, user_id, asset_key, usage_date, used_amount, reserved_amount, updated_at)
           VALUES ($1, $2, $3, $4, 0, 0, $5)
           ON CONFLICT (user_id, asset_key, usage_date) DO NOTHING`,
          randomUUID(),
          input.userId,
          input.assetKey,
          input.usageDate,
          input.now,
        );
        await tx.$queryRawUnsafe(
          `SELECT id FROM spending_usage
           WHERE user_id = $1 AND asset_key = $2 AND usage_date = $3 FOR UPDATE`,
          input.userId,
          input.assetKey,
          input.usageDate,
        );
        const usageRow = await tx.spendingUsage.findUnique({
          where: {
            userId_assetKey_usageDate: {
              userId: input.userId,
              assetKey: input.assetKey,
              usageDate: input.usageDate,
            },
          },
        });
        if (usageRow === null) return { ok: false, code: 'LIMIT_EXCEEDED' };
        const used = parseStroops(decimalString(usageRow.usedAmount) ?? '') ?? 0n;
        const reserved = parseStroops(decimalString(usageRow.reservedAmount) ?? '') ?? 0n;
        if (used + reserved + reserve > daily) {
          return { ok: false, code: 'LIMIT_EXCEEDED' };
        }
        await tx.spendingUsage.update({
          where: { id: usageRow.id },
          data: { reservedAmount: formatStroops(reserved + reserve), updatedAt: input.now },
        });
        const updated = await tx.paymentIntent.update({
          where: { id: intentRow.id },
          data: {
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
          },
        });
        await addEvent(tx as unknown as PrismaClient, {
          paymentIntentId: intentRow.id,
          fromStatus: 'PREPARED',
          toStatus: 'AWAITING_APPROVAL',
          actor: 'USER',
          metadata: { assetKey: input.assetKey, reservedAmount: input.reserveAmount },
          createdAt: input.now,
        });
        return { ok: true, intent: toIntent(updated) };
      });
    },

    async markSigned(input: MarkSignedInput): Promise<MarkSignedResult> {
      try {
        return await client.$transaction(async (tx) => {
          const intentRow = await tx.paymentIntent.findUnique({ where: { id: input.intentId } });
          if (intentRow === null || intentRow.status !== 'AWAITING_APPROVAL') {
            return { ok: false, code: 'INVALID_STATE' };
          }
          const owner = await tx.paymentIntent.findUnique({ where: { txHash: input.txHash } });
          if (owner !== null && owner.id !== input.intentId) {
            return { ok: false, code: 'DUPLICATE_PAYMENT' };
          }
          const result = await tx.paymentIntent.updateMany({
            where: { id: input.intentId, status: 'AWAITING_APPROVAL' },
            data: {
              status: 'SIGNED',
              txHash: input.txHash,
              signedXdrHash: input.signedXdrHash,
              txMaxTime: input.txMaxTime,
              updatedAt: input.now,
            },
          });
          if (result.count !== 1) return { ok: false, code: 'INVALID_STATE' };
          await addEvent(tx as unknown as PrismaClient, input.event);
          const updated = await tx.paymentIntent.findUniqueOrThrow({
            where: { id: input.intentId },
          });
          return { ok: true, intent: toIntent(updated) };
        });
      } catch (error) {
        if (isUniqueConstraintError(error)) return { ok: false, code: 'DUPLICATE_PAYMENT' };
        throw error;
      }
    },

    async transition(input: TransitionInput): Promise<PaymentIntentRecord | null> {
      return client.$transaction(async (tx) => {
        const locked = await tx.$queryRawUnsafe<Array<{ id: string }>>(
          'SELECT id FROM payment_intents WHERE id = $1 FOR UPDATE',
          input.intentId,
        );
        if (locked.length !== 1) return null;
        const intentRow = await tx.paymentIntent.findUnique({ where: { id: input.intentId } });
        if (intentRow === null) return null;
        const status = intentRow.status as PaymentStatus;
        if (!input.expected.includes(status)) return null;

        const patch = { ...input.patch } as { -readonly [K in keyof IntentPatch]: IntentPatch[K] };
        if (
          input.reservationAction !== undefined &&
          intentRow.reservedAmount !== null &&
          intentRow.reservationReleasedAt === null
        ) {
          const assetKey = intentRow.reservationAssetKey ?? '';
          const reservedDate = intentRow.reservedAt ?? input.now;
          const usageDate = new Date(`${reservedDate.toISOString().slice(0, 10)}T00:00:00.000Z`);
          await tx.$queryRawUnsafe(
            `SELECT id FROM spending_usage
             WHERE user_id = $1 AND asset_key = $2 AND usage_date = $3 FOR UPDATE`,
            intentRow.userId,
            assetKey,
            usageDate,
          );
          const usageRow = await tx.spendingUsage.findUnique({
            where: {
              userId_assetKey_usageDate: {
                userId: intentRow.userId,
                assetKey,
                usageDate,
              },
            },
          });
          if (usageRow !== null) {
            const used = parseStroops(decimalString(usageRow.usedAmount) ?? '') ?? 0n;
            const reserved = parseStroops(decimalString(usageRow.reservedAmount) ?? '') ?? 0n;
            const amount = parseStroops(decimalString(intentRow.reservedAmount) ?? '') ?? 0n;
            if (input.reservationAction === 'release') {
              await tx.spendingUsage.update({
                where: { id: usageRow.id },
                data: {
                  reservedAmount: formatStroops(reserved >= amount ? reserved - amount : 0n),
                  updatedAt: input.now,
                },
              });
              patch.reservationReleasedAt = input.now;
            } else {
              await tx.spendingUsage.update({
                where: { id: usageRow.id },
                data: {
                  usedAmount: formatStroops(used + amount),
                  reservedAmount: formatStroops(reserved >= amount ? reserved - amount : 0n),
                  updatedAt: input.now,
                },
              });
              patch.reservationReleasedAt = input.now;
              patch.committedAt = input.now;
            }
          } else if (
            input.reservationAction !== undefined &&
            intentRow.reservedAmount !== null &&
            intentRow.reservationReleasedAt === null
          ) {
            throw new Error('SPENDING_USAGE_ROW_MISSING');
          }
        }

        const andWhere: Record<string, unknown> = {
          id: input.intentId,
          status: { in: [...input.expected] as PrismaPaymentStatus[] },
        };
        const result = await tx.paymentIntent.updateMany({
          where: andWhere,
          data: { ...patchData(patch), updatedAt: input.now },
        });
        if (result.count !== 1) return null;

        if (input.event) {
          await addEvent(tx as unknown as PrismaClient, {
            paymentIntentId: input.intentId,
            ...input.event,
            createdAt: input.now,
          });
        }
        if (input.reservationAction === 'commit' && input.record && input.verification) {
          const record = input.record as TransactionRecordInput;
          const verification = input.verification as TransactionVerificationInput;
          await tx.transactionRecord.create({
            data: {
              id: record.id,
              userId: record.userId,
              walletAddress: record.walletAddress,
              network: record.network,
              txHash: record.txHash,
              ledger: record.ledger,
              direction: record.direction,
              counterparty: record.counterparty,
              assetCode: record.assetCode,
              assetIssuer: record.assetIssuer,
              amount: record.amount,
              feeAmount: record.feeAmount,
              memo: record.memo,
              status: record.status,
              source: record.source,
              isOrbitPayAi: true,
              paymentIntentId: record.paymentIntentId,
              operationIndex: record.operationIndex,
              occurredAt: record.occurredAt,
              createdAt: record.createdAt,
            },
          });
          await tx.transactionVerification.create({
            data: {
              id: verification.id,
              transactionRecordId: verification.transactionRecordId,
              paymentIntentId: verification.paymentIntentId,
              verifiedAt: verification.verifiedAt,
              ledger: verification.ledger,
              horizonResult: verification.horizonResult as never,
              checksPassed: verification.checksPassed as never,
              outcome: verification.outcome,
            },
          });
        }
        const updated = await tx.paymentIntent.findUniqueOrThrow({ where: { id: input.intentId } });
        return toIntent(updated);
      });
    },

    async findExpiredAwaitingApproval(now: Date): Promise<readonly PaymentIntentRecord[]> {
      const rows = await client.paymentIntent.findMany({
        where: {
          status: 'AWAITING_APPROVAL',
          authorizationExpiresAt: { lte: now },
        },
        orderBy: { id: 'asc' },
      });
      return rows.map((row) => toIntent(row));
    },

    async recordSecurityEvent(input): Promise<void> {
      try {
        await client.securityEvent.create({
          data: {
            id: randomUUID(),
            userId: input.userId,
            type: input.type,
            severity: input.severity,
            message: input.message,
            metadata: input.metadata as never,
            requestId: input.requestId,
            createdAt: input.createdAt,
          },
        });
      } catch {
        // Secondary record; never expose internal errors or block payments.
      }
    },
  };
}
