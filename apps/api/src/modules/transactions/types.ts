import type { PaymentAsset } from '../stellar/config.ts';

export type TransactionDirection = 'SENT' | 'RECEIVED';
export type TransactionStatus = 'SUCCESSFUL' | 'FAILED' | 'PENDING' | 'UNVERIFIED';
export type TransactionConfirmation = 'LEDGER' | 'PENDING' | 'UNVERIFIED';
export type TransactionSource = 'ORBITPAY_AI' | 'EXTERNAL';

export interface TransactionEntryView {
  readonly id: string;
  readonly network: 'testnet';
  readonly txHash: string;
  readonly ledger: number | null;
  readonly operationIndex: number;
  readonly direction: TransactionDirection;
  readonly source: TransactionSource;
  readonly isOrbitPayAi: boolean;
  readonly orbitPayVerified: boolean;
  readonly status: TransactionStatus;
  readonly confirmation: TransactionConfirmation;
  readonly sender: string;
  readonly recipient: string;
  readonly counterparty: string;
  readonly assetCode: string;
  readonly assetIssuer: string | null;
  readonly amount: string;
  readonly feeStroops: number | null;
  readonly feeXlm: string | null;
  readonly memo: string | null;
  readonly createdAt: string;
  readonly explorerUrl: string | null;
}

export interface TransactionSummary {
  readonly total: number;
  readonly sent: number;
  readonly received: number;
  readonly successful: number;
  readonly failed: number;
  readonly pending: number;
  readonly unverified: number;
  readonly confirmed: number;
  readonly orbitPay: number;
  readonly external: number;
}

export interface TransactionListMeta {
  readonly horizonFetchedAt: string;
  readonly windowLimit: number;
  readonly windowFilled: boolean;
}

export interface TransactionListResponse {
  readonly items: readonly TransactionEntryView[];
  readonly total: number;
  readonly page: number;
  readonly limit: number;
  readonly totalPages: number;
  readonly hasMore: boolean;
  readonly summary: TransactionSummary;
  readonly supportedAssets: readonly PaymentAsset[];
  readonly excludedUnsupportedCount: number;
  readonly meta: TransactionListMeta;
}

export interface TransactionFilters {
  readonly network?: 'testnet' | undefined;
  readonly direction?: TransactionDirection | undefined;
  readonly asset?: string | undefined;
  readonly status?: TransactionStatus | undefined;
  readonly source?: TransactionSource | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly q?: string | undefined;
  readonly page: number;
  readonly limit: number;
}

export interface StoredTransactionRecord {
  readonly id: string;
  readonly userId: string;
  readonly walletAddress: string;
  readonly txHash: string;
  readonly ledger: number | null;
  readonly direction: string;
  readonly counterparty: string | null;
  readonly assetCode: string;
  readonly assetIssuer: string | null;
  readonly amount: string;
  readonly feeAmount: string | null;
  readonly memo: string | null;
  readonly status: 'SUCCESSFUL' | 'FAILED' | 'PENDING';
  readonly source: 'ORBITPAY_AI' | 'EXTERNAL';
  readonly isOrbitPayAi: boolean;
  readonly paymentIntentId: string | null;
  readonly operationIndex: number;
  readonly occurredAt: Date;
  readonly createdAt: Date;
  readonly verificationOutcome: 'VERIFIED_SUCCESS' | 'VERIFIED_FAILURE' | 'NOT_FOUND' | null;
  readonly verifiedAt: Date | null;
}

export interface StoredPaymentIntent {
  readonly id: string;
  readonly userId: string;
  readonly txHash: string;
  readonly sourceAddress: string;
  readonly recipientAddress: string;
  readonly assetCode: string;
  readonly assetIssuer: string | null;
  readonly amount: string;
  readonly feeStroops: number | null;
  readonly status: string;
  readonly createdAt: Date;
  readonly submittedAt: Date | null;
  readonly txMaxTime: Date | null;
  readonly failureReason: string | null;
}

export interface TransactionRepository {
  listRecords(
    userId: string,
    walletAddress: string,
    network: 'TESTNET',
  ): Promise<readonly StoredTransactionRecord[]>;
  listPaymentIntents(
    userId: string,
    walletAddress: string,
    network: 'TESTNET',
  ): Promise<readonly StoredPaymentIntent[]>;
  findRecordByOperation(
    userId: string,
    walletAddress: string,
    network: 'TESTNET',
    txHash: string,
    operationIndex: number,
  ): Promise<StoredTransactionRecord | null>;
  findPaymentIntentByTxHash(
    userId: string,
    walletAddress: string,
    network: 'TESTNET',
    txHash: string,
  ): Promise<StoredPaymentIntent | null>;
}
