# OrbitPay AI — Database Design

| Field | Value |
|---|---|
| Document ID | ORBIT-DOC-06 |
| Version | 1.0.0 |
| Status | Approved documentation baseline (2026-12-16) |
| Related documents | [05-SYSTEM-ARCHITECTURE.md](./05-SYSTEM-ARCHITECTURE.md), [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md), [08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md), [10-STELLAR-INTEGRATION.md](./10-STELLAR-INTEGRATION.md) |

## 1. Principles

- Database: **Supabase PostgreSQL**, accessed **only by the backend** through **Prisma**. No frontend database access.
- Supabase service credentials stay server-side.
- One account per Stellar wallet address **per network** (`UNIQUE(walletAddress, network)`).
- Every user-owned row includes `userId`; every query filters by the session `userId`.
- No private keys, recovery phrases or wallet passwords are stored (NR-001, NR-014).
- Monetary values are stored as **decimal strings or integer stroops** — never floating point. **Phase 3.2 choice (fixed in the initial migration):** PostgreSQL `NUMERIC(20,7)` through Prisma `Decimal`. API responses use fixed-scale decimal strings (for example `"25.0000000"`). Services must not convert money to JS floats for arithmetic. This is documented in the schema comments.
- Timestamps are UTC (`TIMESTAMPTZ`).
- Security/audit records are retained for **one year**.

ID convention in this document: `DB-001` … `DB-014`.

## 2. Prisma Model Overview

| ID | Model | Table | Requirement refs |
|---|---|---|---|
| DB-001 | User | `users` | PRD-063, PRD-091 |
| DB-002 | Wallet | `wallets` | PRD-059, PRD-060 |
| DB-003 | Session | `sessions` | PRD-078, PRD-079 |
| DB-004 | AuthChallenge | `auth_challenges` | SEC auth flow |
| DB-005 | UserPreference | `user_preferences` | PRD-081 – PRD-090 |
| DB-006 | Contact | `contacts` | PRD-033, PRD-064, PRD-072 |
| DB-007 | SpendingLimit | `spending_limits` | PRD-069, PRD-070 |
| DB-008 | SpendingUsage | `spending_usage` | PRD-070, §3.8.1 |
| DB-009 | AiConversation / AiMessage | `ai_conversations`, `ai_messages` | PRD-027 – PRD-030 |
| DB-010 | PaymentIntent / PaymentEvent | `payment_intents`, `payment_events` | §3.10 lifecycle |
| DB-011 | TransactionRecord / TransactionVerification | `transaction_records`, `transaction_verifications` | PRD-049 – PRD-058A |
| DB-012 | SecurityEvent / AuditLog | `security_events`, `audit_logs` | PRD-080, §3.12 logging |
| DB-013 | Notification / NotificationPreference | `notifications`, `notification_preferences` | PRD-086 |
| DB-014 | SupportTicket / SupportMessage / Feedback | `support_tickets`, `support_messages`, `feedback` | PRD-096, PRD-097, PRD-099 |

## 3. Model Definitions

Notation: `PK` primary key, `FK` foreign key, `UQ` unique, `IDX` index. IDs are UUIDs (`cuid()` or `uuid()`) unless stated.

### 3.1 User (`DB-001`)
| Column | Type | Rules |
|---|---|---|
| id | String (UUID) | PK |
| displayName | String? | Optional user label; never an identity claim |
| createdAt | DateTime | default now |
| updatedAt | DateTime | @updatedAt |
| deletedAt | DateTime? | Soft delete marker for account deletion workflow |
| status | Enum `UserStatus` | `ACTIVE`, `DELETING`, `DELETED` |

Notes: No password, email or private data in MVP beyond what the user enters (preferences, optional display name, support tickets). Email is not required for wallet-only auth.

### 3.2 Wallet (`DB-002`)
| Column | Type | Rules |
|---|---|---|
| id | String | PK |
| userId | String | FK → User.id, IDX |
| address | String | Stellar public key (StrKey `G...`), indexed |
| network | Enum `StellarNetwork` | `TESTNET`, `MAINNET` |
| walletProvider | Enum | `FREIGHTER` (extensible: `FREIGHTER`, future wallets) |
| isPrimary | Boolean | default true (one active wallet) |
| createdAt / updatedAt | DateTime | |

Constraints: `UQ(address, network)` → one account per wallet per network; `UQ(userId, isPrimary)` partial where active ensures one active wallet per user. Mainnet and Testnet accounts for the same user are distinct `User` rows (per approved decision "separate account identities per network"), or the same user with two wallets? **Decision:** One `User` per `(address, network)`; a person with both networks has two separate OrbitPay AI accounts and sessions. This matches "One account per Stellar wallet address per network" and keeps data isolated.

### 3.3 Session (`DB-003`)
| Column | Type | Rules |
|---|---|---|
| id | String (UUID) | PK, also used as session identifier claim |
| userId | String | FK → User.id, IDX |
| network | Enum | Must equal Wallet.network for that user |
| refreshTokenHash | String | SHA-256 hash of refresh token; raw token never stored |
| userAgentHash | String? | Hashed/truncated UA for display, optional |
| ipHash | String? | Hashed IP, optional, for security log |
| createdAt | DateTime | |
| lastUsedAt | DateTime | |
| expiresAt | DateTime | createdAt + 7 days |
| revokedAt | DateTime? | Set on logout/disconnect |
| revokedReason | String? | `USER_DISCONNECT`, `ADMIN`, `EXPIRED`, `REAUTH` |

Indexes: `(userId, revokedAt)`, `(expiresAt)` for cleanup job.

### 3.4 AuthChallenge (`DB-004`)
| Column | Type | Rules |
|---|---|---|
| id | String (UUID) | PK |
| nonce | String | Random 32-byte URL-safe, unique |
| walletAddress | String | Requested public key |
| network | Enum | |
| message | Text | Exact message signed (includes domain, nonce, issuedAt, expiresAt, purpose) |
| purpose | Enum | `LOGIN` (default), `ACCOUNT_DELETE` |
| reauthTokenHash | String? | HMAC-SHA256 hash of the one-time re-auth token when `purpose = ACCOUNT_DELETE`; raw token never stored |
| reauthExpiresAt | DateTime? | Issue time + 5 minutes |
| reauthUsedAt | DateTime? | Set atomically on first use; token is single-use |
| ipHash | String? | |
| expiresAt | DateTime | issuedAt + 5 minutes |
| consumedAt | DateTime? | Set atomically on first verify attempt |
| createdAt | DateTime | |

Indexes: `UQ(nonce)`, `(expiresAt)`.
Rule: single-use; verification attempts consume the challenge even on failure (prevents brute force). Primary coordination also uses Redis; the table is the durable audit copy.

### 3.5 UserPreference (`DB-005`)
| Column | Type | Rules |
|---|---|---|
| userId | String | PK, FK → User.id |
| theme | Enum | `LIGHT`, `DARK`, `SYSTEM` (default `SYSTEM`) |
| language | String | BCP-47, default `en` |
| fiatCurrency | String? | nullable; default `null` until OD-012 confirms a currency list |
| saveConversations | Boolean | default true |
| analyticsOptIn | Boolean | default false |
| notifications | JSON? | nullable; default `null`; typed object matching NotificationPreference |
| updatedAt | DateTime | |

API read behaviour (Phase 9 Stage 2): if no row exists, the preferences API returns the approved defaults without inserting a row. A row is created on the first successful update. Setting `saveConversations` to `false` does not delete or hide existing AI conversations.

### 3.6 Contact (`DB-006`)
| Column | Type | Rules |
|---|---|---|
| id | String | PK |
| userId | String | FK, IDX |
| name | String | 1–80 chars, trimmed |
| address | String | Valid StrKey public key |
| network | Enum | Must match the user's active network |
| isTrusted | Boolean | default false |
| notes | String? | 0–280 chars |
| createdAt / updatedAt | DateTime | |

Constraints: `UQ(userId, address, network)` prevents duplicates; `UQ(userId, lower(name))` advisory (names can repeat? **Decision:** names must be unique per user to allow unambiguous AI lookup; app-level check plus unique index on `(userId, name)`).
Deletion: hard delete allowed; AI has SELECT only via a dedicated read service. Past payment intents keep a snapshot of recipient name/address, so deleting a contact does not change history.

### 3.7 SpendingLimit (`DB-007`) — per-asset model

This model is the single approved design (ADR-011). Limits are stored per asset, not in one row per user and not in JSON.

| Column | Type | Rules |
|---|---|---|
| id | String | PK |
| userId | String | FK → User.id, IDX |
| assetKey | String | Canonical asset key: `XLM` for native XLM, or `USDC:<issuer>` for USDC with the verified issuer |
| assetCode | String | `XLM` or `USDC` |
| assetIssuer | String? | null for native XLM; verified issuer for USDC |
| maxPerTransaction | Decimal(20,7) | Mandatory, > 0, in that asset's own units |
| dailyLimit | Decimal(20,7) | Mandatory, > 0, in that asset's own units |
| warningThresholdPct | Int | default 80, range 50–95 |
| createdAt / updatedAt | DateTime | |

Constraint: `UQ(userId, assetKey)`. One mandatory row for XLM and one mandatory row for USDC per user. Payments are limited only against their own asset; no fiat conversion or cross-asset mixing is used for limits. Changing a limit writes an `AuditLog` row and a `SecurityEvent`.

### 3.8 SpendingUsage (`DB-008`)

| Column | Type | Rules |
|---|---|---|
| id | String | PK |
| userId | String | FK, IDX |
| assetKey | String | `XLM` or `USDC:<issuer>` (matches `SpendingLimit.assetKey`) |
| usageDate | Date | UTC date (`YYYY-MM-DD`) |
| usedAmount | Decimal(20,7) | Committed usage for the day |
| reservedAmount | Decimal(20,7) | Currently held by open intents (not yet committed or released) |
| updatedAt | DateTime | |

Constraint: `UQ(userId, assetKey, usageDate)`. Available amount = `dailyLimit - usedAmount - reservedAmount`.

#### 3.8.1 Reservation, commit and release rules

- **Create:** on `POST /payments/intents/{id}/authorize`, in one `$transaction`, lock the row with `SELECT ... FOR UPDATE` (or use a conditional update) and check `usedAmount + reservedAmount + reserve <= dailyLimit` and `amount <= maxPerTransaction`. `reserve = amount + feeBuffer`. If the check fails, return `LIMIT_EXCEEDED` and change nothing. On success, add `reserve` to `reservedAmount`, store `reservedAmount`, `reservationAssetKey` and `reservedAt` on the `PaymentIntent`, set `authorizationExpiresAt = now + 5 min`, store the returned timebound limit in `authorizedTxMaxTime`, and set status `AWAITING_APPROVAL`. Concurrent requests are serialized by the row lock; tests must prove that parallel requests cannot exceed the limit.
- **Commit:** on verified success, in one `$transaction`, subtract the intent's `reservedAmount` from `SpendingUsage.reservedAmount` and add it to `usedAmount`, then mark `reservationReleasedAt`/`committedAt` on the intent. Commit once only.
- **Release:** release only through one guarded operation that sets `reservationReleasedAt` (with `WHERE reservationReleasedAt IS NULL`). A second release is a no-op. This makes duplicate requests and retries safe.
- **Unsigned expiry:** `expiresAt` is the deadline for `PREPARED` only. After `/authorize`, the unsigned deadline is `authorizationExpiresAt`. The `/signed` endpoint accepts a signed XDR only while `now < authorizationExpiresAt`; a valid signed XDR stores the envelope's actual `maxTime` as `txMaxTime` (it must be `> now` and `<= authorizedTxMaxTime`). Once the intent is `SIGNED`, `authorizationExpiresAt` no longer controls expiry or release.
- **Release conditions:** (a) user rejects in Freighter (`REJECTED_BY_USER`); (b) `AWAITING_APPROVAL` reaches `authorizationExpiresAt` without a valid signed XDR (`EXPIRED`); (c) a `SIGNED`, `SUBMITTED`, `PENDING_VERIFICATION` or `VERIFICATION_REQUIRED` intent reaches `EXPIRED` only after its actual `txMaxTime + 60 s` has passed and Horizon confirms no transaction with that hash on a validated ledger; (d) a verified ledger failure (`FAILED`). A reservation is **never** released while the signed transaction can still be included in a ledger, because that would allow a second payment to exceed the daily limit.
- **Do not release:** for `SIGNED` intents whose transaction timebounds have not yet passed, and for `SUBMITTED`, `PENDING_VERIFICATION` or `VERIFICATION_REQUIRED` intents. The reservation stays held until the outcome is known or the timebounds have passed and the hash is confirmed absent on a validated ledger.
- **Daily reset (00:00 UTC):** implemented by keying on `usageDate = UTC date of the attempt`. No scheduled job is required for correctness. A cleanup job prunes rows older than 400 days.
- **Reconciliation job:** a scheduled job (bounded, idempotent) runs at least every few minutes. It finds `AWAITING_APPROVAL` intents past `authorizationExpiresAt` and moves them to `EXPIRED` (release). It also finds `SIGNED`, `SUBMITTED`, `PENDING_VERIFICATION` or `VERIFICATION_REQUIRED` intents whose actual `txMaxTime + 60 s` has passed and queries Horizon by stored tx hash: if found, it continues verification; if absent on a validated ledger, it moves the intent to `EXPIRED` and releases the reservation. The job records a `PaymentEvent` for each transition. A test must cover browser close after signing but before broadcast.
- **No bypass:** releasing a reservation can only lower `reservedAmount`. It never changes `usedAmount`. A new payment always needs a new reservation.

### 3.9 AI Conversations (`DB-009`)

**AiConversation**
| Column | Type | Rules |
|---|---|---|
| id | String | PK |
| userId | String | FK, IDX |
| title | String | Auto-generated short title from first message, ≤ 80 chars |
| createdAt | DateTime | |
| updatedAt | DateTime | |
| deletedAt | DateTime? | Not used for user-visible conversation deletion. **Approved policy (UA-002):** deleting a conversation hard-deletes the row and its messages promptly. No 30-day soft-delete retention. Backup copies may exist until the provider backup retention window ends and are disclosed in the UI and [14-USER-GUIDE.md](./14-USER-GUIDE.md) §10. The actual backup retention period must be verified under OD-008 before any specific retention promise is made. |

**AiMessage**
| Column | Type | Rules |
|---|---|---|
| id | String | PK |
| conversationId | String | FK, IDX |
| role | Enum | `USER`, `ASSISTANT`, `TOOL` |
| content | Text | For assistant messages: validated text only; no HTML |
| structured | JSON? | Validated structured output (intent draft or clarification) |
| toolCalls | JSON? | Names + redacted args/results for read-only tools |
| createdAt | DateTime | |
| tokenCount | Int? | For cost/limit tracking |

Rules: when `saveConversations = false`, no conversation or message rows are created (request handled statelessly with client-supplied ephemeral history limited by server). Deleting a conversation or clearing all history deletes rows from active application storage promptly (approved policy UA-002; no specific backup period is stated until verified under OD-008). Deleting a conversation never deletes `PaymentIntent` or `TransactionRecord` rows; `PaymentIntent.conversationId` is set to null by referential action. Backup retention is a separate, disclosed period (see §7 and UA-002).

### 3.10 Payments (`DB-010`)

**PaymentIntent**
| Column | Type | Rules |
|---|---|---|
| id | String (UUID) | PK; also the payment intent ID |
| userId | String | FK, IDX |
| network | Enum | Must equal session network |
| sourceAddress | String | Session wallet address |
| recipientAddress | String | Validated StrKey |
| recipientName | String? | Contact snapshot name if any |
| assetCode | String | `XLM` or `USDC` |
| assetIssuer | String? | null for XLM; verified issuer for USDC |
| amount | Decimal(20,7) | > 0, asset precision enforced |
| memo | String? | ≤ 28 bytes UTF-8 (Stellar text memo) or chosen memo type |
| memoType | Enum? | `TEXT` (MVP) |
| status | Enum `PaymentStatus` | See §4 |
| source | Enum | `MANUAL`, `AI`, `PREFILLED` |
| idempotencyKey | String | Client-provided UUID; `UQ(userId, idempotencyKey)` |
| conversationId | String? | Reference only (SET NULL on conversation delete) |
| warnings | JSON | Warning codes computed at validation |
| feeStroops | Int? | Quoted fee for the prepared tx |
| txHash | String? | UQ (nullable) — set when signed/broadcast/verified |
| signedXdrHash | String? | SHA-256 hash of the signed XDR. The full XDR is not stored in the database (decision: the frontend keeps it for retry; the backend needs only the hash and the transaction on Horizon). |
| reservationAssetKey | String? | Asset key of the held reservation |
| reservedAmount | Decimal(20,7)? | Amount held for this intent (`amount + feeBuffer`) |
| reservedAt | DateTime? | When the reservation was created |
| reservationReleasedAt | DateTime? | Set once when the reservation is released or committed; guards against double release |
| committedAt | DateTime? | When the reservation moved to `usedAmount` after verified success |
| txMaxTime | DateTime? | Actual envelope `maxTime` stored at `/signed` (must be `> now` and `<= authorizedTxMaxTime`); used for post-signing expiry |
| failureReason | String? | Typed code + safe message |
| createdAt / updatedAt | DateTime | |
| preparedAt / authorizedAt / resolvedAt | DateTime? | Lifecycle timestamps |
| expiresAt | DateTime? | `PREPARED` expiry: createdAt + 10 minutes; not used after `/authorize` |
| authorizationExpiresAt | DateTime? | Set at `/authorize` to now + 5 minutes; unsigned deadline while `AWAITING_APPROVAL` and for `/signed` acceptance |
| authorizedTxMaxTime | DateTime? | Upper bound returned as `txMaxTime` by `/authorize`; must be `<= authorizationExpiresAt` |

Indexes: `UQ(userId, idempotencyKey)`, `(userId, createdAt desc)`, `(userId, status)`, `(txHash)`.

**PaymentEvent** (append-only lifecycle log)
| Column | Type | Rules |
|---|---|---|
| id | String | PK |
| paymentIntentId | String | FK, IDX |
| fromStatus | Enum? | |
| toStatus | Enum | |
| actor | Enum | `USER`, `SYSTEM`, `AI`, `NETWORK` |
| metadata | JSON | Redacted details |
| createdAt | DateTime | |

### 3.11 Transactions (`DB-011`)

**TransactionRecord** — unified record for the wallet's activity. Each row represents one Stellar operation that affects the wallet. Rows with `source = EXTERNAL` are created by the backend's history sync from Horizon (read-only observations). Rows with `source = ORBITPAY_AI` link to a `PaymentIntent`.

| Column | Type | Rules |
|---|---|---|
| id | String | PK |
| userId | String | FK, IDX |
| walletAddress | String | |
| network | Enum | |
| txHash | String | Stellar transaction hash |
| ledger | Int? | Sequence number of validated ledger |
| direction | Enum | `SENT`, `RECEIVED`, `OTHER` |
| counterparty | String? | Source/destination address |
| assetCode | String | |
| assetIssuer | String? | |
| amount | Decimal(20,7) | |
| feeAmount | Decimal(20,7)? | In XLM |
| memo | String? | |
| status | Enum | `SUCCESSFUL`, `FAILED`, `PENDING` (as observed) |
| source | Enum | `ORBITPAY_AI`, `EXTERNAL` |
| isOrbitPayAi | Boolean | derived from source for query simplicity |
| paymentIntentId | String? | FK → PaymentIntent.id, UQ |
| operationIndex | Int | Zero-based index of the relevant operation in the Stellar transaction |
| occurredAt | DateTime | Ledger close time |
| createdAt | DateTime | |

Constraint: `UQ(userId, network, txHash, operationIndex)`. `operationIndex` is mandatory. A transaction with two relevant payment operations (or two relevant assets) produces two rows, one for each operation index. This avoids netting different assets or directions in one row and makes history sync and verification upserts idempotent. The key includes `userId` so a sender and a recipient who both use OrbitPay AI can each keep their own `TransactionRecord` for the same on-chain operation. `paymentIntentId` stays unique, so one intent maps to at most one record.

**TransactionVerification**
| Column | Type | Rules |
|---|---|---|
| id | String | PK |
| transactionRecordId | String | FK, IDX |
| paymentIntentId | String? | FK |
| verifiedAt | DateTime | |
| ledger | Int | |
| horizonResult | JSON | Redacted result codes |
| checksPassed | JSON | `{hash, source, destination, amount, asset, memo, success}` booleans |
| outcome | Enum | `VERIFIED_SUCCESS`, `VERIFIED_FAILURE`, `NOT_FOUND` |

Append-only. A payment is only `Successful` when a verification row has `VERIFIED_SUCCESS` with all checks true.

### 3.12 Security and Audit (`DB-012`)

**SecurityEvent**
| Column | Type | Rules |
|---|---|---|
| id | String | PK |
| userId | String? | Nullable for pre-auth events (failed verify attempts keyed by wallet/ip) |
| type | String | e.g., `AUTH_CHALLENGE_ISSUED`, `AUTH_VERIFY_FAILED`, `SESSION_REVOKED`, `LIMIT_CHANGED`, `SUSPICIOUS_PAYMENT_BLOCKED`, `RATE_LIMIT_HIT`, `ACCOUNT_DELETE_REQUESTED` |
| severity | Enum | `INFO`, `WARNING`, `CRITICAL` |
| message | String | Safe, redacted |
| metadata | JSON | Redacted context (no tokens, keys, phrases) |
| ipHash | String? | Hashed |
| requestId | String? | |
| createdAt | DateTime | IDX |

**AuditLog**
| Column | Type | Rules |
|---|---|---|
| id | String | PK |
| userId | String? | |
| actor | Enum | `USER`, `SYSTEM`, `AI`, `SUPPORT` |
| action | String | Stable dotted name, e.g., `payment.intent.created`, `contact.deleted` |
| entityType | String | |
| entityId | String? | |
| before / after | JSON? | Redacted changed fields only |
| requestId | String? | |
| createdAt | DateTime | IDX |

Retention: **1 year** for both tables. The manual purge worker `npm run purge:audit-logs` deletes rows with `createdAt < cutoff` in bounded batches. Dry-run is the default; `--execute` is required for deletion. No scheduler or automatic cleanup is configured. Neither table stores private keys, recovery phrases, wallet passwords or auth tokens. `PaymentEvent`, `TransactionRecord` and `TransactionVerification` are never deleted by this worker.

### 3.13 Notifications (`DB-013`)
**Notification**: `id`, `userId`, `type`, `title`, `body`, `readAt?`, `createdAt`, `metadata JSON?`. `IDX(userId, createdAt desc)`.
**NotificationPreference**: stored in `UserPreference.notifications` JSON or its own table: `userId`, `paymentResults`, `limitWarnings`, `securityAlerts`, `productNews` (default false).

### 3.14 Support (`DB-014`)
**SupportTicket**: `id`, `userId`, `subject` (5–120 chars), `category` enum (`PAYMENT`, `WALLET`, `ACCOUNT`, `BUG`, `FEEDBACK`, `OTHER`), `status` enum (`OPEN`, `IN_PROGRESS`, `WAITING_FOR_USER`, `RESOLVED`, `CLOSED`), `createdAt`, `updatedAt`. `IDX(userId, status)`.
**SupportMessage**: `id`, `ticketId`, `sender` (`USER`, `SUPPORT`, `SYSTEM`), `body` (≤ 5,000 chars), `createdAt`.
**Feedback**: `id`, `userId?`, `type` (`FEEDBACK`, `BUG`), `message`, `pagePath?`, `createdAt`.

Rule: support forms warn users not to include secrets; server-side redaction/screening rejects messages containing private-key-like or recovery-phrase-like content.

## 4. Payment Status Enum

`PaymentStatus`:
`DRAFT`, `AWAITING_CLARIFICATION`, `PREPARED`, `AWAITING_APPROVAL`, `REJECTED_BY_USER`, `SIGNED`, `SUBMITTED`, `PENDING_VERIFICATION`, `SUCCESSFUL`, `FAILED`, `EXPIRED`, `VERIFICATION_REQUIRED`.

Valid transitions are defined in [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §10.1 and enforced in the Payments service. Only `PENDING_VERIFICATION → SUCCESSFUL` (or `VERIFICATION_REQUIRED → SUCCESSFUL` after later verification) is allowed when a matching `TransactionVerification(VERIFIED_SUCCESS)` exists.

## 5. Ownership and Validation Rules

| ID | Rule |
|---|---|
| DB-R-01 | Every repository method takes `userId` (and `network` where applicable) and filters by it. |
| DB-R-02 | Foreign keys use `onDelete: Cascade` only for child data that has no audit value (e.g., `AiMessage` → conversation, notification). Payment/audit records are never cascaded from User deletion; they are anonymized instead. |
| DB-R-03 | Prisma `$transaction` is required for: challenge consume, spending reservation create/commit/release, payment state transition + event, verification write + status update + transaction record upsert. |
| DB-R-04 | All text fields validated with Zod before write; lengths enforced in DB as well. |
| DB-R-05 | Addresses stored in canonical form (trimmed, StrKey checked). |
| DB-R-06 | Decimal fields validated (scale ≤ 7, > 0 where required). |
| DB-R-07 | No sensitive content in logs or `metadata` JSON. Redaction middleware runs before logging. |

## 6. Index Summary

- `wallets(address, network)` unique; `wallets(userId)`.
- `sessions(userId, revokedAt)`, `sessions(expiresAt)`.
- `contacts(userId, name)` unique, `contacts(userId, address, network)` unique.
- `payment_intents(userId, idempotencyKey)` unique, `(userId, createdAt)`, `(txHash)`.
- `transaction_records(userId, network, txHash, operationIndex)` unique; `(userId, occurredAt desc)`, `(txHash)`, `(userId, source)`, `(userId, assetCode)`.
- `security_events(userId, createdAt desc)`, `(createdAt)`.
- `audit_logs(userId, createdAt desc)`, `(createdAt)`.
- `ai_conversations(userId, updatedAt desc)`.
- `ai_messages(conversationId, createdAt)`.

## 7. Deletion and Retention

| Data | User delete | Retention / anonymization |
|---|---|---|
| AI conversations & messages | Hard delete via UI (delete one or "Clear all") | No application retention. **Approved policy (UA-002):** rows are removed promptly from active storage. Backup copies may remain until the backup retention period ends; this is disclosed. The specific period is verified under OD-008 before it is promised. |
| Contacts | Hard delete | No required retention |
| Preferences | Reset to defaults on account deletion | — |
| Payment intents & payment events | Hidden from user after account deletion; on-chain record exists | Retain for payment integrity/audit up to 1 year, then anonymize (remove `userId`, keep hash, amount, timestamps, network) |
| Transaction records & verifications | Same as above | Retain 1 year; on-chain data is public and cannot be deleted |
| Security events & audit logs | User cannot delete | Retain 1 year, then delete |
| Support tickets | Anonymize on request/account deletion | Retain up to 1 year unless required longer for legal reasons |
| Sessions | Revoked immediately on disconnect/account deletion | Deleted after expiry + 30 days |
| Account deletion | Soft delete → 30-day grace? **Decision:** immediate revocation + anonymization, as described in Settings UI; a documented explanation lists retained records | — |

Account deletion endpoint: revokes all sessions, sets `User.status = DELETED`, sets `deletedAt`, anonymizes `displayName` and ticket links according to the table above. See [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §5.

## 8. Migrations and Phase 3 Baseline

Phase 3 creates the Prisma schema for `User`, `Wallet`, `Session`, `AuthChallenge`, `UserPreference`, `AuditLog`, `SecurityEvent` and `SpendingLimit` base tables; later phases add the remaining models in the phase that first needs them. Every migration is reviewed and must not include destructive changes without explicit approval.

**Phase 3.2 schema foundation (2026-12-18):** the Prisma 7 schema is in `apps/api/prisma/schema.prisma`. The initial migration is `apps/api/prisma/migrations/20261218000000_init/migration.sql` and creates exactly those eight tables plus their enums, indexes and foreign keys. `SpendingLimit.max_per_transaction` and `daily_limit` use `DECIMAL(20,7)` with positive-value CHECK constraints; `warning_threshold_pct` is constrained to 50–95. Audit and security events use `ON DELETE SET NULL` instead of cascade so audit history is not silently removed. `UserPreference.fiat_currency` is nullable until OD-012 defines the currency list; no currency default is assumed. `AuthChallenge` has no user foreign key because it is created before authentication. The generated Prisma client is not committed. Runtime and migrations use one Supabase Session Pooler `DATABASE_URL` with `sslmode=require`; `DIRECT_URL` is not used.

**Phase 9 Stage 2 schema step (2026-12-19):** `apps/api/prisma/migrations/20261219010000_phase9_ai_conversations/migration.sql` adds the `AiMessageRole` enum (`USER`, `ASSISTANT`, `TOOL`), the `ai_conversations` and `ai_messages` tables, and the nullable `payment_intents.conversation_id` reference. `ai_conversations.user_id` cascades on user delete. `ai_messages.conversation_id` cascades on conversation delete and has the `ai_messages_token_count_non_negative` CHECK constraint (`NULL` or `>= 0`). `payment_intents.conversation_id` uses `ON DELETE SET NULL`, so deleting a conversation never deletes payment rows. Indexes are `ai_conversations(user_id, updated_at)`, `ai_messages(conversation_id, created_at)` and `payment_intents(conversation_id)`. The migration is additive only and does not modify existing tables or data except for adding the nullable payment reference column.

## 9. Open Database Questions

- Backup retention of deleted conversations: the deletion policy is approved under UA-002. The actual backup retention period must be verified under OD-008 before any specific retention promise is made; until then, no specific number is stated to users.
- Fiat-rate caching table is not planned for MVP; a short-lived cache (Redis) with TTL `FX_RATE_CACHE_TTL_SECONDS` is approved under UA-001; the provider and currency list remain open under OD-012.
