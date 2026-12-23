import type { Logger } from 'pino';
import type { PaymentIntentRecord, PaymentRepository } from './types.ts';

export interface ReconciliationSummary {
  readonly examined: number;
  readonly expired: number;
  readonly released: number;
  readonly failed: number;
  readonly errors: readonly { readonly intentId: string; readonly message: string }[];
}

export interface ReconcileExpiredAuthorizationsOptions {
  readonly repository: PaymentRepository;
  readonly now?: () => Date;
  readonly logger?: Logger;
}

/**
 * Expire payment intents whose authorization window has closed and release
 * their reserved spending limits. Each intent is handled independently so one
 * failure does not hide the result of the others. The repository's conditional
 * transition and reservation-release safeguards provide idempotency and
 * concurrency safety.
 */
export async function reconcileExpiredAuthorizations(
  options: ReconcileExpiredAuthorizationsOptions,
): Promise<ReconciliationSummary> {
  const now = (options.now ?? (() => new Date()))();
  const repository = options.repository;
  const logger = options.logger;

  let expired = 0;
  let released = 0;
  const errors: { intentId: string; message: string }[] = [];

  let candidates: readonly PaymentIntentRecord[];
  try {
    candidates = await repository.findExpiredAwaitingApproval(now);
  } catch (error) {
    logger?.error(
      { errorType: error instanceof Error ? error.name : 'Error' },
      'Reconciliation candidate lookup failed',
    );
    return Object.freeze({
      examined: 0,
      expired: 0,
      released: 0,
      failed: 1,
      errors: Object.freeze([{ intentId: '*', message: 'CANDIDATE_LOOKUP_FAILED' }]),
    });
  }

  const examined = candidates.length;

  for (const intent of candidates) {
    const hadUnreleasedReservation =
      intent.reservedAmount !== null && intent.reservationReleasedAt === null;

    try {
      const result = await repository.transition({
        intentId: intent.id,
        expected: ['AWAITING_APPROVAL'],
        patch: { status: 'EXPIRED', resolvedAt: now },
        now,
        reservationAction: 'release',
        event: {
          fromStatus: 'AWAITING_APPROVAL',
          toStatus: 'EXPIRED',
          actor: 'SYSTEM',
          metadata: { reason: 'AUTHORIZATION_EXPIRED' },
        },
      });

      if (result !== null) {
        expired += 1;
        const actuallyReleased =
          hadUnreleasedReservation &&
          result.reservationReleasedAt !== null &&
          result.reservationReleasedAt.getTime() === now.getTime();
        if (actuallyReleased) released += 1;
        if (hadUnreleasedReservation && !actuallyReleased) {
          throw new Error('SPENDING_USAGE_ROW_MISSING');
        }
      }
    } catch (error) {
      const code =
        error instanceof Error && error.message === 'SPENDING_USAGE_ROW_MISSING'
          ? 'SPENDING_USAGE_ROW_MISSING'
          : 'RECONCILIATION_FAILED';
      errors.push({ intentId: intent.id, message: code });
      logger?.warn(
        { intentId: intent.id, errorType: error instanceof Error ? error.name : 'Error' },
        'Reconciliation failed for payment intent',
      );
    }
  }

  return Object.freeze({
    examined,
    expired,
    released,
    failed: errors.length,
    errors: Object.freeze(errors),
  });
}
