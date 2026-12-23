# OrbitPay AI — API Specification

| Field | Value |
|---|---|
| Document ID | ORBIT-DOC-07 |
| Version | 1.0.0 |
| Status | Approved documentation baseline (2026-12-16) |
| Related documents | [05-SYSTEM-ARCHITECTURE.md](./05-SYSTEM-ARCHITECTURE.md), [06-DATABASE-DESIGN.md](./06-DATABASE-DESIGN.md), [08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md), [09-AI-ASSISTANT-SPECIFICATION.md](./09-AI-ASSISTANT-SPECIFICATION.md) |

## 1. Conventions

- Base path: `/api/v1`. OpenAPI document served at `/api/docs` (non-production, or protected in production).
- Content type: `application/json`. Errors follow one envelope.
- Auth: `Authorization: Bearer <accessToken>` (short-lived, 15 min) + refresh token in `HttpOnly; Secure; SameSite=Strict` cookie scoped to `/api/v1/auth`.
- **Same-site requirement:** because the refresh cookie is `SameSite=Strict`, the web app and the API must be served from the same registrable domain (for example, `app.<domain>` and `api.<domain>`; OD-007). Default Vercel (`*.vercel.app`) and Render (`*.onrender.com`) hostnames are different sites and will not send this cookie. See [08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md) §4.5 and [13-DEPLOYMENT-GUIDE.md](./13-DEPLOYMENT-GUIDE.md) §3.
- Every authenticated request is bound to the session's `userId`, `walletAddress` and `network`. The server never accepts a `userId` from the client.
- Request ID header: `X-Request-Id` (generated if absent or invalid; safe characters and at most 128 characters), echoed in responses and errors. Phase 3.1 uses `req_` + UUID when generating an ID.
- All list endpoints: `page` (default 1), `limit` (default 20, max 100) with `{ data, meta: { page, limit, total, totalPages } }`.
- All timestamps ISO 8601 UTC.
- All money values are strings with fixed decimals (e.g., `"25.0000000"` for Stellar assets; display formatting is a frontend concern).
- Idempotency: mutating payment endpoints require `Idempotency-Key` header (UUID v4) or body `idempotencyKey`; duplicates return the original response with `200` and `Idempotent-Replay: true`.
- Rate limits: per endpoint class and per user/IP; limits return `429` with `Retry-After` (see [08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md) §7).

### Requirement IDs: API-001 … API-021

| ID | Area |
|---|---|
| API-001 | Error envelope and codes |
| API-002 | Auth: challenge |
| API-003 | Auth: verify |
| API-004 | Auth: session / refresh / logout |
| API-005 | Users and preferences |
| API-006 | Wallet info and balances |
| API-007 | Contacts |
| API-008 | Spending limits and usage |
| API-009 | AI conversations |
| API-010 | AI chat message |
| API-011 | Payment intent create |
| API-012 | Payment intent read / list |
| API-013 | Payment authorization (pre-sign) |
| API-014 | Payment reject |
| API-015 | Payment signed XDR registration |
| API-016 | Payment submitted / verify |
| API-017 | Transactions list / detail / export |
| API-018 | Security activity log and notifications |
| API-019 | Support, feedback, status |
| API-020 | Health and readiness |
| API-021 | Fiat estimates (read-only) |

## 2. Error Envelope (API-001)

```json
{
  "error": {
    "code": "LIMIT_EXCEEDED",
    "message": "This payment exceeds your daily USDC limit.",
    "details": { "asset": "USDC", "remaining": "12.5000000" },
    "requestId": "req_01H..."
  }
}
```

Standard codes:

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Schema/format error; `details.issues` lists fields |
| 400 | `EXPORT_TOO_LARGE` | CSV export would exceed the 10,000 row limit |
| 401 | `UNAUTHENTICATED` | Missing/invalid/expired access token |
| 401 | `INVALID_SIGNATURE` | Auth challenge signature failed SEP-53 verification (generic failure; details not disclosed) |
| 401 | `SESSION_REVOKED` | Session no longer valid |
| 403 | `FORBIDDEN` | Ownership or policy denial |
| 404 | `NOT_FOUND` | Resource absent or not owned |
| 409 | `CONFLICT` | State conflict (e.g., invalid transition) |
| 409 | `IDEMPOTENCY_CONFLICT` | Same key, different payload |
| 413 | `PAYLOAD_TOO_LARGE` | Request body exceeds the configured JSON limit (100 KB in Phase 3.1) |
| 422 | `UNPROCESSABLE` | Semantically invalid (e.g., invalid address) |
| 429 | `RATE_LIMITED` | Include `Retry-After` |
| 429 | `AI_RATE_LIMITED` | AI rate limit or daily AI message cap reached; include `Retry-After` |
| 503 | `NETWORK_UNAVAILABLE` | Upstream Stellar unavailable |
| 503 | `AI_UNAVAILABLE` | Primary and fallback AI providers unavailable, or output could not be validated safely |
| 503 | `PAYMENTS_DISABLED` | Kill switch active |
| 503 | `DATABASE_UNAVAILABLE` | Database is unavailable; returns a safe generic message |
| 503 | `RATE_LIMIT_UNAVAILABLE` | Rate-limit dependency (Redis) is not configured or unavailable; rate-limited operations fail closed |

Payment-specific codes: `INVALID_RECIPIENT`, `UNSUPPORTED_ASSET`, `AMOUNT_INVALID`, `INSUFFICIENT_BALANCE`, `LIMIT_EXCEEDED`, `WRONG_NETWORK`, `INTENT_EXPIRED`, `INTENT_NOT_SIGNED`, `XDR_MISMATCH`, `DUPLICATE_PAYMENT`, `VERIFICATION_PENDING`, `VERIFICATION_FAILED`, `WALLET_MISMATCH`.

Phase 3.1 implements the envelope with `NOT_FOUND` (404), `VALIDATION_ERROR` (400, including malformed JSON), `PAYLOAD_TOO_LARGE` (413) and `INTERNAL_ERROR` (500). Phase 3.2 adds a typed error model with HTTP statuses for all standard codes, reusable Zod validation helpers that return safe `details.issues` without raw input values, and `RATE_LIMIT_UNAVAILABLE` for fail-closed rate limiting. Error responses never include stack traces or raw internal error messages; production errors use a generic `INTERNAL_ERROR` message.

## 3. Health (API-020)

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/v1/health` | None | Liveness: HTTP 200 `{ status: "ok", version, timestamp }`. |
| GET | `/api/v1/ready` | None | Readiness. Phase 3.2 checks the real database (`SELECT 1`) and Redis (`PING`). Returns HTTP 200 `{ status: "ready", version, timestamp, checks: { configuration: "ok", database: "ok", redis: "ok" }, notes: [] }` only when both are available. Otherwise returns HTTP 503 with `status: "not_ready"`, `database: "ok" | "unavailable"`, `redis: "ok" | "unavailable" | "not_configured"` and a safe note. Does not expose secrets or connection details. |

**Phase 3.2 readiness rules:** PostgreSQL and Redis are checked with bounded timeouts and fail closed. Redis is optional at startup for availability; when Redis environment variables are absent, readiness reports `redis: "not_configured"` and HTTP 503. When Redis is configured, the client starts connecting during API startup, queues rate-limit commands while the connection is in progress, and uses bounded reconnect retries (3 attempts). If Redis is genuinely unavailable or retries are exhausted, readiness reports `redis: "unavailable"` and rate-limited routes return 503 `RATE_LIMIT_UNAVAILABLE`. Health (`/api/v1/health`) remains liveness-only. Rate limiting is implemented as reusable base middleware and is not mounted on health, readiness or docs routes.

**OpenAPI docs:** `GET /api/docs` returns `apps/api/openapi.json` in development and test only. In production the route is not mounted and returns the standard 404 envelope. The spec currently covers `/api/v1/health`, `/api/v1/ready` and `/api/docs`; later phases add their endpoints.

## 4. Auth and Session (API-002 – API-004)

> **Phase 5 implementation note (2026-12-18):** The implemented endpoints are mounted under `/api/v1/auth` and cover the `LOGIN` flow only: `POST /challenge`, `POST /verify`, `POST /refresh`, `POST /logout` and `GET /sessions`. Challenges are stored in PostgreSQL (`AuthChallenge`) and consumed atomically with an `updateMany` condition (`consumedAt` null and not expired) before signature checks; expiry is five minutes. `POST /verify` returns `{ accessToken, expiresAt, sessionExpiresAt, user }` and sets the `orbit_refresh` cookie (`HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth; Max-Age=604800`). Refresh rotates the opaque token atomically; logout is idempotent and revokes the session row (`revokedAt`, `revokedReason = USER_DISCONNECT`). Refresh and logout require the exact `APP_ORIGIN` header. Rate limits: challenge 10/min/IP and 20/hour/wallet; verify 10/min/IP and 5/15min/wallet; refresh and logout 30/min/IP; missing or failed rate-limit store returns `503 RATE_LIMIT_UNAVAILABLE`. `purpose = ACCOUNT_DELETE`, `DELETE /api/v1/auth/sessions`, `reauthToken` and the TLS/Redis deny-list details from the original baseline remain planned for a later approved increment. The OpenAPI document `apps/api/openapi.json` records these paths and schemas.

### 4.1 `POST /auth/challenge` (API-002)
Request: `{ "publicKey": "G...", "network": "testnet", "purpose": "LOGIN" }`
- `purpose` is optional and defaults to `LOGIN`. Allowed values: `LOGIN` and `ACCOUNT_DELETE` (re-auth for account deletion, §5).
Validation: valid StrKey public key; `network` must match the server's configured enabled network (or rejected with `WRONG_NETWORK` if that network is disabled); `purpose` must be allowed for this endpoint.
Server: rate limit (10/min/IP, 20/hour/key); create nonce; store in Redis (5 min TTL) and `AuthChallenge` with the purpose; bind the challenge ID to the public key, network and purpose.
Response `200`:
```json
{
  "challengeId": "uuid",
  "purpose": "LOGIN",
  "message": "orbitpay.example.app wants you to sign in with your Stellar account.\n\nAddress: G...\nNetwork: Testnet\nPurpose: LOGIN\nNonce: <random>\nIssued At: 2026-12-16T10:00:00Z\nExpiration: 2026-12-16T10:05:00Z\n\nThis request does not move funds.",
  "expiresAt": "2026-12-16T10:05:00Z"
}
```
The message includes domain (anti-phishing), exact network, purpose, nonce and timestamps. The server stores the exact message string and signs nothing. The frontend passes this exact message string to Freighter `signMessage`. Freighter signs it as a SEP-53 message: `SHA-256("Stellar Signed Message:\n" + UTF-8(message))`. The exact Freighter response shape and encoding are confirmed in Phase 5 (OD-004).

### 4.2 `POST /auth/verify` (API-003)
Request: `{ "challengeId", "publicKey", "network", "purpose": "LOGIN", "signedMessage": "<base64>" }`
Server:
1. Consume the challenge atomically (reject if missing, expired, already consumed, or if public key, network or purpose does not match the stored challenge).
2. Decode `signedMessage` from base64 and require exactly 64 bytes of Ed25519 signature. Reject any other length or encoding.
3. Rebuild the canonical SEP-53 payload from the stored message: `UTF-8("Stellar Signed Message:\n") || UTF-8(message)`, then compute `messageHash = SHA-256(canonicalPayload)`.
4. Verify the 64-byte Ed25519 signature against `messageHash` with the challenge public key using the official Stellar SDK or a vetted Ed25519 implementation (procedure in [08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md) §4.2; test vector in [12-TESTING-AND-QA.md](./12-TESTING-AND-QA.md) §3.4).
5. Never verify against raw message bytes. Details of the verification procedure must not be disclosed in error responses.
Response `200`:
```json
{
  "accessToken": "<JWT, 15 min>",
  "expiresAt": "...",
  "user": { "id": "uuid", "walletAddress": "G...", "network": "testnet", "createdAt": "..." }
}
```
When `purpose = ACCOUNT_DELETE`, the response also includes:
```json
{ "reauthToken": "<opaque one-time token>", "reauthExpiresAt": "..." }
```
The `reauthToken` is 32 random bytes, valid for 5 minutes, single-use, stored only as an HMAC-SHA256 hash, and bound to `userId`, `sessionId`, `walletAddress`, `network`, `challengeId` and `purpose = ACCOUNT_DELETE`. A LOGIN challenge never returns `reauthToken`.

Plus `Set-Cookie: orbit_refresh=<opaque>; HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth; Max-Age=604800`. The app and API must share a registrable domain for this cookie (§1).
Failure: `401 INVALID_SIGNATURE` (generic); increment failure counter; log `AUTH_VERIFY_FAILED`.

### 4.3 `POST /auth/refresh` (API-004)
Uses refresh cookie only. Rotates refresh token (single use). Returns new access token; sets new cookie.
Failure: `401 SESSION_REVOKED` and clears cookie.

### 4.4 `POST /auth/logout` (API-004)
Revokes current session immediately; clears cookie. Response `204`. Idempotent.

### 4.5 `DELETE /auth/sessions` (API-004)
Revokes all sessions for user except optionally the current one (`?keepCurrent=true`). Response `200 { revoked: n }`.

### 4.6 `GET /auth/sessions` (API-004)
Lists active sessions: id (opaque suffix), createdAt, lastUsedAt, expiresAt, current flag. No raw tokens or IPs.

## 5. Users and Preferences (API-005)

| Method | Path | Description |
|---|---|---|
| GET | `/users/me` | `{ id, walletAddress, network, createdAt, preferences }` |
| PATCH | `/users/me` | Update `displayName` (optional, ≤ 60 chars) |
| GET | `/users/me/preferences` | Preferences object |
| PATCH | `/users/me/preferences` | Partial update: `theme`, `language`, `fiatCurrency`, `saveConversations`, `analyticsOptIn`, `notifications` |
| DELETE | `/users/me` | Delete account/data. Requires typed `confirmation: "DELETE"` and a valid `reauthToken` in the body: `{ "confirmation": "DELETE", "reauthToken": "..." }`. Requires a fresh re-authentication first: (1) `POST /auth/challenge` with `purpose: "ACCOUNT_DELETE"`; (2) sign the exact message in Freighter (SEP-53); (3) `POST /auth/verify` with `purpose: "ACCOUNT_DELETE"` and the same `signedMessage`; (4) server returns `reauthToken`. The token must belong to the current session, wallet address and network, must not be expired, and must not have been used. The server consumes it atomically on success and rejects reuse with `401 UNAUTHENTICATED` or `409 CONFLICT`. On success: revokes all sessions, sets `User.status = DELETED` and `deletedAt`, anonymizes data as per [06-DATABASE-DESIGN.md](./06-DATABASE-DESIGN.md) §7, and returns `202 { deleted: true, retained: [...] }`. |

### 5.1 Phase 9 Stage 2 preferences implementation (2026-12-19)

Implemented endpoints (mounted under `/api/v1/users`, bearer authentication required, user taken only from the authenticated session):

- `GET /api/v1/users/me/preferences` — returns `{ theme, language, fiatCurrency, saveConversations, analyticsOptIn, notifications }`. If no database row exists, returns the defaults `{ theme: "SYSTEM", language: "en", fiatCurrency: null, saveConversations: true, analyticsOptIn: false, notifications: null }` without inserting a row.
- `PATCH /api/v1/users/me/preferences` — strict partial object with at least one field. Allowed fields: `theme` (`LIGHT`, `DARK`, `SYSTEM`), `language` (exactly `en`), `fiatCurrency` (`null` or exactly three uppercase letters), `saveConversations` (boolean), `analyticsOptIn` (boolean), `notifications` (`null` or an object with exactly the boolean fields `paymentResults`, `limitWarnings`, `securityAlerts`, `productNews`). Unknown fields, invalid types or values and empty bodies return `400 VALIDATION_ERROR` in the standard error envelope. Unspecified fields keep their existing values. Nullable fields can be set to `null`. Changing `saveConversations` to `false` does not delete or hide existing conversations. Returns the updated preferences object.

Both endpoints return `401 UNAUTHENTICATED` without a valid session. Database failures return `503 DATABASE_UNAVAILABLE` with a safe generic message. Raw database errors and preference values are not logged or returned. No conversation endpoints or AI message persistence changes are included in this increment.

## 6. Wallet (API-006)

| Method | Path | Description |
|---|---|---|
| GET | `/wallet` | Active wallet record: address, network, provider, connected status |
| GET | `/wallet/balances` | Live balances from Horizon for the session address. Response: `{ address, network, balances: [{ assetCode, assetIssuer, balance, assetType }], xlm: {...}, usdc: {...}, other: [...], fetchedAt, stale }` |
| GET | `/wallet/network-status` | `{ network, horizonReachable, networkPassphrase, checkedAt }` |
| GET | `/wallet/account-exists?address=` | Whether recipient account exists on the session network (read-only helper; rate-limited) |

Balances are fetched from Stellar Horizon on the backend and cached briefly (≤ 15 s). If Horizon fails, return `503 NETWORK_UNAVAILABLE`; never fabricate balances. Backend validates the USDC issuer against the network allowlist before placing it in `usdc`.

### 6.1 Fiat Estimates (API-021) — read-only

Fiat estimates are display-only (UA-003). They never change a payment amount, asset, fee or spending-limit accounting. The provider and supported currency list are open under OD-012. Until OD-012 is approved, the endpoints return an empty list or `available: false`; they never return an invented rate.

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/fx/currencies` | Required | Supported quote currencies for the user's network. Response: `{ supportedCurrencies: string[], providerConfigured: boolean }`. Before OD-012: `supportedCurrencies: []`, `providerConfigured: false`. |
| GET | `/fx/estimate?assetCode=XLM\|USDC&amount=<decimal>&quoteCurrency=<code?>` | Required | Converts the asset amount to the preferred or requested fiat currency when a verified rate exists. `quoteCurrency` defaults to `UserPreference.fiatCurrency`. Validates the asset allowlist and asset precision. |

Available response `200`:
```json
{
  "available": true,
  "assetCode": "XLM",
  "amount": "25.0000000",
  "quoteCurrency": "<approved quote currency code>",
  "estimatedAmount": "<formatted estimate>",
  "rate": "<decimal rate>",
  "rateSource": "<approved provider name>",
  "rateFetchedAt": "2026-12-16T10:00:00Z",
  "stale": false,
  "disclaimer": "Display-only estimate. Not a quote or settlement amount."
}
```

Unavailable response `200`:
```json
{
  "available": false,
  "assetCode": "XLM",
  "amount": "25.0000000",
  "quoteCurrency": null,
  "reason": "PROVIDER_NOT_CONFIGURED",
  "message": "Fiat estimate unavailable."
}
```

Rules:
- `reason` is one of `PROVIDER_NOT_CONFIGURED`, `CURRENCY_UNSUPPORTED`, `RATE_UNAVAILABLE`, `RATE_STALE`. A rate older than `FX_RATE_CACHE_TTL_SECONDS` is returned as unavailable with `RATE_STALE`, never shown as a current estimate.
- Rates are fetched server-side with a timeout, cached in Redis for at most `FX_RATE_CACHE_TTL_SECONDS`, and carry source and fetch timestamp. The frontend labels every available value as an estimate.
- These endpoints do not create or modify `PaymentIntent`, `PaymentEvent`, `TransactionRecord`, `SpendingLimit` or `SpendingUsage` rows.

Remaining OD-012 decisions required to finalize the contract:
1. Approved FX rate provider and credentials (`FX_RATE_PROVIDER_URL`, `FX_RATE_PROVIDER_API_KEY` if required).
2. Supported quote currency list.
3. Per-currency rounding and minor-unit precision for `estimatedAmount`.

Impact until OD-012 is approved: the provider adapter and live rate fetch cannot be completed; `/fx/currencies` returns `supportedCurrencies: []`; `/fx/estimate` returns `available: false` with `PROVIDER_NOT_CONFIGURED`; tests use mocked rates only; the UI shows "Fiat estimate unavailable". The values in the examples are placeholders only; OD-012 has not approved a provider or any currency.

## 7. Contacts (API-007)

| Method | Path | Description |
|---|---|---|
| GET | `/contacts?search=&trusted=` | List contacts for user |
| POST | `/contacts` | `{ name, address, network?, isTrusted?, notes? }` → `201` |
| PATCH | `/contacts/{id}` | Update name/address/isTrusted/notes |
| DELETE | `/contacts/{id}` | Hard delete; `204` |

Validation: unique name per user; address valid StrKey; address checksum; network defaults to session network and cannot differ. AI uses an internal read-only repository method, not a write endpoint.

## 8. Spending Limits (API-008)

| Method | Path | Description |
|---|---|---|
| GET | `/limits` | `{ limits: [{ assetCode, assetIssuer, maxPerTransaction, dailyLimit, warningThresholdPct }], updatedAt }` |
| PUT | `/limits` | Replace limits; must include mandatory entries for XLM and USDC with positive values. Writes audit log. |
| GET | `/limits/usage` | `{ date: "YYYY-MM-DD", resetsAt: "YYYY-MM-DDT00:00:00Z next", perAsset: [{ assetCode, used, reserved, remaining, dailyLimit }] }` |

Limit violation on payment endpoints returns `403 LIMIT_EXCEEDED` with details.

## 9. AI Conversations (API-009, API-010)

| Method | Path | Description |
|---|---|---|
| GET | `/ai/conversations` | List owned conversation metadata (available even when saving is disabled) |
| GET | `/ai/conversations/{id}` | Owned conversation metadata + paginated USER/ASSISTANT messages with validated structured results |
| DELETE | `/ai/conversations/{id}` | Delete owned conversation; never delete payment/transaction records; `204` |
| DELETE | `/ai/conversations` | Clear all conversations for user; `200 { deleted: n }` |
| POST | `/ai/messages` | Send message (API-010). Body `{ message, conversationId?, ephemeralHistory? }` |
| GET | `/ai/suggested-prompts` | Localized suggested prompts |

### 9.1 `POST /ai/messages` (API-010) — request and server flow
Request:
```json
{
  "message": "Send 25 USDC to Alice",
  "conversationId": "uuid-or-null",
  "clientContext": { "locale": "en" }
}
```
Server flow: validate (length 1–2,000) → **secret screening before anything leaves the server** (see [09-AI-ASSISTANT-SPECIFICATION.md](./09-AI-ASSISTANT-SPECIFICATION.md) §8) → AI rate limit and daily cap → build prompt → call provider adapter with structured schema → validate raw output against the strict internal model schema ([09-AI-ASSISTANT-SPECIFICATION.md](./09-AI-ASSISTANT-SPECIFICATION.md) §4) → domain validation (asset allowlist, address, amount, limits preview, warnings; no reservation) → map to the canonical transport response (§9.2) → validate the transport object with the strict transport schema → persist if saving enabled → return. Never return undocumented fields.

### 9.2 Canonical AI response contract (transport, public)

This section and [09-AI-ASSISTANT-SPECIFICATION.md](./09-AI-ASSISTANT-SPECIFICATION.md) §4 together form one contract. The **internal model output** schema in `09` is private to the server. The **transport response** below is the only shape returned by the API. A deterministic mapping converts one to the other.

**Enums (transport):**
- `result.type` ∈ `TEXT | PAYMENT_DRAFT | CLARIFICATION | REFUSAL` (replaces the earlier conflicting `INFO`/`TEXT` values).
- `result.status` ∈ `DRAFT` (for `PAYMENT_DRAFT`), `AWAITING_CLARIFICATION` (for `CLARIFICATION`), `REFUSED` (for `REFUSAL`); omitted for `TEXT`.
- `warnings[].code` uses the stable warning codes from §10.2 (`NEW_RECIPIENT`, `UNUSUAL_AMOUNT`, `INSUFFICIENT_BALANCE`, `LIMIT_NEAR`, `LIMIT_EXCEEDED`, `WRONG_NETWORK`, `SUSPICIOUS_RECIPIENT`). `severity` ∈ `INFO | WARNING | DANGER`.
- `missingFields[]` ∈ `RECIPIENT | AMOUNT | ASSET | CONTACT_DISAMBIGUATION`.

**Transport schema (strict Zod; extra fields rejected):**

```ts
const DraftBase = {
  recipientType: z.enum(["ADDRESS", "CONTACT"]).nullable(),
  recipientAddress: z.string().nullable(),
  contactId: z.string().uuid().nullable(),
  recipientName: z.string().max(80).nullable(),
  assetCode: z.enum(["XLM", "USDC"]).nullable(),
  assetIssuer: z.string().nullable(),          // server-set from allowlist: null for XLM
  amount: z.string().regex(/^\d+(\.\d{1,7})?$/).nullable(),
  memo: z.string().max(28).nullable(),           // UTF-8 bytes validated server-side
  missingFields: z.array(z.enum(["RECIPIENT", "AMOUNT", "ASSET", "CONTACT_DISAMBIGUATION"])),
};

const Warning = z.object({
  code: z.string(),
  severity: z.enum(["INFO", "WARNING", "DANGER"]),
  message: z.string().max(200),
}).strict();

const PaymentCard = z.object(DraftBase).extend({
  warnings: z.array(Warning),
}).strict();

const AiApiResponseSchema = z.object({
  conversationId: z.string().uuid().nullable(),
  message: z.object({
    id: z.string().uuid().nullable(),
    role: z.literal("ASSISTANT"),
    content: z.string().min(1).max(4000),
    createdAt: z.string().datetime(),
  }).strict(),
  result: z.discriminatedUnion("type", [
    z.object({ type: z.literal("TEXT"), text: z.string().min(1).max(4000) }).strict(),
    z.object({ type: z.literal("PAYMENT_DRAFT"), status: z.literal("DRAFT"), draft: PaymentCard }).strict(),
    z.object({
      type: z.literal("CLARIFICATION"),
      status: z.literal("AWAITING_CLARIFICATION"),
      clarificationQuestion: z.string().min(1).max(500),
      draft: PaymentCard.nullable(),
      missingFields: z.array(z.enum(["RECIPIENT", "AMOUNT", "ASSET", "CONTACT_DISAMBIGUATION"])).min(1),
    }).strict(),
    z.object({
      type: z.literal("REFUSAL"),
      status: z.literal("REFUSED"),
      reasonCode: z.enum(["OUT_OF_SCOPE", "POLICY_CONFLICT", "SECRET_INPUT", "SECURITY"]),
      safetyNotice: z.string().max(300).nullable(),
    }).strict(),
  ]),
}).strict();
```

**Field definitions:**
- `message.content`: the assistant text shown to the user. It always equals the validated model `reply`. Always labelled "AI — verify before paying" in the UI.
- `result.text`: user-facing text for `TEXT` responses (same content as `message.content`; kept for simple consumers).
- `draft.assetIssuer`: server-added. `null` for XLM; the verified allowlist issuer for USDC. The model never supplies it.
- `draft.warnings`: server-added, computed by domain validation. The model never supplies it.
- `draft.missingFields`: copied from the validated model draft (or `[]` for a complete `PAYMENT_DRAFT`).
- `clarificationQuestion`: required for `CLARIFICATION`; copied from the validated model output. If the model output has `intent = CLARIFICATION` but no question, the output is invalid.
- `REFUSAL.safetyNotice`: optional safe text from the model; `reasonCode` is set by the server.

**Mapping from internal model output (`09` §4) to transport:**

| Model `intent` (internal) | Transport `result.type` | Transport `status` | Fields copied | Server-added fields |
|---|---|---|---|---|
| `INFO` | `TEXT` | omitted | `reply` → `message.content`, `result.text` | — |
| `PAYMENT_DRAFT` (only when `missingFields` is empty) | `PAYMENT_DRAFT` | `DRAFT` | draft fields except issuer/warnings; `reply` → `message.content` | `assetIssuer` from allowlist; `warnings` from domain validation |
| `CLARIFICATION` | `CLARIFICATION` | `AWAITING_CLARIFICATION` | `clarificationQuestion`; partial draft; `missingFields`; `reply` → `message.content` | `assetIssuer` (when asset known); `warnings` (when draft present) |
| `REFUSAL` | `REFUSAL` | `REFUSED` | `safetyNotice`; `reply` → `message.content` | `reasonCode` |

Rules:
- If the model sets `intent = PAYMENT_DRAFT` but `missingFields` is not empty, server validation downgrades it to `CLARIFICATION` with a specific question before mapping.
- If domain validation fails (bad address, amount, asset, or failed allowlist), the draft is downgraded to `CLARIFICATION` as described in [09-AI-ASSISTANT-SPECIFICATION.md](./09-AI-ASSISTANT-SPECIFICATION.md) §4. It is never shown as ready.
- Any model output that fails the internal strict schema, the domain checks, the mapping or the transport strict schema is rejected. The server logs `AI_OUTPUT_REJECTED` (redacted) and returns a safe error (`503 AI_UNAVAILABLE` with a generic message, or a clarification when the repair succeeded). It never executes, stores or returns an undocumented shape.
- The draft is **never** a submitted payment and contains no signed data. The AI cannot sign, approve or submit.

### 9.3 Canonical transport examples

**Payment draft (`PAYMENT_DRAFT`):**
```json
{
  "conversationId": "6f0f5c1e-7a5b-4d0e-9f2a-0d1a2b3c4d5e",
  "message": {
    "id": "9b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d",
    "role": "ASSISTANT",
    "content": "I prepared a draft payment to Alice. Review it before approving.",
    "createdAt": "2026-12-16T10:00:00Z"
  },
  "result": {
    "type": "PAYMENT_DRAFT",
    "status": "DRAFT",
    "draft": {
      "recipientType": "CONTACT",
      "recipientAddress": "GABC...",
      "contactId": "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
      "recipientName": "Alice",
      "assetCode": "USDC",
      "assetIssuer": "<verified USDC issuer for this network>",
      "amount": "25.0000000",
      "memo": null,
      "missingFields": [],
      "warnings": [
        { "code": "NEW_RECIPIENT", "severity": "WARNING", "message": "Alice is not marked as a trusted contact." }
      ]
    }
  }
}
```
The USDC issuer is resolved from the server allowlist (OD-005); the placeholder above is not a real issuer.

**Clarification (`CLARIFICATION`, missing asset and no contact match):**
```json
{
  "conversationId": null,
  "message": { "id": null, "role": "ASSISTANT", "content": "Which asset should I use?", "createdAt": "2026-12-16T10:00:00Z" },
  "result": {
    "type": "CLARIFICATION",
    "status": "AWAITING_CLARIFICATION",
    "clarificationQuestion": "Which asset should I use — XLM or USDC?",
    "draft": {
      "recipientType": "CONTACT", "recipientAddress": "GABC...", "contactId": "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
      "recipientName": "Bob", "assetCode": null, "assetIssuer": null, "amount": "20.0000000",
      "memo": null, "missingFields": ["ASSET"], "warnings": []
    },
    "missingFields": ["ASSET"]
  }
}
```

**Refusal (`REFUSAL`, out-of-scope request or policy conflict):**
```json
{
  "conversationId": "6f0f5c1e-7a5b-4d0e-9f2a-0d1a2b3c4d5e",
  "message": { "id": "9b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d", "role": "ASSISTANT", "content": "I cannot skip the review or sign payments. Every payment needs your review and approval in Freighter.", "createdAt": "2026-12-16T10:00:00Z" },
  "result": {
    "type": "REFUSAL",
    "status": "REFUSED",
    "reasonCode": "POLICY_CONFLICT",
    "safetyNotice": "Every payment requires review and approval in Freighter."
  }
}
```

**Text (`TEXT`, informational question):**
```json
{
  "conversationId": "6f0f5c1e-7a5b-4d0e-9f2a-0d1a2b3c4d5e",
  "message": { "id": "9b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d", "role": "ASSISTANT", "content": "Your XLM balance is 120.5000000.", "createdAt": "2026-12-16T10:00:00Z" },
  "result": { "type": "TEXT", "text": "Your XLM balance is 120.5000000." }
}
```
Balance numbers in real responses come only from the backend balance tool; the value above is a formatting example.

**Invalid-response behaviour:** unknown extra fields, wrong enum values, missing required fields, `assetIssuer` or `warnings` supplied by the model, `PAYMENT_DRAFT` with non-empty `missingFields`, or a `CLARIFICATION` without a question all fail validation. The server rejects the response, retries once with a repair instruction if allowed, then returns a safe error. It never weakens the schema.

Errors: `400 VALIDATION_ERROR` for invalid request input; `429 AI_RATE_LIMITED` for rate limit or daily cap; `503 AI_UNAVAILABLE` when both providers fail or the output cannot be validated safely after one repair attempt. The client never receives raw model output or an undocumented shape.

### 9.4 Phase 9 Stage 1 implemented increment (2026-12-19)

Stage 1 implements the stateless AI core and provider adapters only; it adds no database migration, conversation persistence, contacts lookup, draft token, preferences endpoint, streaming or frontend UI.

Implemented endpoint: authenticated `POST /api/v1/ai/messages` (mounted under `/api/v1/ai`). Request body is strict: `{ message: string (1–2,000), conversationId?: null, ephemeralHistory?: [{ role: "USER" | "ASSISTANT", content: string (1–2,000) }] (max 20), clientContext?: { locale?: "en" } }`. A non-null `conversationId`, unknown fields and other locales return `400 VALIDATION_ERROR`. Responses use the canonical strict transport schema in §9.2 with `conversationId: null` and `message.id: null` because Stage 1 is stateless. Response `createdAt` is server UTC time.

Server flow: validate request → screen `message` and ephemeral history for likely secrets before any provider call, logging or storage → check Redis-backed rate limit (20/min/user) and daily UTC cap (`AI_DAILY_MESSAGE_CAP`, default 100; resets at 00:00 UTC) → collect read-only server tool context → call provider registry (primary, then optional fallback) with strict structured output → validate against the strict internal model schema, semantic rules and response guard → at most one repair attempt per provider with safe issue identifiers only → domain-validate any complete payment draft with the shared read-only payment rules → map to the §9.2 transport contract → validate the transport response strictly → return metadata-only logs.

Implemented tools (session-scoped and read-only): `get_wallet_info`, `get_balances`, `get_network_status` and `prepare_payment_draft`. No tool exists to sign, authorize, submit, broadcast, verify, create/reserve a `PaymentIntent`, change limits, or modify contacts/preferences. Provider-native tool calling is not used; the server executes deterministic tools and passes sanitized `<tool_data>` as data. `prepare_payment_draft` reuses shared payment field validation (`validatePaymentFields`), the asset allowlist, spendable XLM and asset balance checks (including minimum reserve, selling liabilities and sponsorship from Horizon, failing closed on missing data) and default/current limit preview without writing `PaymentIntent`, `SpendingLimit`, `SpendingUsage`, `PaymentEvent` or `TransactionRecord` rows. Invalid recipient/asset/amount drafts, `CONTACT` drafts/contact metadata, disabled payments and unavailable Horizon account/fee checks are downgraded to `CLARIFICATION`; disabled or unavailable cases include an explicit warning and never return a ready `PAYMENT_DRAFT`.

Approved providers are fixed in code: primary Gemini Developer API `gemini-3.5-flash-lite` (`AI_PRIMARY_PROVIDER=gemini`) and fallback Groq `openai/gpt-oss-20b` (`AI_FALLBACK_PROVIDER=groq`), using direct HTTP `fetch` with bounded `AI_TIMEOUT_MS` (default 20,000, valid 1,000–60,000). Provider abort timers stay active through response-body parsing, and the registry enforces a total provider deadline with one full fallback attempt reserved after the primary attempts. No paid provider or model is selected automatically. AI configuration is optional at startup; partial or unapproved provider pairs fail startup validation, while absent provider keys keep the API running and AI requests return `503 AI_UNAVAILABLE`. Accepted provider choices: Gemini primary/fallback failure/timeout/invalid output after repair → fallback; if both fail or output remains invalid → `503 AI_UNAVAILABLE` and a redacted `AI_OUTPUT_REJECTED` metadata log. The response guard rejects fabricated transaction hashes, common payment completion or verification claims, invented balances not present in tool data (including balance labels and account/funds wording), and echoed secrets. Stage 1 transport cards allow only `recipientType: "ADDRESS"` (or null on a partial clarification card) with `contactId` and `recipientName` always null; `CONTACT` drafts and unverified contact metadata are rejected. A disabled payment kill switch or unavailable Horizon account/fee checks return `CLARIFICATION` with `PAYMENTS_DISABLED` or `BALANCE_UNAVAILABLE` warnings, never a ready `PAYMENT_DRAFT`. Detected secrets return `200` `REFUSAL` with `reasonCode = SECRET_INPUT` and never reach the provider, logs or storage; bare 64-character hex transaction hashes are not treated as private keys. Rate-limit or daily-cap rejection returns `429 AI_RATE_LIMITED` with `Retry-After` (daily cap uses seconds to the next 00:00 UTC); a missing or unavailable Redis store fails closed with `503 RATE_LIMIT_UNAVAILABLE`. Provider API keys, raw prompts, raw model output, message content and reply text are never logged, persisted or returned in errors.

OpenAPI records `/api/v1/ai/messages` and the strict `Ai*` schemas; the OpenAPI contract check verifies the path, bearer security, request boundary, transport schemas and AI error codes. Tests cover configuration, provider adapters, timeout/fallback, one-repair validation, secret screening, response guard, tool restrictions, read-only draft validation, no-payment-record guarantees, auth/validation errors, rate limiting, daily cap, fail-closed Redis and metadata-only logging using mocked provider responses and synthetic data. No live provider calls or real wallet/payment data were used.

Deferred from later stages: conversation persistence and migrations, contact lookup/disambiguation, transaction-status tool, `draftToken`, preferences, AI conversations/suggested-prompts endpoints, frontend UI, streaming, live provider smoke evidence and any paid-tier integration.

### 9.5 Phase 9 Stage 2 Step 4 conversation API increment (2026-12-19)

This increment implements the authenticated conversation read and delete endpoints. `POST /api/v1/ai/messages` persistence is recorded separately in §9.6. All endpoints take the user only from the authenticated session and reject unknown query parameters or client-supplied `userId`.

- `GET /api/v1/ai/conversations` — returns only the session user's conversations, ordered by `updatedAt DESC, id DESC`. Pagination: `page` default 1, `limit` default 20, maximum 50. Response: `{ items: [{ id, title, createdAt, updatedAt }], total, page, limit, totalPages, hasMore }`. Messages are not included. No database writes, provider calls or saving setting checks occur.
- `GET /api/v1/ai/conversations/{id}` — requires a UUID. Missing and foreign conversations both return `404 NOT_FOUND` with the same safe message. Returns `{ conversation: { id, title, createdAt, updatedAt }, messages: [{ id, role, content, structured, createdAt }], total, page, limit, totalPages, hasMore }`. Messages are ordered by `createdAt ASC, id ASC`; pagination uses `page` default 1, `limit` default 50, maximum 100. Only `USER` and `ASSISTANT` messages are returned; `TOOL` is excluded. `toolCalls` and other internal fields are omitted. Stored `structured` data is strictly validated against `AiResultSchema` before return; invalid or corrupted stored data is returned as `null` and `structured` is always `null` for `USER` messages.
- `DELETE /api/v1/ai/conversations/{id}` — requires a UUID. Deletes only an owned conversation; missing and foreign both return the same `404 NOT_FOUND` response; success returns `204` with no body. Database foreign keys cascade-delete messages and set `payment_intents.conversation_id` to `NULL`. Payment records, transactions and audit records are never deleted.
- `DELETE /api/v1/ai/conversations` — deletes all conversations and messages for the session user and returns `200 { deleted: number }`. It works even when `saveConversations` is false and does not affect other users or payment records.

Privacy and reliability: existing conversations stay readable and deletable when saving is disabled; GET and DELETE routes do not check the saving preference. Invalid UUIDs and pagination values return `400 VALIDATION_ERROR`. Database failures return `503 DATABASE_UNAVAILABLE` with a safe generic message. Conversation contents, structured data and raw database errors are never logged. OpenAPI documents these paths and strict response schemas; `scripts/check-openapi.mjs` verifies paths, bearer security, pagination limits and response strictness.

### 9.6 Phase 9 Stage 2 Step 5 AI message persistence increment (2026-12-19)

This increment integrates conversation persistence into `POST /api/v1/ai/messages` using the existing conversation repository and user preferences. Authentication, request strictness, AI rate limits, the daily cap, provider fallback/repair, secret screening, response guard, read-only tools and payment behavior are unchanged.

**Request contract:** the existing strict body is extended so `conversationId` is an optional UUID or `null`, and `ephemeralHistory` remains optional with at most 20 entries and 1–2,000 characters per message. Unknown fields, including client `userId`, wallet or ownership fields, return `400 VALIDATION_ERROR`. The session user is always used for ownership.

**Response contract:** the canonical `AiMessageResponse` shape is unchanged (`conversationId`, `message { id, role, content, createdAt }`, `result`). When saving is enabled and the request succeeds, `conversationId` and `message.id` are the persisted UUIDs and `message.createdAt` matches the persisted assistant message time. When saving is disabled, `conversationId` and `message.id` are `null`. Secret refusals return the existing `200 REFUSAL` (`reasonCode = SECRET_INPUT`) with null IDs and are never persisted.

**Saving enabled (`saveConversations` true):** with no `conversationId`, a new conversation is created; with an existing `conversationId`, only the authenticated user's conversation is loaded. Foreign or missing IDs return `404 NOT_FOUND` before provider calls. Client `ephemeralHistory` is ignored; up to the last 20 server-owned USER/ASSISTANT history messages are screened and used. After the incoming message and history pass secret screening, the provider result is generated, validated and guard-checked before any write. The screened user message and validated assistant message (with canonical `structured` data, no TOOL rows or tool metadata) are persisted as one atomic pair, which also updates conversation `updatedAt`. The title is generated only from the first screened non-secret user message: whitespace/control characters collapse to one space, the text is trimmed, and it is limited to 80 characters (fallback `New conversation`). Later messages never change the title.

**Saving disabled (`saveConversations` false):** the endpoint is stateless. No conversation or message rows are created or updated; bounded validated `ephemeralHistory` is used (and screened for secrets before provider use). A non-null `conversationId` returns `409 CONFLICT` before provider calls or writes. Saved conversations remain readable and deletable through the separate GET/DELETE endpoints in §9.5.

**Failure and privacy guarantees:** secret input or secret history returns `SECRET_INPUT` with no provider call and no persistence. Provider failure, invalid assistant output, response-guard rejection or a persistence validation failure leaves no partial message rows or conversation updates. Database failures return `503 DATABASE_UNAVAILABLE` with a safe generic message; raw database errors are logged/returned nowhere. Only metadata is logged; message content, history, provider output and raw errors are not logged.

OpenAPI records the optional UUID/null `conversationId`, bounded `ephemeralHistory` usage, and the `404`, `409` and `503 DATABASE_UNAVAILABLE` responses for `/api/v1/ai/messages`. Tests in `apps/api/test/ai-persistence.test.mjs` cover persistence, stateless mode, ID ownership, conflicts, history precedence, secret handling, failure atomicity, safe database errors, titles and response IDs using in-memory/fake repositories and mocked providers.

### 9.7 Phase 9 Stage 2 Step 6 security and contract hardening (2026-12-19)

This pass corrected contract and repository gaps without adding features or changing payment/provider behavior:

- Server-owned history loading now returns the exact newest 20 USER/ASSISTANT messages for conversations longer than 100 messages; short conversations are unchanged. Long conversations were previously under-filled by page-boundary alignment.
- Conversation repositories validate persistence roles at runtime: only a USER user message and an ASSISTANT assistant message can be written, before any transaction or in-memory write. Unexpected stored roles are dropped during Prisma message mapping instead of being coerced to USER. The in-memory repository also filters roles and totals to USER/ASSISTANT.
- Conversation title normalization also replaces C1 control characters (U+007F–U+009F) with a single space.
- OpenAPI contract checks now verify the exact four boolean notification keys and nullable update fields alongside existing strictness and pagination checks.
- Regression tests cover long-history pagination, repository-level TOOL/wrong-role rejection before writes, unexpected stored role filtering, secret ephemeral history with saving disabled, conversation-load database failures and expanded notification validation.

## 10. Payments (API-011 – API-016)

### 10.1 State machine and reservation lifecycle

The state machine has explicit expiry and reservation rules. The database model is in [06-DATABASE-DESIGN.md](./06-DATABASE-DESIGN.md) §3.8.1 and §3.10.

Expiry fields have distinct roles:
- `expiresAt` is the `PREPARED` deadline (`createdAt + 10 min`). It is not used after `/authorize`.
- `authorizationExpiresAt` is set by `/authorize` to `now + 5 min`. It is the unsigned deadline while `AWAITING_APPROVAL` and the cutoff for accepting `/signed`.
- The `txMaxTime` returned by `/authorize` is an upper bound (`<= authorizationExpiresAt`) used to build the transaction. The signed envelope's actual `maxTime` must satisfy `0 < maxTime <= returned txMaxTime` and still be in the future; `/signed` stores that actual value as the intent's `txMaxTime` (DB `txMaxTime`). After signing, this actual `txMaxTime` controls expiry and release, not `authorizationExpiresAt`.

| From | Event | To | Reservation action |
|---|---|---|---|
| — | `POST /payments/intents` | `PREPARED` | None |
| `PREPARED` | `/authorize` passes checks | `AWAITING_APPROVAL` | **Create** reservation atomically (row lock) |
| `PREPARED` | `expiresAt` passes | `EXPIRED` | None |
| `AWAITING_APPROVAL` | `/reject` or user rejects in Freighter | `REJECTED_BY_USER` | **Release** |
| `AWAITING_APPROVAL` | `authorizationExpiresAt` passes without a valid signed XDR | `EXPIRED` | **Release** (guarded, once) |
| `AWAITING_APPROVAL` | `/signed` valid before `authorizationExpiresAt` | `SIGNED` | Hold |
| `AWAITING_APPROVAL` | `/signed` at or after `authorizationExpiresAt` | `EXPIRED` | **Release** (guarded, once); `409 INTENT_EXPIRED` |
| `SIGNED` | `/submitted` (broadcast attempted) | `SUBMITTED`, then `PENDING_VERIFICATION` | Hold |
| `SIGNED` | Actual `txMaxTime` + 60 s passed and Horizon confirms no transaction with this hash on a validated ledger | `EXPIRED` | **Release** |
| `PENDING_VERIFICATION` | Verification checks all pass | `SUCCESSFUL` | **Commit** (reserved → used) |
| `PENDING_VERIFICATION` | Ledger outcome is failure | `FAILED` | **Release** |
| `SUBMITTED` / `PENDING_VERIFICATION` | `STELLAR_VERIFICATION_WINDOW_SECONDS` ends and hash not found | `VERIFICATION_REQUIRED` | Hold |
| `SUBMITTED` / `PENDING_VERIFICATION` | Actual `txMaxTime` + 60 s passed and Horizon confirms no transaction with this hash on a validated ledger | `EXPIRED` | **Release** |
| `VERIFICATION_REQUIRED` | Later verification passes or fails | `SUCCESSFUL` / `FAILED` | Commit / release |
| `VERIFICATION_REQUIRED` | Actual `txMaxTime` + 60 s passed and Horizon confirms no transaction with this hash on a validated ledger | `EXPIRED` | **Release** |
| `SUBMITTED` | Backend confirms ledger failure | `FAILED` | **Release** |

Rules:
- No transition to `SUCCESSFUL` without a stored `TransactionVerification` with `outcome = VERIFIED_SUCCESS` and all checks true.
- `/signed` XDR mismatch before `authorizationExpiresAt`: **no state change and no release**. The intent stays `AWAITING_APPROVAL` until `authorizationExpiresAt`. The server logs `PAYMENT_XDR_MISMATCH` and returns `422 XDR_MISMATCH`. The user may retry with a correctly signed XDR before expiry. At or after `authorizationExpiresAt`, `/signed` returns `409 INTENT_EXPIRED`; the intent becomes `EXPIRED` and the reservation is released once.
- A reservation is never released while the signed transaction can still be included in a ledger. After `/signed`, `authorizationExpiresAt` no longer applies. A `SIGNED`, `SUBMITTED`, `PENDING_VERIFICATION` or `VERIFICATION_REQUIRED` intent keeps its reservation until a verified outcome is known, or until the actual `txMaxTime + 60 s` has passed and Horizon confirms the hash is absent on a validated ledger (`EXPIRED`). This prevents a second payment from exceeding the daily limit.
- Release and commit are guarded by `reservationReleasedAt` so they occur at most once. A scheduled reconciliation job releases `AWAITING_APPROVAL` intents past `authorizationExpiresAt` and releases signed intents only after the actual `txMaxTime + 60 s` and confirmed Horizon absence. If the browser closes after signing but before broadcast, the `SIGNED` intent holds the reservation until `txMaxTime + 60 s` passes and the hash is confirmed absent.
- `DRAFT` and `AWAITING_CLARIFICATION` are AI-draft transport states only and are not persisted as `PaymentIntent` rows.

### 10.2 `POST /payments/intents` (API-011)
Header `Idempotency-Key: <uuid>` (or body `idempotencyKey`).
Request:
```json
{
  "recipient": { "type": "ADDRESS", "address": "G..." },
  "assetCode": "USDC",
  "amount": "25.0000000",
  "memo": "Invoice 1042",
  "source": "MANUAL",
  "conversationId": null,
  "draftToken": null
}
```
`recipient.type` ∈ `ADDRESS | CONTACT` (`CONTACT` uses `contactId`). `draftToken` is an opaque signed server token from an AI draft that has not changed client-side; server still re-validates everything.

Server checks: ownership; network; address valid & account exists (warning if not); asset in allowlist with correct issuer; amount precision/positive; memo ≤ 28 bytes; limits (preview, no reservation yet); balance (preview). Creates `PaymentIntent` in `PREPARED` with `expiresAt = now + 10 min` and warnings. The intent is not a reservation.

Response `201`:
```json
{
  "id": "uuid",
  "status": "PREPARED",
  "intent": { "...": "normalized fields, including resolved asset issuer and fee quote (base fee * ops)" },
  "warnings": [{ "code": "NEW_RECIPIENT", "severity": "WARNING", "message": "..." }],
  "limits": { "allowed": true, "maxPerTransaction": "100.0000000", "remainingToday": "75.0000000" },
  "expiresAt": "..."
}
```
If limits exceeded: return `403 LIMIT_EXCEEDED`; no intent is created. If flagged suspicious and requires confirmation, return `warnings` with `requiresAcknowledgement: true` and create `PREPARED`.

### 10.3 `GET /payments/intents/{id}` (API-012), `GET /payments/intents?status=&page=` (API-012)
Return owned intent with events summary and verification info. `404` if not owned.

### 10.4 `POST /payments/intents/{id}/authorize` (API-013)
Called immediately before Freighter prompt.
Server atomically: verify `PREPARED`, `now < expiresAt`, re-validate limits and balance snapshot, reserve `amount + feeBuffer` in `SpendingUsage` (row-locked). Transition to `AWAITING_APPROVAL`, set `authorizationExpiresAt = now + 5 min`, store the returned `txMaxTime` upper bound in `authorizedTxMaxTime` (`<= authorizationExpiresAt`), write `PaymentEvent`. Return `{ authorizationExpiresAt, txMaxTime, intent, networkPassphrase, baseFeeStroops, sequence }`. The server supplies the current sequence, fee, network passphrase, `authorizationExpiresAt` and timebound limit so config and timebounds have one source.

**Timebounds:** the frontend builds the transaction with the returned `sequence`, `baseFeeStroops` and `networkPassphrase`, and sets timebounds so that `maxTime` is in the future and `0 < maxTime <= txMaxTime` (the returned upper bound). Use `maxTime = returned txMaxTime`. With `@stellar/stellar-sdk` this is `TransactionBuilder.setTimeout(secondsUntilTxMaxTime)` (official SDK docs; confirm the exact SDK version call at Phase 4/7). `minTime` is 0 or the current time. A transaction without timebounds, with `maxTime = 0`, with `maxTime` already past, or with `maxTime` later than the returned `txMaxTime` is rejected by `/signed` and never broadcast by the app.
Failure: `LIMIT_EXCEEDED`, `INTENT_EXPIRED`, `INSUFFICIENT_BALANCE`, `PAYMENTS_DISABLED`.

### 10.5 `POST /payments/intents/{id}/reject` (API-014)
`{ reason?: "USER_REJECTED" }` → `REJECTED_BY_USER`; releases reservation. Idempotent.

### 10.6 `POST /payments/intents/{id}/signed` (API-015)
Request `{ "signedXdr": "<base64>" }`.
Server requires `now < authorizationExpiresAt`; otherwise it moves the intent to `EXPIRED`, releases the reservation once and returns `409 INTENT_EXPIRED` (see §10.1).
Server decodes XDR with Stellar SDK (no signing) and verifies: exactly one payment operation; source matches session wallet; destination, asset code + issuer, amount and memo match the intent; fee ≤ quoted bound; network passphrase matches; timebounds exist with `0 < maxTime <= authorizedTxMaxTime` and `maxTime` still in the future; **at least one signature verifies against the session wallet public key** (signature count alone is not sufficient; signer-key validation is defence in depth in addition to ledger rules); the transaction hash is not already registered to another intent. Stores `txHash`, `signedXdrHash`, the envelope's actual `maxTime` as `txMaxTime`, status `SIGNED`, writes event. The reservation stays held.
Mismatch before `authorizationExpiresAt` → `422 XDR_MISMATCH`; no state change and no release; state stays `AWAITING_APPROVAL` until `authorizationExpiresAt` (see §10.1); log a security event; the user can retry with a correct XDR before expiry.
Duplicate signed XDR for a different intent → `409 DUPLICATE_PAYMENT` (hash already known).

### 10.7 `POST /payments/intents/{id}/submitted` (API-016)
Request `{ "txHash": "<64 hex>", "outcomeHint": "ACCEPTED|SUBMITTED|ERROR", "errorCode"?: "tx_bad_seq" }`.
Server: verify hash equals stored signed tx hash; transition `SIGNED → SUBMITTED → PENDING_VERIFICATION`; hold the reservation; start/continue verification job. A frontend broadcast response, including a broadcast rejection or error code, is only a hint. A rejection alone must not move the intent to `FAILED` and must not release the reservation.
Response `200 { status: "PENDING_VERIFICATION", txHash }`.

### 10.8 `POST /payments/intents/{id}/verify` (API-016)
Explicit verification trigger, used by the background job, the reconciliation job and a rate-limited user "Check status" action. **`GET` endpoints never trigger verification or any write.** Server queries Horizon by hash, validates:
1. Transaction exists and is included in a **validated closed ledger**: the Horizon transaction object has a `ledger` sequence number (official Horizon Transaction object field; not the old `ledger_attr` name), the ledger is closed, and `ledger <= history_latest_ledger` from the Horizon root or the latest ledger endpoint. Confirm exact endpoint and field names in Phase 4 (OD-006).
2. `successful === true` in result (else `VERIFIED_FAILURE`).
3. Transaction `source_account` matches session wallet.
4. Payment operation destination, asset (code + issuer), amount match the intent exactly (string-based decimal comparison).
5. Memo matches.
6. Hash matches the stored hash.
If all pass → write `TransactionVerification(VERIFIED_SUCCESS)`, upsert `TransactionRecord(source=ORBITPAY_AI)`, set `SUCCESSFUL`, commit reservation (move reserved → used), notify frontend.
If the ledger shows failure → `FAILED`, release reservation.
If not found after `STELLAR_VERIFICATION_WINDOW_SECONDS` (default 60 s, approved UA-001) of polling with backoff → `VERIFICATION_REQUIRED` (reservation stays held). Later background checks or the reconciliation job resolve it; release occurs only if the actual `txMaxTime + 60 s` has passed and the hash is still absent on a validated ledger → `EXPIRED`.
`GET /payments/intents/{id}` is read-only and returns the latest stored status and verification object. It does not trigger Horizon polling or database writes. Rate limit applies to the explicit `/verify` endpoint.

### 10.9 Phase 7 implementation record (2026-12-18)

Implemented endpoints (all mounted under `/api/v1/payments`, all require the Bearer access token and are scoped to the session wallet; missing rate-limit store fails closed):

| Method and path | Implemented behaviour |
|---|---|
| `GET /options` | Returns `{ network: "testnet", networkPassphrase, paymentsEnabled, assets: [{ code, issuer, assetKey }], usdcProblem }`. USDC is included only when `STELLAR_ASSET_ALLOWLIST` includes `USDC` and `USDC_ASSET_ISSUER` is a valid Testnet issuer. |
| `POST /intents` | Header `Idempotency-Key` (UUID) or body `idempotencyKey`; strict body `{ recipient, assetCode, amount, source?: "MANUAL" }`. Server validates recipient StrKey/self/account existence, allowlist, amount precision, balance, limits and current fee. Returns `{ intent, limits: { maxPerTransaction, dailyLimit, remainingToday }, expiresAt }`. Replayed same payload returns the existing intent; conflicting payload returns `409 DUPLICATE_PAYMENT`/conflict. |
| `GET /intents/:id` | Returns owned intent or `404`. No writes and no Horizon polling. |
| `POST /intents/:id/authorize` | Atomically reserves spending usage, sets `authorizationExpiresAt`/`txMaxTime`, returns `{ authorizationExpiresAt, txMaxTime, networkPassphrase, baseFeeStroops, sequence, intent }`. The transaction `sequence` used by `TransactionBuilder` is the returned account sequence + 1; `/signed` verifies this exact value. |
| `POST /intents/:id/reject` | Marks `REJECTED_BY_USER`, releases the reservation once. Idempotent. |
| `POST /intents/:id/signed` | Body `{ signedXdr }`. Verifies single payment operation, source, recipient, asset/issuer, normalized amount, no memo, exact fee, exact sequence, valid timebounds, and an Ed25519 signature for the session key. Stores hash and actual `maxTime`; duplicate hash returns `409 DUPLICATE_PAYMENT`; mismatch returns `422 XDR_MISMATCH` without release while the signing window remains. |
| `POST /intents/:id/submitted` | Body `{ txHash, outcomeHint: "ACCEPTED" | "SUBMITTED" | "ERROR", errorCode? }`. Hint is never final; runs independent verification and returns `{ status, txHash, ledger, explorerUrl, intent }`. |
| `POST /intents/:id/verify` | Rate-limited explicit verification. Returns the same result shape. `SUCCESSFUL` only on a validated ledger match; ledger failure releases; pending/verification-required keep the reservation; absent after `txMaxTime + 60 s` on a validated ledger becomes `EXPIRED` and releases. |

Implementation details: payment error codes are documented in `apps/api/openapi.json` (`INVALID_RECIPIENT`, `UNSUPPORTED_ASSET`, `AMOUNT_INVALID`, `INSUFFICIENT_BALANCE`, `LIMIT_NOT_CONFIGURED`, `LIMIT_EXCEEDED`, `WALLET_MISMATCH`, `INTENT_EXPIRED`, `INTENT_NOT_SIGNED`, `XDR_MISMATCH`, `DUPLICATE_PAYMENT`, `VERIFICATION_FAILED`, `PAYMENTS_DISABLED`). The Phase 7 request body for `/intents` uses a flat recipient string rather than the `{ type, address/contactId }` object described in §10.2 because contacts are not implemented in this increment; AI-draft/contact fields and memo are rejected as unsupported. Default spending-limit rows are persisted on first use with `DEFAULT_LIMIT_APPLIED`; a background reconciliation worker is not yet implemented (expiry is checked lazily on payment requests).

## 11. Transactions (API-017)

| Method | Path | Description |
|---|---|---|
| GET | `/transactions` | Query: `from`, `to` (ISO date), `asset`, `status`, `source` (`ORBITPAY_AI|EXTERNAL`), `direction`, `q` (hash/address/recipient/memo), `page`, `limit`. Returns merged list from stored records plus synced Horizon history for the wallet. |
| GET | `/transactions/{id}` | Detail with verification and explorer URL (built per network; base explorer URL is config, OD-006) |
| POST | `/transactions/sync` | Trigger a bounded Horizon sync for the session wallet (also automatic on list if stale > 60 s); returns `{ synced, latestLedger }` |
| GET | `/transactions/export?<filters>` | `text/csv` with header row; max 10,000 rows, else `400 EXPORT_TOO_LARGE`; filename `orbitpay-transactions-YYYYMMDD-HHmmss.csv`. |

History sync: fetch transactions/payments affecting the wallet address from Horizon (paginated with a bounded window, e.g., last 200 transactions or cursor stored per wallet), map each relevant operation to one `TransactionRecord` with its `operationIndex`, and upsert with the unique key `(userId, network, txHash, operationIndex)` in [06-DATABASE-DESIGN.md](./06-DATABASE-DESIGN.md) §3.11. Mark source `EXTERNAL` unless linked to a `PaymentIntent`. Never mark `EXTERNAL` records as verified OrbitPay payments. Inbound and outbound both included (PRD-049).

CSV columns: `date_utc, direction, source, status, asset, amount, fee_xlm, counterparty, memo, tx_hash, ledger, explorer_url`.

### 11.1 Phase 8 implemented increment (2026-12-19)

Implemented endpoints:
- `GET /api/v1/transactions` — authenticated, session-wallet-scoped list. Strict query schema accepts `network=testnet`, `direction` (`SENT|RECEIVED`), `asset`, `status` (`SUCCESSFUL|FAILED|PENDING|UNVERIFIED`), `source` (`ORBITPAY_AI|EXTERNAL`), `from`, `to`, `q`, `page`, `limit`. Unknown parameters and client-supplied `wallet`/`address` are rejected with `400 VALIDATION_ERROR`; Mainnet is rejected with `400 VALIDATION_ERROR`; an unconfigured USDC asset returns `400 UNSUPPORTED_ASSET`. Returns `{ items, total, page, limit, totalPages, hasMore, summary, supportedAssets, excludedUnsupportedCount, meta }`.
- `GET /api/v1/transactions/{id}` — detail for `<64-hex-txHash>:<operationIndex>`, re-verified against Stellar Testnet Horizon. Returns `{ transaction }`; malformed ids return 400, missing or foreign-wallet ids return 404, Horizon failures return 503 `NETWORK_UNAVAILABLE`.

Data sourcing: live Horizon account transactions (latest 200) decoded server-side plus existing `TransactionRecord` and `PaymentIntent` rows for the same user/wallet/TESTNET. External rows are `EXTERNAL` and never OrbitPay AI verified; matched verified records are `ORBITPAY_AI` with `orbitPayVerified: true` only after field matching and `VERIFIED_SUCCESS`. Transaction status is `SUCCESSFUL`/`FAILED` only for ledger-validated records; pending ledger records and pending intents are `PENDING`; unverified or unmatched submitted intents are `UNVERIFIED`. Prepared/rejected intents are not shown as successful transfers. No new database model or migration was added. Deferred from this increment: `POST /transactions/sync`, `GET /transactions/export` (CSV), background reconciliation and stored cursor sync.

## 12. Security Activity (API-018)

| Method | Path | Description |
|---|---|---|
| GET | `/security/events` | Paginated security events for the user (last 1 year) |
| GET | `/security/summary` | Warnings configuration, active session count, limits summary |

## 13. Notifications (API-018, shared with security activity)

| Method | Path | Description |
|---|---|---|
| GET | `/notifications` | Paginated, unread count |
| PATCH | `/notifications/{id}/read` | Mark read |
| POST | `/notifications/read-all` | Mark all read |

## 14. Support (API-019)

| Method | Path | Description |
|---|---|---|
| GET | `/help/articles?query=&level=` | Public/searchable help articles and FAQ (static content) |
| GET | `/help/articles/{slug}` | Article detail |
| POST | `/support/tickets` | `{ category, subject, message }` → `201` ticket |
| GET | `/support/tickets` | User's tickets |
| GET | `/support/tickets/{id}` | Thread + status |
| POST | `/support/tickets/{id}/messages` | Add user message |
| POST | `/support/feedback` | `{ type: FEEDBACK|BUG, message, pagePath? }` |
| GET | `/support/status` | `{ api, database, redis, stellar, ai }` status summary (no internal details) |

All support inputs pass a secret-screening check. If suspected key/phrase content is detected, reject with a message instructing the user not to share secrets.

## 15. Endpoint Rate Limit Classes

| Class | Examples | Limit (initial proposal, tune in Phase 7) |
|---|---|---|
| AUTH | challenge, verify | 10/min/IP; 20/hour/wallet |
| AI | `/ai/messages` | 20/min/user; token/usage cap per day |
| PREPARE | `/payments/intents` | 15/min/user |
| AUTHORIZE | `/authorize`, `/signed`, `/submitted` | 10/min/user; per intent limits |
| VERIFY | `/verify`, `/transactions/sync` | 30/min/user |
| READ | GET endpoints | 120/min/user |
| SUPPORT | ticket/feedback creation | 10/hour/user |

Phase 3.2 provides the reusable Redis-backed rate-limit base (`src/lib/rate-limit.ts`) with namespaced keys, `429` + `Retry-After` and fail-closed `503 RATE_LIMIT_UNAVAILABLE`. No endpoint-specific limit is active until its routes exist.

## 16. API Acceptance Criteria

1. OpenAPI spec covers every endpoint in this document and validates in CI.
2. All request bodies and outputs validated by Zod; unknown fields rejected on sensitive endpoints.
3. Automated tests exist for every endpoint: success, validation error, unauthenticated, cross-user access denial.
4. No endpoint returns raw secrets, tokens, stack traces or private user data of another user.
5. Payment state transitions are tested for all allowed and rejected edges.

### Rate limits added in Phase 9 Batch 3
- `GET /api/v1/transactions`: 60 requests per minute per authenticated user.
- `GET /api/v1/transactions/:id`: 60 requests per minute per authenticated user.
- `GET /api/v1/users/me/preferences`: 60 requests per minute per authenticated user.
- `PATCH /api/v1/users/me/preferences`: 30 requests per minute per authenticated user.
- Limits use the existing Redis-backed rate limiter and fail closed with HTTP 503 when unavailable.
