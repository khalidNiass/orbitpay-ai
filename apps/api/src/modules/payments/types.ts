export type PaymentStatus =
  | 'PREPARED'
  | 'AWAITING_APPROVAL'
  | 'SIGNED'
  | 'SUBMITTED'
  | 'PENDING_VERIFICATION'
  | 'VERIFICATION_REQUIRED'
  | 'SUCCESSFUL'
  | 'FAILED'
  | 'REJECTED_BY_USER'
  | 'EXPIRED';

export interface PaymentWarning {
  readonly code: string;
  readonly severity: 'INFO' | 'WARNING' | 'DANGER';
  readonly message: string;
}

export interface PaymentIntentRecord {
  readonly id: string;
  readonly userId: string;
  readonly network: 'TESTNET';
  readonly sourceAddress: string;
  readonly recipientAddress: string;
  readonly assetCode: string;
  readonly assetIssuer: string | null;
  readonly amount: string;
  readonly memo: string | null;
  readonly memoType: string | null;
  readonly status: PaymentStatus;
  readonly source: 'MANUAL' | 'AI' | 'PREFILLED';
  readonly idempotencyKey: string;
  readonly payloadHash: string;
  readonly warnings: readonly PaymentWarning[];
  readonly feeStroops: number | null;
  readonly sequence: string | null;
  readonly txHash: string | null;
  readonly signedXdrHash: string | null;
  readonly reservationAssetKey: string | null;
  readonly reservedAmount: string | null;
  readonly reservedAt: Date | null;
  readonly reservationReleasedAt: Date | null;
  readonly committedAt: Date | null;
  readonly txMaxTime: Date | null;
  readonly failureReason: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly preparedAt: Date | null;
  readonly authorizedAt: Date | null;
  readonly submittedAt: Date | null;
  readonly resolvedAt: Date | null;
  readonly expiresAt: Date | null;
  readonly authorizationExpiresAt: Date | null;
  readonly authorizedTxMaxTime: Date | null;
}

export interface SpendingLimitRecord {
  readonly userId: string;
  readonly assetKey: string;
  readonly assetCode: string;
  readonly assetIssuer: string | null;
  readonly maxPerTransaction: string;
  readonly dailyLimit: string;
}

export interface SpendingUsageSnapshot {
  readonly usedAmount: string;
  readonly reservedAmount: string;
}

export interface PaymentEventInput {
  readonly paymentIntentId: string;
  readonly fromStatus: PaymentStatus | null;
  readonly toStatus: PaymentStatus;
  readonly actor: 'USER' | 'SYSTEM' | 'AI' | 'NETWORK';
  readonly metadata: Record<string, string | number | boolean | null>;
  readonly createdAt: Date;
}

export type IntentPatch = Partial<
  Pick<
    PaymentIntentRecord,
    | 'status'
    | 'feeStroops'
    | 'sequence'
    | 'txHash'
    | 'signedXdrHash'
    | 'reservationAssetKey'
    | 'reservedAmount'
    | 'reservedAt'
    | 'reservationReleasedAt'
    | 'committedAt'
    | 'txMaxTime'
    | 'failureReason'
    | 'authorizedAt'
    | 'submittedAt'
    | 'resolvedAt'
    | 'authorizationExpiresAt'
    | 'authorizedTxMaxTime'
  >
>;

export interface TransactionRecordInput {
  readonly id: string;
  readonly userId: string;
  readonly walletAddress: string;
  readonly network: 'TESTNET';
  readonly txHash: string;
  readonly ledger: number;
  readonly direction: 'SENT';
  readonly counterparty: string;
  readonly assetCode: string;
  readonly assetIssuer: string | null;
  readonly amount: string;
  readonly feeAmount: string;
  readonly memo: string | null;
  readonly status: 'SUCCESSFUL' | 'FAILED';
  readonly source: 'ORBITPAY_AI';
  readonly isOrbitPayAi: true;
  readonly paymentIntentId: string;
  readonly operationIndex: 0;
  readonly occurredAt: Date;
  readonly createdAt: Date;
}

export interface TransactionVerificationInput {
  readonly id: string;
  readonly transactionRecordId: string;
  readonly paymentIntentId: string;
  readonly verifiedAt: Date;
  readonly ledger: number;
  readonly horizonResult: Record<string, string | number | boolean | null>;
  readonly checksPassed: Record<string, boolean>;
  readonly outcome: 'VERIFIED_SUCCESS' | 'VERIFIED_FAILURE';
}

export interface TransitionInput {
  readonly intentId: string;
  readonly expected: readonly PaymentStatus[];
  readonly patch: IntentPatch;
  readonly now: Date;
  readonly event?: {
    readonly fromStatus: PaymentStatus | null;
    readonly toStatus: PaymentStatus;
    readonly actor: 'USER' | 'SYSTEM' | 'AI' | 'NETWORK';
    readonly metadata: Record<string, string | number | boolean | null>;
  };
  readonly reservationAction?: 'release' | 'commit';
  readonly record?: TransactionRecordInput;
  readonly verification?: TransactionVerificationInput;
}

export interface AuthorizeReserveInput {
  readonly intentId: string;
  readonly userId: string;
  readonly assetKey: string;
  readonly reserveAmount: string;
  readonly maxPerTransaction: string;
  readonly dailyLimit: string;
  readonly usageDate: Date;
  readonly authorizationExpiresAt: Date;
  readonly authorizedTxMaxTime: Date;
  readonly sequence: string;
  readonly feeStroops: number;
  readonly now: Date;
}

export interface CreateIntentInput {
  readonly record: PaymentIntentRecord;
  readonly event: PaymentEventInput;
}

export interface CreateIntentResult {
  readonly intent: PaymentIntentRecord;
  readonly created: boolean;
}

export type AuthorizeReserveResult =
  | { readonly ok: true; readonly intent: PaymentIntentRecord }
  | {
      readonly ok: false;
      readonly code: 'INVALID_STATE' | 'INTENT_EXPIRED' | 'LIMIT_EXCEEDED';
    };

export interface MarkSignedInput {
  readonly intentId: string;
  readonly txHash: string;
  readonly signedXdrHash: string;
  readonly txMaxTime: Date;
  readonly now: Date;
  readonly event: PaymentEventInput;
}

export type MarkSignedResult =
  | { readonly ok: true; readonly intent: PaymentIntentRecord }
  | { readonly ok: false; readonly code: 'INVALID_STATE' | 'DUPLICATE_PAYMENT' };

export interface PaymentRepository {
  findLimit(userId: string, assetKey: string): Promise<SpendingLimitRecord | null>;
  ensureDefaultLimit(input: {
    userId: string;
    assetKey: string;
    assetCode: string;
    assetIssuer: string | null;
    maxPerTransaction: string;
    dailyLimit: string;
    now: Date;
  }): Promise<SpendingLimitRecord>;
  getUsage(userId: string, assetKey: string, usageDate: Date): Promise<SpendingUsageSnapshot>;
  findIntentById(id: string): Promise<PaymentIntentRecord | null>;
  findIntentByIdempotency(userId: string, key: string): Promise<PaymentIntentRecord | null>;
  findIntentByTxHash(txHash: string): Promise<PaymentIntentRecord | null>;
  createIntent(input: CreateIntentInput): Promise<CreateIntentResult>;
  addEvent(input: PaymentEventInput): Promise<void>;
  authorizeAndReserve(input: AuthorizeReserveInput): Promise<AuthorizeReserveResult>;
  markSigned(input: MarkSignedInput): Promise<MarkSignedResult>;
  transition(input: TransitionInput): Promise<PaymentIntentRecord | null>;
  findExpiredAwaitingApproval(now: Date): Promise<readonly PaymentIntentRecord[]>;
  recordSecurityEvent(input: {
    userId: string | null;
    type: string;
    severity: 'INFO' | 'WARNING' | 'CRITICAL';
    message: string;
    metadata: Record<string, string | number | boolean | null>;
    requestId: string | null;
    createdAt: Date;
  }): Promise<void>;
}
