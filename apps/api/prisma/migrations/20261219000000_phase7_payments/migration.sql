-- Phase 7 payment intent, spending usage, transaction record and verification tables.

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PREPARED', 'AWAITING_APPROVAL', 'SIGNED', 'SUBMITTED', 'PENDING_VERIFICATION', 'VERIFICATION_REQUIRED', 'SUCCESSFUL', 'FAILED', 'REJECTED_BY_USER', 'EXPIRED');

-- CreateEnum
CREATE TYPE "PaymentSource" AS ENUM ('MANUAL', 'AI', 'PREFILLED');

-- CreateEnum
CREATE TYPE "PaymentActor" AS ENUM ('USER', 'SYSTEM', 'AI', 'NETWORK');

-- CreateEnum
CREATE TYPE "TransactionDirection" AS ENUM ('SENT', 'RECEIVED', 'OTHER');

-- CreateEnum
CREATE TYPE "TransactionSource" AS ENUM ('ORBITPAY_AI', 'EXTERNAL');

-- CreateEnum
CREATE TYPE "TransactionStatus" AS ENUM ('SUCCESSFUL', 'FAILED', 'PENDING');

-- CreateEnum
CREATE TYPE "VerificationOutcome" AS ENUM ('VERIFIED_SUCCESS', 'VERIFIED_FAILURE', 'NOT_FOUND');

-- CreateTable
CREATE TABLE "spending_usage" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "asset_key" VARCHAR(80) NOT NULL,
    "usage_date" DATE NOT NULL,
    "used_amount" DECIMAL(20,7) NOT NULL DEFAULT 0,
    "reserved_amount" DECIMAL(20,7) NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "spending_usage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_intents" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "network" "StellarNetwork" NOT NULL,
    "source_address" VARCHAR(56) NOT NULL,
    "recipient_address" VARCHAR(56) NOT NULL,
    "asset_code" VARCHAR(10) NOT NULL,
    "asset_issuer" VARCHAR(56),
    "amount" DECIMAL(20,7) NOT NULL,
    "memo" VARCHAR(28),
    "memo_type" VARCHAR(16),
    "status" "PaymentStatus" NOT NULL DEFAULT 'PREPARED',
    "source" "PaymentSource" NOT NULL DEFAULT 'MANUAL',
    "idempotency_key" UUID NOT NULL,
    "payload_hash" VARCHAR(64) NOT NULL,
    "warnings" JSONB NOT NULL DEFAULT '[]',
    "fee_stroops" INTEGER,
    "sequence" VARCHAR(32),
    "tx_hash" VARCHAR(64),
    "signed_xdr_hash" VARCHAR(64),
    "reservation_asset_key" VARCHAR(80),
    "reserved_amount" DECIMAL(20,7),
    "reserved_at" TIMESTAMPTZ(6),
    "reservation_released_at" TIMESTAMPTZ(6),
    "committed_at" TIMESTAMPTZ(6),
    "tx_max_time" TIMESTAMPTZ(6),
    "failure_reason" VARCHAR(120),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "prepared_at" TIMESTAMPTZ(6),
    "authorized_at" TIMESTAMPTZ(6),
    "submitted_at" TIMESTAMPTZ(6),
    "resolved_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6),
    "authorization_expires_at" TIMESTAMPTZ(6),
    "authorized_tx_max_time" TIMESTAMPTZ(6),

    CONSTRAINT "payment_intents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_events" (
    "id" UUID NOT NULL,
    "payment_intent_id" UUID NOT NULL,
    "from_status" "PaymentStatus",
    "to_status" "PaymentStatus" NOT NULL,
    "actor" "PaymentActor" NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transaction_records" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "wallet_address" VARCHAR(56) NOT NULL,
    "network" "StellarNetwork" NOT NULL,
    "tx_hash" VARCHAR(64) NOT NULL,
    "ledger" INTEGER,
    "direction" "TransactionDirection" NOT NULL,
    "counterparty" VARCHAR(56),
    "asset_code" VARCHAR(10) NOT NULL,
    "asset_issuer" VARCHAR(56),
    "amount" DECIMAL(20,7) NOT NULL,
    "fee_amount" DECIMAL(20,7),
    "memo" VARCHAR(28),
    "status" "TransactionStatus" NOT NULL,
    "source" "TransactionSource" NOT NULL,
    "is_orbitpay_ai" BOOLEAN NOT NULL DEFAULT false,
    "payment_intent_id" UUID,
    "operation_index" INTEGER NOT NULL DEFAULT 0,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transaction_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transaction_verifications" (
    "id" UUID NOT NULL,
    "transaction_record_id" UUID NOT NULL,
    "payment_intent_id" UUID,
    "verified_at" TIMESTAMPTZ(6) NOT NULL,
    "ledger" INTEGER NOT NULL,
    "horizon_result" JSONB NOT NULL,
    "checks_passed" JSONB NOT NULL,
    "outcome" "VerificationOutcome" NOT NULL,

    CONSTRAINT "transaction_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "spending_usage_user_id_asset_key_usage_date_key" ON "spending_usage"("user_id", "asset_key", "usage_date");

-- CreateIndex
CREATE INDEX "spending_usage_user_id_idx" ON "spending_usage"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_intents_tx_hash_key" ON "payment_intents"("tx_hash");

-- CreateIndex
CREATE UNIQUE INDEX "payment_intents_user_id_idempotency_key_key" ON "payment_intents"("user_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "payment_intents_user_id_created_at_idx" ON "payment_intents"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "payment_intents_user_id_status_idx" ON "payment_intents"("user_id", "status");

-- CreateIndex
CREATE INDEX "payment_events_payment_intent_id_created_at_idx" ON "payment_events"("payment_intent_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "transaction_records_payment_intent_id_key" ON "transaction_records"("payment_intent_id");

-- CreateIndex
CREATE UNIQUE INDEX "transaction_records_user_id_network_tx_hash_operation_index_key" ON "transaction_records"("user_id", "network", "tx_hash", "operation_index");

-- CreateIndex
CREATE INDEX "transaction_records_user_id_occurred_at_idx" ON "transaction_records"("user_id", "occurred_at");

-- CreateIndex
CREATE INDEX "transaction_verifications_transaction_record_id_idx" ON "transaction_verifications"("transaction_record_id");

-- AddForeignKey
ALTER TABLE "spending_usage" ADD CONSTRAINT "spending_usage_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_events" ADD CONSTRAINT "payment_events_payment_intent_id_fkey" FOREIGN KEY ("payment_intent_id") REFERENCES "payment_intents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_records" ADD CONSTRAINT "transaction_records_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_records" ADD CONSTRAINT "transaction_records_payment_intent_id_fkey" FOREIGN KEY ("payment_intent_id") REFERENCES "payment_intents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transaction_verifications" ADD CONSTRAINT "transaction_verifications_transaction_record_id_fkey" FOREIGN KEY ("transaction_record_id") REFERENCES "transaction_records"("id") ON DELETE CASCADE ON UPDATE CASCADE;
