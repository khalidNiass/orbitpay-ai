import type { PrismaClient } from '../../generated/prisma/client.ts';

export interface RetentionRepository {
  countExpiredAuditLogs(cutoff: Date): Promise<number>;
  deleteExpiredAuditLogs(cutoff: Date, batchSize: number): Promise<number>;
  countExpiredSecurityEvents(cutoff: Date): Promise<number>;
  deleteExpiredSecurityEvents(cutoff: Date, batchSize: number): Promise<number>;
}

export function createPrismaRetentionRepository(client: PrismaClient): RetentionRepository {
  return {
    async countExpiredAuditLogs(cutoff) {
      return client.auditLog.count({ where: { createdAt: { lt: cutoff } } });
    },
    async deleteExpiredAuditLogs(cutoff, batchSize) {
      const rows = await client.auditLog.findMany({
        where: { createdAt: { lt: cutoff } },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
        take: batchSize,
      });
      if (rows.length === 0) return 0;
      const result = await client.auditLog.deleteMany({
        where: { id: { in: rows.map((row) => row.id) } },
      });
      return result.count;
    },
    async countExpiredSecurityEvents(cutoff) {
      return client.securityEvent.count({ where: { createdAt: { lt: cutoff } } });
    },
    async deleteExpiredSecurityEvents(cutoff, batchSize) {
      const rows = await client.securityEvent.findMany({
        where: { createdAt: { lt: cutoff } },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
        take: batchSize,
      });
      if (rows.length === 0) return 0;
      const result = await client.securityEvent.deleteMany({
        where: { id: { in: rows.map((row) => row.id) } },
      });
      return result.count;
    },
  };
}
