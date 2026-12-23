import type { Logger } from 'pino';
import type { RetentionRepository } from './repository.ts';

export interface RetentionCounts {
  readonly eligible: number;
  readonly deleted: number;
  readonly batches: number;
  readonly failed: boolean;
  readonly errorCode?: string;
}

export interface RetentionSummary {
  readonly mode: 'dry-run' | 'execute';
  readonly cutoff: string;
  readonly batchSize: number;
  readonly auditLogs: RetentionCounts;
  readonly securityEvents: RetentionCounts;
  readonly failed: number;
  readonly durationMs: number;
}

export interface PurgeExpiredAuditRecordsOptions {
  readonly repository: RetentionRepository;
  readonly now?: () => Date;
  readonly batchSize?: number;
  readonly execute?: boolean;
  readonly logger?: Logger;
}

export const RETENTION_YEARS = 1;
export const DEFAULT_RETENTION_BATCH_SIZE = 500;

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export function calculateRetentionCutoff(now: Date = new Date()): Date {
  const year = now.getUTCFullYear() - RETENTION_YEARS;
  const month = now.getUTCMonth();
  const day = month === 1 && now.getUTCDate() === 29 && !isLeapYear(year) ? 28 : now.getUTCDate();

  return new Date(
    Date.UTC(
      year,
      month,
      day,
      now.getUTCHours(),
      now.getUTCMinutes(),
      now.getUTCSeconds(),
      now.getUTCMilliseconds(),
    ),
  );
}

export async function purgeExpiredAuditRecords(
  options: PurgeExpiredAuditRecordsOptions,
): Promise<RetentionSummary> {
  const startedAt = Date.now();
  const now = (options.now ?? (() => new Date()))();
  const cutoff = calculateRetentionCutoff(now);
  const batchSize = options.batchSize ?? DEFAULT_RETENTION_BATCH_SIZE;
  const execute = options.execute === true;
  const mode = execute ? 'execute' : 'dry-run';
  const logger = options.logger;

  const auditLogs: {
    eligible: number;
    deleted: number;
    batches: number;
    failed: boolean;
    errorCode?: string;
  } = { eligible: 0, deleted: 0, batches: 0, failed: false };
  const securityEvents: {
    eligible: number;
    deleted: number;
    batches: number;
    failed: boolean;
    errorCode?: string;
  } = { eligible: 0, deleted: 0, batches: 0, failed: false };

  // AuditLog is processed independently so a failure here cannot hide
  // SecurityEvent results.
  try {
    auditLogs.eligible = await options.repository.countExpiredAuditLogs(cutoff);
    if (execute) {
      while (true) {
        const deleted = await options.repository.deleteExpiredAuditLogs(cutoff, batchSize);
        auditLogs.deleted += deleted;
        if (deleted > 0) auditLogs.batches += 1;
        if (deleted < batchSize) break;
      }
    }
  } catch (error) {
    auditLogs.failed = true;
    auditLogs.errorCode = 'AUDIT_LOG_PURGE_FAILED';
    logger?.warn(
      { errorType: error instanceof Error ? error.name : 'Error' },
      'Audit log retention purge failed',
    );
  }

  try {
    securityEvents.eligible = await options.repository.countExpiredSecurityEvents(cutoff);
    if (execute) {
      while (true) {
        const deleted = await options.repository.deleteExpiredSecurityEvents(cutoff, batchSize);
        securityEvents.deleted += deleted;
        if (deleted > 0) securityEvents.batches += 1;
        if (deleted < batchSize) break;
      }
    }
  } catch (error) {
    securityEvents.failed = true;
    securityEvents.errorCode = 'SECURITY_EVENT_PURGE_FAILED';
    logger?.warn(
      { errorType: error instanceof Error ? error.name : 'Error' },
      'Security event retention purge failed',
    );
  }

  const failed = (auditLogs.failed ? 1 : 0) + (securityEvents.failed ? 1 : 0);

  const summary = Object.freeze({
    mode,
    cutoff: cutoff.toISOString(),
    batchSize,
    auditLogs: Object.freeze({ ...auditLogs }),
    securityEvents: Object.freeze({ ...securityEvents }),
    failed,
    durationMs: Date.now() - startedAt,
  });

  logger?.info(
    {
      mode,
      cutoff: summary.cutoff,
      auditLogsEligible: summary.auditLogs.eligible,
      auditLogsDeleted: summary.auditLogs.deleted,
      auditLogsBatches: summary.auditLogs.batches,
      securityEventsEligible: summary.securityEvents.eligible,
      securityEventsDeleted: summary.securityEvents.deleted,
      securityEventsBatches: summary.securityEvents.batches,
      failed: summary.failed,
      durationMs: summary.durationMs,
    },
    'Audit retention purge completed',
  );

  return summary;
}
