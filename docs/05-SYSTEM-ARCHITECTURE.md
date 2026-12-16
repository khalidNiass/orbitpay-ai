# OrbitPay AI — System Architecture

| Field | Value |
|---|---|
| Document ID | ORBIT-DOC-05 |
| Version | 1.0.0 |
| Status | Approved documentation baseline (2026-12-16) |
| Related documents | [04-TECHNOLOGY-STACK.md](./04-TECHNOLOGY-STACK.md), [06-DATABASE-DESIGN.md](./06-DATABASE-DESIGN.md), [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md), [08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md), [10-STELLAR-INTEGRATION.md](./10-STELLAR-INTEGRATION.md) |

## 1. Architecture Overview

OrbitPay AI is a **modular monolith** on the backend and a single-page React application on the frontend. The frontend is the only component that talks to Freighter and broadcasts signed Stellar transactions. The backend is the source of truth for authentication, AI orchestration, spending limits, payment records and independent verification.

Key trust boundaries:

1. **Browser** (untrusted input; holds public wallet session and in-memory access token).
2. **Freighter extension** (holds the user's secret; signs only after explicit user approval).
3. **Backend API** (trusted server; holds database, Redis and AI credentials; never signs).
4. **External services**: Stellar Horizon (account reads, transaction lookup and verification; the MVP uses no Soroban RPC), AI providers, Supabase, Upstash.
5. **Stellar network** (authoritative ledger).

## 2. Component Responsibilities

| Component | Responsibilities | Must not |
|---|---|---|
| Frontend (React/Vite) | Render UI; wallet session flow; validate forms; construct unsigned transactions with `@stellar/stellar-sdk`; request signing via Freighter; broadcast signed XDR; present verified results | Hold secrets; sign; trust AI output; mark unverified payments as successful |
| Backend API (Express) | Auth challenge/verify, sessions, users, contacts, limits, AI orchestration, payment intent persistence, authorization checks, idempotency, rate limiting, verification against Stellar, audit logging, support | Sign transactions; store private keys; trust client claims about payment outcome |
| AI module | Build constrained prompts, call AI provider through adapter, validate model output with the strict Zod schema, map it to the canonical API response, execute read-only tools | Modify contacts or limits, sign, submit, expose undocumented fields, bypass limits |
| Stellar integration module | Network config per environment, account/balance lookup, fee fetch, transaction decode, transaction/ledger verification, explorer URL building | Hold signing keys; store the asset allowlist in a database table (it is configuration) |
| Supabase PostgreSQL | Persistent relational data through Prisma | Be accessed directly from the frontend |
| Upstash Redis | Nonce/challenge storage, rate-limit counters, idempotency locks, short caches | Store sensitive secrets unencrypted |
| Freighter | Key custody, public key, network, challenge signing, transaction signing | Be automated or bypassed |
| AI providers | Natural-language interpretation to structured output | Receive raw secrets |

## 3. Backend Modules

| Module | Path (proposed) | Responsibilities | Owns tables |
|---|---|---|---|
| Authentication | `src/modules/auth` | Challenge generation, signature verification, sessions, token issue/refresh/revoke | `AuthChallenge`, `Session` |
| Users | `src/modules/users` | Profile, preferences, locale/theme, analytics opt-in, account deletion | `User`, `UserPreference` |
| Wallet | `src/modules/wallet` | Wallet identity record per network, wallet status, balance read proxies, wallet metadata | `Wallet` |
| AI | `src/modules/ai` | Provider adapter, conversation storage, tool execution, prompt safety | `AiConversation`, `AiMessage` |
| Payments | `src/modules/payments` | Payment intents, state machine, idempotency, authorization checks, verification requests | `PaymentIntent`, `PaymentEvent` |
| Stellar integration | `src/modules/stellar` | Horizon client, account/balance/fee fetch, asset allowlist (config module / `STELLAR_ASSET_ALLOWLIST`), signed-XDR decode and verify | None (allowlist is configuration, not a table) |
| Transactions | `src/modules/transactions` | Unified wallet activity (OrbitPay AI + external), filters, details, CSV export | `TransactionRecord`, `TransactionVerification` |
| Contacts | `src/modules/contacts` | Saved contacts CRUD, trusted flag, read-only lookup for AI | `Contact` |
| Spending limits | `src/modules/spending-limits` | Limit settings, atomic daily usage counters, reset at 00:00 UTC | `SpendingLimit`, `SpendingUsage` |
| Security | `src/modules/security` | Security events, warnings evaluation inputs, session listing/revocation, suspicious activity flags | `SecurityEvent` |
| Audit logging | `src/modules/audit` | Append-only audit log, redaction helpers, retention job | `AuditLog` |
| Notifications | `src/modules/notifications` | In-app notifications and preferences; email not in MVP | `Notification`, `NotificationPreference` |
| Support | `src/modules/support` | Help articles/FAQ content read, tickets, ticket messages, feedback, status | `SupportTicket`, `SupportMessage`, `Feedback` |

Module rule: a module exposes a typed service interface in `index.ts`; other modules call that interface, never another module's Prisma models directly.

## 4. Diagrams

### 4.1 Overall System Architecture

```mermaid
flowchart LR
    subgraph Browser["User Browser (Vercel-hosted SPA)"]
        UI["React UI"]
        State["Zustand + TanStack Query"]
        SDK["@stellar/stellar-sdk"]
        WA["Wallet Adapter"]
    end

    FW["Freighter Extension"]

    subgraph Backend["Backend API (Render, Express modular monolith)"]
        Auth["Auth / Users"]
        AI["AI Module"]
        Pay["Payments + Limits + Security"]
        Stel["Stellar Integration (verify only)"]
        Aud["Audit + Support + Notifications"]
    end

    subgraph Data["Data Services"]
        PG[("Supabase PostgreSQL")]
        Redis[("Upstash Redis")]
    end

    AIProv["AI Providers (primary + fallback)"]
    Horizon["Stellar Horizon"]
    StellarNet["Stellar Network"]

    UI --> State
    State -->|"HTTPS /api/v1 (Bearer access token)"| Auth
    State --> Pay
    State --> AI
    State --> Stel
    WA <-->|"public key, sign challenge, sign tx"| FW
    UI --> SDK
    SDK -->|"unsigned tx"| WA
    UI -->|"broadcast signed XDR"| Horizon
    Backend --> PG
    Backend --> Redis
    AI --> AIProv
    Stel --> Horizon
    Horizon --> StellarNet
    Aud --> PG
```

### 4.2 Authentication Flow

```mermaid
sequenceDiagram
    participant U as User
    participant FE as Frontend
    participant FW as Freighter
    participant API as Backend Auth Module
    participant R as Upstash Redis
    participant DB as PostgreSQL

    U->>FE: Click Connect Wallet
    FE->>FW: requestAccess() / getAddress() (official Freighter names; OD-004 confirms adapter details)
    FW-->>FE: Public key G...
    FE->>API: POST /api/v1/auth/challenge {publicKey, network, purpose: "LOGIN"}
    API->>API: Validate public key format, supported network and purpose
    API->>R: Store nonce hash with 5-min TTL (single-use)
    API-->>FE: {challengeId, purpose, message, expiresAt}
    FE->>FW: signMessage(message)
    FW-->>U: Show challenge message and request approval
    U->>FW: Approve signature
    FW-->>FE: signedMessage (base64 Ed25519 signature, SEP-53)
    FE->>API: POST /api/v1/auth/verify {challengeId, publicKey, network, purpose: "LOGIN", signedMessage}
    API->>R: Consume nonce atomically (must exist and be unused)
    API->>API: Verify SEP-53 signature against SHA-256(prefix + challenge message) and public key
    API->>DB: Upsert User + Wallet (walletAddress, network)
    API->>DB: Create Session (7-day)
    API->>R: Store session/refresh metadata
    API-->>FE: Set refresh cookie (HttpOnly, Secure, SameSite) + access token + user
    FE-->>U: Navigate to /dashboard
```

### 4.3 AI Payment Preparation Flow

```mermaid
sequenceDiagram
    participant U as User
    participant FE as Frontend
    participant API as AI Module
    participant Screen as Secret Screening
    participant DB as PostgreSQL
    participant Prov as AI Provider
    participant Tools as Read-only Tools

    U->>FE: "Send 25 USDC to Alice"
    FE->>API: POST /api/v1/ai/messages {message, conversationId?}
    API->>API: Rate-limit + validate request (length 1-2000)
    API->>Screen: Screen message and tool arguments before provider transmission, logging or storage
    alt Likely secret detected
        Screen-->>API: Secret detected (blocked)
        API-->>FE: Canonical REFUSAL response, reasonCode SECRET_INPUT (07 §9.2)
        Note over API,DB: No provider call. No secret is stored or logged.
    else No secret detected
        Screen-->>API: Screening passed
        API->>DB: Load conversation context (if saving enabled)
        API->>Prov: Chat request with system prompt, tools, strict output schema
        Prov-->>API: Tool call or raw JSON output
        API->>Tools: Run read-only lookup (session-scoped); screen tool arguments first
        Tools-->>API: Contact match or none
        API->>Prov: Tool result
        Prov-->>API: Raw structured output
        API->>API: Validate raw output with strict internal AiModelOutputSchema (09 §4); reject invalid output
        API->>API: Domain validation (allowlist, address, amount, limits preview, warnings; no reservation)
        API->>API: Map to canonical transport response (07 §9.2) and validate strict transport schema
        API->>DB: Save validated message + draft (if saving enabled)
        API-->>FE: Canonical API transport response (07 §9.2)
        FE-->>U: Render message + PaymentIntentCard
    end
```

### 4.4 Payment Authorization and Signing Flow

```mermaid
sequenceDiagram
    participant U as User
    participant FE as Frontend
    participant API as Payments Module
    participant DB as PostgreSQL
    participant SDK as Stellar SDK (frontend)
    participant FW as Freighter

    U->>FE: Open Send Payment (prefilled from draft or manual)
    FE->>API: POST /api/v1/payments/intents {recipient, amount, asset, memo, idempotencyKey}
    API->>API: Validate input, ownership, asset allowlist, limits preview (no reservation)
    API->>DB: Create PaymentIntent (PREPARED) + warnings; expiresAt = now + 10 min
    API-->>FE: PREPARED intent with warnings, limits preview, expiresAt
    FE-->>U: Dedicated Review screen
    U->>FE: Click "Approve in Freighter"
    FE->>API: POST /api/v1/payments/intents/{id}/authorize
    API->>API: Re-check PREPARED, expiresAt, limits, balance, idempotency, kill switch
    API->>DB: $transaction: lock SpendingUsage row; reserve amount + feeBuffer; set AWAITING_APPROVAL, authorizationExpiresAt = now + 5 min, authorizedTxMaxTime = txMaxTime, reservedAmount/reservedAt/reservationAssetKey; write PaymentEvent
    API-->>FE: {authorizationExpiresAt, txMaxTime, intent, networkPassphrase, baseFeeStroops, sequence}
    Note over FE: authorizationExpiresAt = now + 5 min; returned txMaxTime is no later than authorizationExpiresAt
    FE->>SDK: Build unsigned tx with returned sequence, fee and networkPassphrase; one payment op; maxTime = returned txMaxTime
    FE->>FW: signTransaction(xdr, {networkPassphrase, address})
    FW-->>U: Show transaction details; approve or reject
    alt User rejects
        FW-->>FE: Rejected
        FE->>API: POST /api/v1/payments/intents/{id}/reject
        API->>DB: Status REJECTED_BY_USER; release reservation (guarded, once); write PaymentEvent
        API-->>FE: Rejected by user
    else User approves
        FW-->>FE: Signed XDR
        FE->>API: POST /api/v1/payments/intents/{id}/signed {signedXdr}
        API->>API: Decode XDR (never sign): single payment op; source, destination, asset code+issuer, amount, memo, fee, network; maxTime above 0 and no later than txMaxTime, and still in future; at least one signature verifies against session wallet public key
        alt Valid signed XDR before authorizationExpiresAt
            API->>DB: Store txHash, signedXdrHash, envelope maxTime as txMaxTime; status SIGNED; hold reservation; write PaymentEvent
            API-->>FE: SIGNED
        else XDR mismatch before authorizationExpiresAt
            API-->>FE: 422 XDR_MISMATCH
            Note over API,DB: No state change and no release. The intent stays AWAITING_APPROVAL until authorizationExpiresAt.
        else authorizationExpiresAt has passed
            API->>DB: Status EXPIRED; release reservation (guarded, once); write PaymentEvent
            API-->>FE: 409 INTENT_EXPIRED
        end
    end
```

### 4.5 Transaction Submission and Verification Flow

```mermaid
sequenceDiagram
    participant FE as Frontend
    participant Horizon as Stellar Horizon
    participant API as Payments / Stellar Module
    participant DB as PostgreSQL
    participant Net as Stellar Network

    FE->>Horizon: POST /transactions {signedXdr}
    alt Horizon accepts broadcast
        Horizon-->>FE: Hint: hash and ledger/pending
        FE->>API: POST /api/v1/payments/intents/{id}/submitted {txHash, outcomeHint: ACCEPTED}
    else Horizon rejects or returns an error
        Horizon-->>FE: Hint: error (e.g., tx_bad_seq, op_underfunded)
        FE->>API: POST /api/v1/payments/intents/{id}/submitted {txHash, outcomeHint: ERROR, errorCode}
        Note over FE,API: A broadcast rejection is a hint only. It does not move the intent to FAILED and does not release the reservation.
    end
    API->>DB: Verify txHash matches stored signed hash; transition SIGNED to SUBMITTED to PENDING_VERIFICATION; hold reservation; write PaymentEvent
    API-->>FE: PENDING_VERIFICATION
    loop Poll /verify until final outcome or STELLAR_VERIFICATION_WINDOW_SECONDS ends
        API->>Horizon: GET /transactions/{hash}
        Horizon->>Net: Validated ledger state
        Horizon-->>API: Transaction + result (or not found)
        API->>API: Verify hash, validated closed ledger, successful, source, destination, amount, asset, memo
    end
    alt Verified success
        API->>DB: Save TransactionVerification(VERIFIED_SUCCESS); upsert TransactionRecord; status SUCCESSFUL; commit reservation; write PaymentEvent
        API-->>FE: SUCCESSFUL (verified)
    else Verified ledger failure
        API->>DB: Save TransactionVerification(VERIFIED_FAILURE); status FAILED; release reservation; write PaymentEvent
        API-->>FE: FAILED (verified)
    else Not found after verification window
        API->>DB: Status VERIFICATION_REQUIRED; reservation stays held; write PaymentEvent
        API-->>FE: VERIFICATION_REQUIRED (not success)
    end
    Note over API,DB: Later results: SUCCESSFUL commits; FAILED releases. Reservations for SIGNED, SUBMITTED, PENDING_VERIFICATION or VERIFICATION_REQUIRED release only after txMaxTime + 60 s has passed AND Horizon confirms the hash is absent on a validated ledger; the intent then becomes EXPIRED. The reconciliation job enforces this.
```

> Verification is authoritative only from the backend's Horizon query. The frontend's broadcast response is a hint, not proof. A SIGNED intent that is never broadcast holds its reservation until `txMaxTime + 60 s` passes and the reconciliation job confirms the hash is absent.

### 4.6 Database Relationships

```mermaid
erDiagram
    User ||--|| Wallet : "has (per network)"
    User ||--o{ Session : "has"
    User ||--o{ AuthChallenge : "requests"
    User ||--|| UserPreference : "has"
    User ||--o{ Contact : "owns"
    User ||--o{ SpendingLimit : "configures per asset"
    User ||--o{ SpendingUsage : "accumulates"
    User ||--o{ AiConversation : "starts"
    AiConversation ||--o{ AiMessage : "contains"
    User ||--o{ PaymentIntent : "creates"
    PaymentIntent ||--o{ PaymentEvent : "records"
    PaymentIntent ||--o| TransactionRecord : "produces"
    TransactionRecord ||--o{ TransactionVerification : "has"
    User ||--o{ SecurityEvent : "triggers"
    User ||--o{ AuditLog : "has"
    User ||--o{ Notification : "receives"
    User ||--o{ SupportTicket : "opens"
    SupportTicket ||--o{ SupportMessage : "contains"
    User ||--o{ Feedback : "submits"
```

Detailed columns, indexes and constraints are in [06-DATABASE-DESIGN.md](./06-DATABASE-DESIGN.md).

### 4.7 Deployment Architecture

```mermaid
flowchart TB
    subgraph User["Users"]
        Browser["Browser + Freighter"]
    end

    subgraph Vercel["Vercel"]
        App["Frontend SPA app.example.com (OD-007)"]
    end

    subgraph Render["Render"]
        API1["Backend API api.example.com (OD-007)"]
    end

    subgraph Supabase["Supabase"]
        PG[("PostgreSQL")]
    end

    subgraph Upstash["Upstash"]
        R[("Redis")]
    end

    AIp["AI Providers"]
    H["Stellar Horizon"]
    GH["GitHub Actions CI"]

    Browser -->|HTTPS| App
    App -->|HTTPS API| API1
    Browser -->|Freighter extension| Browser
    Browser -->|broadcast signed XDR| H
    API1 -->|Prisma TLS| PG
    API1 -->|TLS| R
    API1 --> AIp
    API1 --> H
    GH -->|build + deploy hooks| Vercel
    GH -->|deploy hook / auto-deploy| Render
```

### 4.8 Mainnet Release Process

```mermaid
flowchart TD
    A["Testnet complete: all phases done"] --> B["Phase 9 test suite passes (unit, API, E2E, security)"]
    B --> C["Real Testnet end-to-end payment evidence collected"]
    C --> D["Deployment checks pass on staging/Testnet"]
    D --> E["Manual review checklist signed by owner"]
    E --> F{"Explicit written approval to enable Mainnet?"}
    F -->|No| G["Stay on Testnet. Stop."]
    F -->|Yes| H["Provision separate Mainnet env: credentials, DB, Redis namespace, env vars including PAYMENTS_ENABLED and operator-set MAINNET_APPROVAL_FLAG"]
    H --> I["Verify Mainnet USDC issuer + allowlist (official sources)"]
    I --> J["Set STELLAR_NETWORK=mainnet; startup validates MAINNET_APPROVAL_FLAG (fail closed); run smoke tests"]
    J --> K["Post-release monitoring + incident rollback switch"]
    K --> L["Serious payment security incident: disable new payment preparation and submission immediately"]
```

Automated tests or CI must never set `STELLAR_NETWORK=mainnet`, set `MAINNET_APPROVAL_FLAG` or activate Mainnet. If `STELLAR_NETWORK=mainnet` and `MAINNET_APPROVAL_FLAG` is missing, empty, unreadable or does not exactly match the approved operator-set value, startup fails closed. This applies in every `NODE_ENV`. If `PAYMENTS_ENABLED` is missing, invalid or unreadable, payments fail closed. See [13-DEPLOYMENT-GUIDE.md](./13-DEPLOYMENT-GUIDE.md).

## 5. Cross-Cutting Architecture Rules

| ID | Rule |
|---|---|
| ARCH-001 | Frontend broadcasts transactions; backend verifies. Backend never broadcasts signed user payments and never signs. |
| ARCH-002 | Every backend query and mutation is scoped by `userId` derived from the verified session, never from request body. |
| ARCH-003 | The network (`testnet`/`mainnet`) is a first-class identity attribute: a wallet address is one account per network. Sessions and records never cross networks. |
| ARCH-004 | All AI model output passes the strict Zod schema in [09-AI-ASSISTANT-SPECIFICATION.md](./09-AI-ASSISTANT-SPECIFICATION.md) §4 before the domain layer sees it. The server then maps it to the canonical transport response in [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §9.2. Undocumented fields are never returned. |
| ARCH-005 | Payment state transitions are enforced by a server-side state machine; invalid transitions return typed errors. |
| ARCH-006 | Redis is used for ephemeral coordination; PostgreSQL remains the source of truth. |
| ARCH-007 | Every request has a `requestId` propagated into logs and error responses. |
| ARCH-008 | Long-running operations (verification polling, CSV generation beyond limits) run in bounded async tasks with timeouts. |
| ARCH-009 | A global kill switch (`PAYMENTS_ENABLED=false` or DB flag) disables new payment preparation and submission. |
| ARCH-010 | No direct frontend access to Supabase database or service credentials. |

## 6. Request Context (backend)

Every authenticated request carries:

```
requestId, userId, walletId, walletAddress, network, sessionId, role, timestamp
```

The context is attached by middleware after token verification and used by services for ownership checks and audit records.

## 7. Failure Handling Summary

| Failure | Behaviour |
|---|---|
| AI provider down | Try fallback provider; if both fail, return a clear error; user can still pay manually on Send Payment. |
| Horizon unavailable | Balances marked unavailable; payment preparation blocked with a clear message where fee/sequence needed. |
| Redis unavailable | Auth challenges, rate limits and revoked-session checks fail closed for sensitive operations. Session validation falls back to the PostgreSQL `Session` row (`revokedAt`, `expiresAt`) when the Redis deny-list is unavailable. A revoked session can never become valid again because the database is the source of truth. Read endpoints degrade per policy. |
| Database unavailable | 503 with retry; no partial payment state. |
| Logout or disconnect request fails (timeout, network error, 5xx) | Client clears local wallet and session state immediately. It retries logout safely (idempotent endpoint) and records that the server session is not yet confirmed ended. The session still expires at its 7-day absolute limit. The UI shows the honest "not confirmed" notice and a retry action (see [08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md) §4.6). |
| Wallet account or network changes in Freighter | Account change: the app clears state, calls logout and returns to Landing. Network change: payment preparation and signing are blocked with a blocking warning. The app also re-reads address and network before each signing request. |
| Frontend broadcast fails or is rejected | The broadcast response is a hint only. A signed intent stays `SIGNED` until `/submitted` moves it to `SUBMITTED` and then `PENDING_VERIFICATION`; the reservation stays held. The user can retry broadcast of the same signed XDR. A broadcast rejection alone never causes `FAILED` or releases the reservation. |
| Verification timeout | `Verification required`; background verification continues and updates when resolved. |
