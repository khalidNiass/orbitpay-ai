import { createRequire } from 'node:module';
import { TESTNET_HORIZON_URL } from './config.ts';

const require = createRequire(import.meta.url);
type StellarSdk = typeof import('@stellar/stellar-sdk');
type HorizonServer = InstanceType<StellarSdk['Horizon']['Server']>;
let sdkCache: StellarSdk | null = null;
function stellarSdk(): StellarSdk {
  if (sdkCache === null) {
    sdkCache = require('@stellar/stellar-sdk') as StellarSdk;
  }
  return sdkCache;
}

export interface HorizonBalanceLine {
  readonly assetType: string;
  readonly assetCode: string | undefined;
  readonly assetIssuer: string | undefined;
  readonly balance: string;
  readonly sellingLiabilities: string | null;
}

export interface HorizonAccount {
  readonly sequence: string;
  readonly subentryCount: number | null;
  readonly numSponsoring: number | null;
  readonly numSponsored: number | null;
  readonly balances: readonly HorizonBalanceLine[];
}

export interface HorizonTransaction {
  readonly hash: string;
  readonly ledger: number;
  readonly successful: boolean;
  readonly sourceAccount: string;
  readonly envelopeXdr: string;
}

export interface HorizonAccountTransaction extends HorizonTransaction {
  readonly feeChargedStroops: number;
  readonly feeAccount: string | null;
  readonly createdAt: string;
  readonly memoType: string;
  readonly memo: string | null;
  readonly feeBump: boolean;
}

export interface HorizonClient {
  loadAccount(address: string): Promise<HorizonAccount | null>;
  getBaseFeeStroops(): Promise<number>;
  getBaseReserveStroops(): Promise<number>;
  getLatestLedger(): Promise<number>;
  getTransaction(hash: string): Promise<HorizonTransaction | null>;
  getTransactionRecord(hash: string): Promise<HorizonAccountTransaction | null>;
  listAccountTransactions(
    address: string,
    limit: number,
  ): Promise<readonly HorizonAccountTransaction[]>;
}

function mapAccountTransaction(record: unknown): HorizonAccountTransaction {
  const r = record as Record<string, unknown>;
  const rawLedger = typeof r.ledger === 'number' ? r.ledger : r.ledger_attr;
  const ledger = Number(rawLedger ?? 0);
  const rawFee = Number(r.fee_charged ?? 0);
  const memoType = typeof r.memo_type === 'string' ? r.memo_type : 'none';
  const hashValue = typeof r.hash === 'string' && r.hash !== '' ? r.hash : String(r.id ?? '');
  return {
    hash: hashValue,
    ledger: Number.isFinite(ledger) && ledger >= 0 ? Math.floor(ledger) : 0,
    successful: r.successful === true,
    sourceAccount: String(r.source_account ?? ''),
    envelopeXdr: typeof r.envelope_xdr === 'string' ? r.envelope_xdr : '',
    feeChargedStroops: Number.isFinite(rawFee) && rawFee >= 0 ? Math.floor(rawFee) : 0,
    feeAccount: typeof r.fee_account === 'string' ? r.fee_account : null,
    createdAt: typeof r.created_at === 'string' ? r.created_at : new Date(0).toISOString(),
    memoType,
    memo: memoType === 'text' && typeof r.memo === 'string' ? r.memo : null,
    feeBump: r.fee_bump_transaction !== undefined && r.fee_bump_transaction !== null,
  };
}

function withTimeout<T>(promise: PromiseLike<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('horizon_timeout')), timeoutMs);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error('horizon_failure'));
      },
    );
  });
}

function isNotFound(error: unknown): boolean {
  if (error instanceof stellarSdk().NotFoundError) return true;
  if (error !== null && typeof error === 'object') {
    const response = (error as { response?: { status?: unknown } }).response;
    if (response?.status === 404) return true;
  }
  return false;
}

export function createHorizonClient(
  horizonUrl: string = TESTNET_HORIZON_URL,
  timeoutMs = 10_000,
): HorizonClient {
  let server: HorizonServer | null = null;
  function getServer(): HorizonServer {
    if (server === null) {
      const { Horizon: HorizonApi } = stellarSdk();
      server = new HorizonApi.Server(horizonUrl, { allowHttp: false });
    }
    return server;
  }

  return {
    async loadAccount(address: string): Promise<HorizonAccount | null> {
      try {
        const account = await withTimeout(getServer().loadAccount(address), timeoutMs);
        return {
          sequence: String(account.sequence),
          subentryCount: typeof account.subentry_count === 'number' ? account.subentry_count : null,
          numSponsoring: typeof account.num_sponsoring === 'number' ? account.num_sponsoring : null,
          numSponsored: typeof account.num_sponsored === 'number' ? account.num_sponsored : null,
          balances: account.balances.map((line) => ({
            assetType: line.asset_type,
            assetCode:
              'asset_code' in line && typeof line.asset_code === 'string'
                ? line.asset_code
                : undefined,
            assetIssuer:
              'asset_issuer' in line && typeof line.asset_issuer === 'string'
                ? line.asset_issuer
                : undefined,
            balance: String(line.balance),
            sellingLiabilities:
              'selling_liabilities' in line && typeof line.selling_liabilities === 'string'
                ? line.selling_liabilities
                : null,
          })),
        };
      } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
      }
    },

    async getBaseFeeStroops(): Promise<number> {
      const fee = await withTimeout(getServer().fetchBaseFee(), timeoutMs);
      return Number(fee);
    },

    async getBaseReserveStroops(): Promise<number> {
      const response = await withTimeout(
        getServer().ledgers().order('desc').limit(1).call(),
        timeoutMs,
      );
      const latest = response.records[0];
      if (latest === undefined) throw new Error('horizon_ledger_unavailable');
      const baseReserve = latest.base_reserve_in_stroops;
      if (
        typeof baseReserve !== 'number' ||
        !Number.isSafeInteger(baseReserve) ||
        baseReserve <= 0
      ) {
        throw new Error('horizon_base_reserve_invalid');
      }
      return baseReserve;
    },

    async getLatestLedger(): Promise<number> {
      const response = await withTimeout(
        getServer().ledgers().order('desc').limit(1).call(),
        timeoutMs,
      );
      const latest = response.records[0];
      if (latest === undefined) throw new Error('horizon_ledger_unavailable');
      return Number(latest.sequence);
    },

    async getTransaction(hash: string): Promise<HorizonTransaction | null> {
      try {
        const record = await withTimeout(
          getServer().transactions().transaction(hash).call(),
          timeoutMs,
        );
        return {
          hash: String(record.hash),
          ledger:
            typeof record.ledger_attr === 'number'
              ? record.ledger_attr
              : Number(record.ledger_attr ?? 0),
          successful: record.successful === true,
          sourceAccount: String(record.source_account),
          envelopeXdr: String(record.envelope_xdr),
        };
      } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
      }
    },

    async getTransactionRecord(hash: string): Promise<HorizonAccountTransaction | null> {
      try {
        const record = await withTimeout(
          getServer().transactions().transaction(hash).call(),
          timeoutMs,
        );
        return mapAccountTransaction(record);
      } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
      }
    },

    async listAccountTransactions(
      address: string,
      limit: number,
    ): Promise<readonly HorizonAccountTransaction[]> {
      const boundedLimit = Math.min(Math.max(Math.floor(limit), 1), 200);
      try {
        const page = await withTimeout(
          getServer()
            .transactions()
            .forAccount(address)
            .order('desc')
            .limit(boundedLimit)
            .includeFailed(true)
            .call(),
          timeoutMs,
        );
        return page.records.map((record) => mapAccountTransaction(record));
      } catch (error) {
        if (isNotFound(error)) return [];
        throw error;
      }
    },
  };
}
