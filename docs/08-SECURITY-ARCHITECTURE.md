# OrbitPay AI — Security Architecture

| Field | Value |
|---|---|
| Document ID | ORBIT-DOC-08 |
| Version | 1.0.0 |
| Status | Approved documentation baseline (2026-12-16) |
| Related documents | [01-PRODUCT-REQUIREMENTS.md](./01-PRODUCT-REQUIREMENTS.md), [05-SYSTEM-ARCHITECTURE.md](./05-SYSTEM-ARCHITECTURE.md), [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md), [09-AI-ASSISTANT-SPECIFICATION.md](./09-AI-ASSISTANT-SPECIFICATION.md), [13-DEPLOYMENT-GUIDE.md](./13-DEPLOYMENT-GUIDE.md) |

## 1. Security Principles

1. **User custody:** only the user's wallet (Freighter) holds secret material and produces signatures.
2. **Least privilege:** the backend has no signing capability; the frontend has no server secrets.
3. **Verify, don't trust:** client claims, AI output and broadcast responses are untrusted until checked.
4. **Fail closed:** sensitive operations deny when a required control (auth, rate limit, network check) is unavailable.
5. **Defence in depth:** validation at schema, service, database and network layers.

## 2. Threat Model Summary

| Threat | Mitigation | Requirement |
|---|---|---|
| Phishing of secret keys / recovery phrases | Application has no field or flow for secrets; UI and support remind users; Freighter keeps keys in its extension | NR-001, SEC-001 |
| Replay of signed auth challenge | Single-use nonce, 5-min expiry, atomic consume, domain/network bound in message, rate limits | SEC-002 |
| Session hijacking | Short-lived access token (15 min, memory), rotating refresh token in HttpOnly Secure cookie, session revocation, 7-day absolute expiry | SEC-003 |
| Server compromise of session data | Refresh tokens stored only as hashes; no signing keys on server | SEC-004 |
| AI prompt injection ("send to attacker") | AI has no ability to sign or submit; every payment needs review and Freighter approval; AI cannot change limits or contacts; output is schema-validated | SEC-005, NR-002/003 |
| Malicious AI output with wrong address/amount | Structured schema + domain re-validation + review screen shows full address and warnings; address/name mismatch detection | SEC-005 |
| Frontend XSS stealing session | React escaping, no untrusted HTML (`dangerouslySetInnerHTML` forbidden), strict CSP, no tokens in localStorage, sanitized AI markdown | SEC-006 |
| CSRF | Cross-origin API with Bearer auth for normal calls; refresh/logout endpoints use SameSite=Strict cookie + Origin check | SEC-007 |
| Payment tampering (XDR swapped) | Backend decodes signed XDR and compares every field with the intent before broadcast | SEC-008 |
| Double-spend/duplicate via retries | Idempotency keys, unique payment intent ID, unique tx hash, UI single-flight | SEC-009 |
| Limit bypass by concurrency | Atomic row-locked reservation | SEC-010 |
| Rate/abuse | Endpoint-class rate limits in Redis, failure counters, abuse detection | SEC-011 |
| Wrong network (Testnet/Mainnet mix) | Network-bound accounts, sessions, asset allowlists, UI banner, backend rejection | SEC-012 |
| Fake transaction success | Ledger verification by backend; no success state without verification record | SEC-013, NR-007/008 |
| Secret leakage in logs | Structured logging with redaction allowlist; no token/key logging | SEC-014 |
| Dependency supply chain | Lockfile, audit, pinned versions, no unapproved packages | SEC-015 |
| Account/data takeover via horizontal access | Ownership enforced in every repository query; 404 for non-owned resources | SEC-016 |
| Spam/AI cost abuse | AI rate limits, message length limits, daily token caps | SEC-017 |
| Mainnet accident | Environment separation, explicit approval gate, startup network guard, CI cannot set mainnet | SEC-018 |
| Support social engineering | No secret requests by support; secret screening in ticket forms; staff guidance | SEC-019 |
| Unverified claims | Documentation and UI claim only implemented controls; no "audited" statements without evidence | SEC-020, NR-017 |

## 3. Wallet Key Handling (NR-001, NR-014)

- No code path may request, accept, transmit, store or log a secret key, seed phrase or wallet password.
- Forms reject or never include such fields. Any pasted string resembling a secret (for example, a 56-character StrKey starting with `S`, or a 12/24-word mnemonic heuristic) triggers a warning in AI/support inputs and is not stored.
- **Screening order (SEC-005):** secret screening runs **before** (1) any external AI provider call, (2) application logging of message content, and (3) conversation storage. If a likely credential, recovery phrase or private key is detected, the server blocks external transmission, does not store the suspected secret, redacts diagnostic data, and returns a safe warning. Screening uses pattern and heuristic checks; it can produce false positives and false negatives, so it is not perfect detection. See [09-AI-ASSISTANT-SPECIFICATION.md](./09-AI-ASSISTANT-SPECIFICATION.md) §8.
- Freighter provides the public key and signs messages/transactions. OrbitPay AI never calls any Freighter function that exports secrets (none exists).
- Frontend receives only public keys and signed XDR.

## 4. Authentication and Session Security

### 4.1 Challenge generation
- Server creates a 32-byte random nonce (crypto-secure), a challenge ID and a human-readable message containing: domain, wallet address, network name, nonce, issued time, expiry (5 minutes) and the sentence "This request does not move funds."
- Stored in Redis with TTL and in `AuthChallenge`. Nonce uniqueness checked before issue.

### 4.2 Signature verification (SEP-53)

Freighter `signMessage` follows **SEP-53 (Sign and Verify Messages)**, as stated in the official Freighter signing documentation. Do not verify the signature against raw challenge bytes. The procedure is:

1. **Message construction:** the server builds the human-readable challenge message (domain, wallet address, network, purpose, nonce, issued time, expiry, and "This request does not move funds.") and stores the exact string.
2. **Encoding:** encode `"Stellar Signed Message:\n"` as UTF-8 bytes, append the UTF-8 bytes of the exact stored message, in that order. The prefix is fixed and must not be changed or omitted.
3. **Hashing:** compute `messageHash = SHA-256(prefixBytes || messageBytes)` (one SHA-256 round).
4. **Signature:** the wallet returns a base64-encoded Ed25519 signature. Decode it to bytes and require **exactly 64 bytes**. Reject invalid base64, non-canonical encodings, wrong lengths and empty values.
5. **Verification:** verify the 64-byte Ed25519 signature over `messageHash` (the 32-byte hash, not the raw message) with the public key from the challenge. Use the official Stellar SDK or a vetted Ed25519 implementation; confirm the exact SDK helper call at Phase 5 (OD-004) and pin it with the SEP-53 test vector in [12-TESTING-AND-QA.md](./12-TESTING-AND-QA.md) §3.4.
6. Parse and validate the public key with StrKey; reject muxed or contract addresses for account identity in the MVP.
7. Ensure the public key, network and purpose equal the values stored with the challenge.

- On any failure: generic `401 INVALID_SIGNATURE`, increment failure counter for the key/IP, log a `SecurityEvent`, and consume the challenge. Do not reveal which check failed.
- The same procedure applies to the `purpose = ACCOUNT_DELETE` re-authentication challenge in [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §4.1–4.2 and §5.
- Challenge expiry (5 minutes), nonce uniqueness, atomic single-use consumption and replay rejection stay in force (§4.3–4.4).
- OD-004 stays open for the current Freighter response field names and package versions. The SEP-53 algorithm itself is fixed by the standard.

### 4.3 Challenge expiry and nonce uniqueness
- TTL 5 minutes. Nonce is random, single-use, bound to key + network + challenge ID. Consumption in Redis is atomic (`GETDEL` or Lua script) so two concurrent verifies cannot both succeed. DB `consumedAt` is a secondary record.

### 4.4 Replay prevention
- Single-use challenge; timestamps validated with small clock skew allowance (±60 s); message binds domain and network; signature cannot be reused for another challenge because nonce is unique and consumed on first attempt.

### 4.5 Session issuance
- Access token: signed JWT (short-lived, 15 min) with `sub` (userId), `sid` (sessionId), `wal` (wallet address), `net`, `iat`, `exp`, `jti`. Signed with the `JWT_ACCESS_SECRET` environment variable (secret; see [04-TECHNOLOGY-STACK.md](./04-TECHNOLOGY-STACK.md) §7). Rotation of this secret invalidates current access tokens (acceptable; the refresh flow recovers).
- Refresh token: opaque 32-byte random value; only its HMAC-SHA256 hash keyed with `JWT_REFRESH_SECRET` is stored in the database. Rotation on every refresh. Reuse of an old refresh token revokes the whole session, writes a `SecurityEvent`, and is rejected.
- Session duration: **7 days**. Absolute expiry stored in `Session.expiresAt`; refresh does not extend beyond `expiresAt` unless the user re-authenticates (re-authentication creates a new session).
- Cookie attributes: `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth`.

### 4.6 Session revocation and failure-safe disconnect

- **Client first:** when the user initiates disconnect, the client immediately clears sensitive local wallet and session state (in-memory access token, wallet address, pending signing state, cached private UI data) and stops any signing or polling.
- **Server call:** the client then calls `POST /auth/logout`. The endpoint is idempotent. Server logout sets `Session.revokedAt`, `revokedReason = USER_DISCONNECT`, removes the refresh token hash, and adds the session ID to the Redis deny-list (TTL = remaining session lifetime).
- **Retry:** if the logout request fails (timeout, network error, 5xx), the client retries safely with bounded backoff (for example, up to 3 attempts) and on next app start or when the network returns. A retry only repeats the idempotent logout call; it never creates a new session.
- **No false confirmation:** the UI shows "session ended" only after a successful server response. If the server cannot be reached, the UI shows the honest notice from [02-UI-UX-SPECIFICATION.md](./02-UI-UX-SPECIFICATION.md) §2.1 and a retry action, and states that the session expires automatically by its 7-day absolute expiry.
- **Refresh and reuse:** a revoked session cannot refresh. `POST /auth/refresh` returns `401 SESSION_REVOKED` and clears the cookie. Revoked refresh tokens must never issue a new session. If a refresh token that was already rotated or revoked is presented again, the server revokes the whole session and logs `AUTH_REFRESH_REUSE`.
- **Revocation check:** the auth middleware rejects access tokens for revoked sessions before expiry using the Redis deny-list. When Redis is unavailable, sensitive authenticated operations (including payment endpoints, limits, AI messages, account deletion and refresh) **fail closed**. Session validation then uses the PostgreSQL `Session` row (`revokedAt`, `expiresAt`) as the reliable fallback. Because the database is the source of truth, Redis unavailability or a Redis flush can never make a revoked session valid again.
- **Wallet change detection:** subscribe to Freighter wallet changes where the official API supports it. Current Freighter docs list `WatchWalletChanges`, which polls and reports address, network and passphrase changes. In addition, the client always re-reads the current address and network from Freighter immediately before building a signing request and compares them with the session. If the address differs, the client clears state, calls logout and returns to Landing. If the network differs, payment preparation and signing are blocked with a blocking warning. If a subscription is unavailable, the pre-sign check is the required fallback.

### 4.7 Unauthorized access handling
- Missing/invalid/expired token → `401 UNAUTHENTICATED`; frontend attempts one silent refresh, otherwise redirects to Landing and shows "Session expired".
- Revoked session → `401 SESSION_REVOKED`; no refresh attempt; redirect with message.

### 4.8 Authentication rate limits
- Challenge: 10/min/IP and 20/hour/wallet. Verify: 10/min/IP and 5 failed attempts per wallet challenge window → temporary lockout (exponential backoff, e.g., 1, 5, 15 min). Failures logged (`AUTH_VERIFY_FAILED`).

### 4.9 Wallet connection is not proof of ownership
- Reading `getPublicKey()` only connects. Authentication requires a verified signature over the challenge. Any API access without a verified session is rejected.

### 4.10 Phase 5 implementation notes (2026-12-18)
- **Challenge:** 32 random bytes are generated with `node:crypto`; the challenge stores the exact message, wallet address, network, purpose `LOGIN`, issue time and a five-minute expiry. Consumption is a single atomic `updateMany` that requires `consumedAt` null and `expiresAt > now`; it runs before signature, address, network or purpose checks so a challenge can never be probed twice. The message includes domain `APP_ORIGIN`, address, `Testnet`, purpose, nonce, timestamps and a no-funds statement.
- **Signature:** the backend decodes a strict StrKey Ed25519 public key and strict base64 64-byte signature, computes `SHA-256("Stellar Signed Message:\n" || UTF-8(message))` and verifies Ed25519 with Node `node:crypto`. Raw-message verification is not accepted. No signature, challenge secret or token is logged; logger redaction remains enabled.
- **Tokens and sessions:** access token is an HS256 JWT valid for 15 minutes and kept only in frontend memory. Refresh token is 32 random bytes in the `orbit_refresh` cookie (`HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth; Max-Age=604800`). Only `HMAC-SHA256(refreshToken, JWT_REFRESH_SECRET)` is stored in `Session.refreshTokenHash`. The server enforces the seven-day absolute expiry and checks the `Session` row on every authenticated request, so revocation is immediate without a Redis deny-list. Refresh rotation uses a conditional atomic update; the old token fails after rotation.
- **Logout and disconnect:** logout is idempotent and sets `Session.revokedAt` plus `revokedReason = USER_DISCONNECT`; the cookie is cleared. The frontend clears local state first, calls logout, and shows an honest retry action if server confirmation fails. The automatic bounded-backoff retry described above is not implemented; retry is manual. Retained refresh hashes on revoked rows cannot refresh because the session row is revoked. Reuse of an already-rotated refresh token is rejected with `401 SESSION_REVOKED` and `AUTH_REFRESH_REJECTED`; it does not currently revoke all other sessions, which remains a planned hardening item.
- **CSRF/CORS:** credentialed CORS is limited to `/api/v1/auth/*` for the exact `APP_ORIGIN`; refresh and logout reject any missing or different `Origin` with `403 FORBIDDEN`. Rate limits are challenge 10/min/IP and 20/hour/wallet, verify 10/min/IP and 5/15min/wallet, refresh/logout 30/min/IP; they fail closed with `503 RATE_LIMIT_UNAVAILABLE` when the store is missing or unavailable. `WRONG_NETWORK` is a typed `400` error; Mainnet remains disabled.
- **Frontend change detection:** `WatchWalletChanges` polls while a wallet is connected or on the wrong network, and the client re-reads address and network immediately before requesting a signature. An address change clears state, revokes the previous session and requires reconnect; a network change revokes the previous session, blocks non-Testnet wallets, and requires sign-in again after returning to Testnet.

## 5. Authorization Rules

- **Identity:** `(walletAddress, network)` → one account. Testnet and Mainnet are separate identities and separate sessions. A token for one network is rejected on endpoints/records for another.
- **Ownership:** every query includes `userId`. Accessing another user's resource returns `404`. Never accept `userId` from the client.
- **Role:** MVP has a single role (`USER`); support staff access is out-of-band (no admin API in MVP).
- **Payment authority:** only the user's Freighter signature authorizes a payment. The backend "authorize" endpoint only records intent and reserves limits; it cannot sign.

## 6. Spending Limits and Abuse Prevention

| ID | Rule |
|---|---|
| SEC-010A | Per-transaction maximum and daily limit are mandatory per approved asset (XLM, USDC) in that asset's own units (see [06-DATABASE-DESIGN.md](./06-DATABASE-DESIGN.md) §3.7). An account without configured limits cannot prepare payments until default limits are set; defaults are defined in Phase 7 and require user confirmation on first login. |
| SEC-010B | Daily reset at **00:00 UTC** via `usageDate` keying. |
| SEC-010C | Reservation create, commit and release are atomic with PostgreSQL row-level locking (`SELECT … FOR UPDATE`) or a conditional update inside a transaction; concurrent requests cannot exceed the daily limit. Release and commit are guarded so each happens at most once. |
| SEC-010D | Idempotency key unique per user; replay returns original result; same key with different payload → `409 IDEMPOTENCY_CONFLICT`. |
| SEC-010E | Unique payment intent ID and unique tx hash prevent duplicate records for the same on-chain transaction. |
| SEC-010F | Attempts to authorize an expired intent fail (`INTENT_EXPIRED`). |
| SEC-010G | Limits do not and cannot restrict transactions signed directly in the user's wallet; UI states this clearly. |
| SEC-010H | Payments kill switch (`PAYMENTS_ENABLED`, env, plus a DB flag read at request time) disables preparation and authorization immediately for incident response and returns `503 PAYMENTS_DISABLED`. Security-critical configuration must fail safely (approved UA-001): missing, invalid or unreadable values deny payments; the DB flag can only force disable. |
| SEC-010I | A reservation is never released while the signed transaction can still confirm. Unsigned `AWAITING_APPROVAL` expiry is `authorizationExpiresAt`; expiry releases the reservation once. After `/signed`, only the signed envelope's actual `txMaxTime` controls expiry: `SIGNED`, `SUBMITTED`, `PENDING_VERIFICATION` and `VERIFICATION_REQUIRED` release only after `txMaxTime + 60 s` has passed and Horizon confirms the hash is absent on a validated ledger. A broadcast rejection alone never releases a reservation. A scheduled reconciliation job enforces this idempotently (see [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §10.1). |

### 6.1 Abuse Detection Signals
- Rapid repeated failed auth, many new recipient addresses in a short window, many limit-exceeded attempts, unusual AI volume, many different intent creations with one broadcast, repeated duplicate tx hash attempts.
- Signals create `SecurityEvent` entries and may trigger temporary step-up (re-auth required) or block with `RATE_LIMITED`/`FORBIDDEN`. Thresholds are tuned in Phase 7 and recorded in the phase report.

## 7. API Protection

- **Rate limiting (Redis):** classes in [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §15. Fixed/sliding window with counters; return `429` + `Retry-After`.
- **Input validation:** Zod at boundary; body size limit (e.g., 100 KB); reject unknown fields on sensitive endpoints; parameterized queries through Prisma.
- **CORS:** allow only configured app origin(s); credentials only for `/api/v1/auth/*`; `Vary: Origin`.
- **Same-site deployment rule:** the refresh cookie is `SameSite=Strict`. Deploy the web app and API under one registrable domain (for example, `app.example.com` and `api.example.com`; OD-007). Default Vercel (`*.vercel.app`) and Render (`*.onrender.com`) hostnames are different sites; the browser will not send the refresh cookie there, so sign-in refresh fails. This is checked in deployment acceptance criteria ([13-DEPLOYMENT-GUIDE.md](./13-DEPLOYMENT-GUIDE.md) §12), session tests ([12-TESTING-AND-QA.md](./12-TESTING-AND-QA.md) §3.4) and the deployment smoke check (TEST-DEP-01, §3.6).
- **Security headers (helmet):** CSP on frontend (`default-src 'self'`; connect-src API + Horizon; frame-ancestors 'none'), HSTS, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy` minimal.
- **Request IDs** and redacted logs on every request.
- **No stack traces** in production responses.

## 8. Payment Integrity Controls

1. **Server-side re-validation** of every payment field at create, authorize, signed and submitted stages.
2. **Signed XDR verification:** decode, assert single payment op, exact fields, fee bound, network passphrase, timebounds (`0 < maxTime <= txMaxTime`, not expired), and **signer-key validation** (at least one signature verifies against the session wallet public key; signature count alone is not accepted). Never sign; never modify.
3. **On-chain verification:** independent Horizon lookup, validated ledger check, field-by-field equality with the intent, result code success. Store verification record.
4. **No premature success:** UI only shows success after `VERIFICATION` returns `VERIFIED_SUCCESS`.
5. **Asset allowlist:** per network; XLM native; USDC with exact code + issuer verified from official Circle/Stellar sources at implementation time (OD-005). Pending verification, Mainnet allowlist is disabled (blocked) until verified.
6. **Network binding:** intent stores network; source account and asset issuer must be valid on that network.

## 9. Data Protection

- **In transit:** TLS everywhere (HTTPS to API/Horizon/AI/database/Redis).
- **At rest:** managed by Supabase/Upstash; no sensitive secrets stored besides hashed tokens.
- **Minimization:** collect only wallet address, user-entered preferences/contacts, conversations (opt-out), payment metadata, support content.
- **Redaction:** log serializer with allowlisted fields; regex guards for token-like, key-like and mnemonic-like strings. Potential leaks block logging and raise an alert.
- **Audit retention:** 1 year. `AuditLog` and `SecurityEvent` rows older than one UTC year are eligible for the separate `npm run purge:audit-logs` worker. `PaymentEvent`, `TransactionRecord` and `TransactionVerification` are never deleted. Dry-run is the default; `--execute` is required for deletion. Legal-hold handling is not implemented.
- **Deletion:** account deletion workflow as per [06-DATABASE-DESIGN.md](./06-DATABASE-DESIGN.md) §7.

## 10. Logging and Incident Response

### 10.1 Structured Log Fields
`timestamp, level, requestId, userId?, route, method, status, durationMs, event, errorCode?, safeMetadata?`

**Phase 3.1 / 3.1.1 logging implementation and child binding follow-up:** Pino emits structured JSON. `pino-http` logs request method, safe path without query string, status code and request ID; request bodies and credential headers are not logged. Structured plain objects and arrays in log-call fields and Pino child logger bindings (including nested bindings and arrays) are scanned recursively, and sensitive keys (authorization, cookie, session, token, password, API key, secret, private key, mnemonic, recovery phrase, seed and signed XDR) are replaced with `[Redacted]` at any depth. A supported Pino `streamWrite` hook applies the same key-based redaction to final serialized JSON, which covers child logger bindings without monkey-patching. Safe metadata stays readable. This is key-based redaction, not universal secret detection: it can miss sensitive values under unrecognized key names and can redact harmless fields with sensitive words. It does not scan arbitrary free-text message strings or values under non-sensitive keys. Non-plain object internals (for example class instances, Map or Set) are not guaranteed to be scanned before serialization, though enumerable JSON fields with sensitive key names are redacted after serialization. In production, HTTP error serializers emit only a safe error type, while request ID, method, safe path, status code and error classification remain available. Error stacks, internal paths, call details and raw error messages are omitted from production HTTP error logs, including errors bound through a child logger; development/test logs keep error diagnostics where safe.

### 10.2 Never Log
Private keys, recovery phrases, wallet passwords, access/refresh tokens, authorization headers, cookies, raw signed XDR containing signatures? (hash only; avoid logging full XDR), full support messages if screening uncertain.

### 10.3 Security Event Categories
`AUTH_CHALLENGE_ISSUED`, `AUTH_VERIFY_SUCCESS`, `AUTH_VERIFY_FAILED`, `AUTH_RATE_LIMITED`, `SESSION_CREATED`, `SESSION_REVOKED`, `SESSION_EXPIRED`, `CSRF_OR_ORIGIN_REJECTED`, `PAYMENT_INTENT_CREATED`, `PAYMENT_AWAITING_APPROVAL`, `PAYMENT_REJECTED_BY_USER`, `PAYMENT_SIGNED_REGISTERED`, `PAYMENT_XDR_MISMATCH`, `PAYMENT_SUBMITTED`, `PAYMENT_VERIFIED_SUCCESS`, `PAYMENT_VERIFIED_FAILED`, `PAYMENT_VERIFICATION_REQUIRED`, `LIMIT_CHANGED`, `LIMIT_EXCEEDED`, `CONTACT_CHANGED`, `SUSPICIOUS_PAYMENT_FLAGGED`, `AI_OUTPUT_REJECTED`, `AI_PROVIDER_FALLBACK_USED`, `ACCOUNT_DELETE_REQUESTED`, `DATA_RETENTION_PURGED`.

Audit format example:
```json
{ "action": "payment.verified.success", "userId": "...", "entityType": "payment_intent", "entityId": "...", "metadata": { "network": "testnet", "txHash": "...", "ledger": 1234567 }, "requestId": "req_..." }
```

### 10.4 Incident Handling
1. **Detect:** critical log alert or report.
2. **Contain:** set `PAYMENTS_ENABLED=false` (disables new payment preparation and submission immediately, per requirement). Revoke affected sessions. Rotate affected secrets.
3. **Assess:** scope, data affected, whether any signature/keys were exposed (should be impossible by design).
4. **Notify:** inform affected users through in-app notice if their account/data is involved.
5. **Fix & verify:** patch, test, re-enable after manual approval.
6. **Post-incident:** write a brief report with timeline, root cause and preventive actions. Do not claim external audit.

### 10.5 Secret Rotation
- `JWT_ACCESS_SECRET`: rotate via environment change. Current access tokens become invalid; a valid refresh flow can issue new access tokens. Revoked sessions stay revoked.
- `JWT_REFRESH_SECRET`: rotate via environment change. Stored refresh-token hashes no longer match, so all users must re-authenticate. If compromise is suspected, revoke related sessions first.
- AI provider keys, DB credentials, Redis tokens: stored in Render/Vercel/Supabase/Upstash dashboards; rotation procedure documented in [13-DEPLOYMENT-GUIDE.md](./13-DEPLOYMENT-GUIDE.md).
- Compromise: rotate immediately, revoke related sessions, log incident.

## 11. Security Requirements Register

| ID | Requirement | Test ID |
|---|---|---|
| SEC-001 | No endpoint, form or log requests/stores/emits private keys, recovery phrases or passwords. | TEST-SEC-01 |
| SEC-002 | Auth challenge single-use, expiring, domain/network bound; replay rejected; SEP-53 verification with strict signature size and encoding; known test vector passes. | TEST-SEC-02, TEST-SEC-14 |
| SEC-003 | Session 7-day max; access token short-lived; refresh rotated; revoked refresh tokens never issue sessions; reuse detected; logout/disconnect failure paths are safe and fail closed; no false "session ended" claim. | TEST-SEC-03, TEST-SEC-13 |
| SEC-004 | Refresh tokens and challenges stored hashed/consumed; no raw secrets in DB. | TEST-SEC-03 |
| SEC-005 | AI cannot sign, submit, modify contacts or limits; output schema-validated and domain-validated; secret screening blocks external transmission, logging and storage before any provider call; screening has documented false-positive/false-negative limits. | TEST-AI-03, TEST-AI-07, TEST-SEC-04, TEST-SEC-15 |
| SEC-006 | Frontend avoids untrusted HTML; CSP enforced; no tokens in localStorage. | TEST-SEC-05 |
| SEC-007 | CSRF protections on cookie endpoints (SameSite + Origin check). | TEST-SEC-06 |
| SEC-008 | Signed XDR must match intent; timebounds valid; signer-key validation passes; mismatch rejected and logged. | TEST-SEC-07, TEST-PAY-07 |
| SEC-009 | Idempotency prevents duplicate payments under retries; reservations release at most once and only when safe. | TEST-SEC-08, TEST-SEC-16 |
| SEC-010 | Atomic spending limits under concurrent requests; daily UTC reset; reservation lifecycle covered by expiry/reconciliation tests. | TEST-SEC-09, TEST-SEC-16 |
| SEC-011 | Endpoint-specific rate limits return 429 with Retry-After. | TEST-SEC-10 |
| SEC-012 | Network isolation: Testnet token cannot access Mainnet resources and vice versa. | TEST-SEC-11 |
| SEC-013 | No success without verified ledger outcome. | TEST-PAY-04 |
| SEC-014 | Logs redacted; tokens/keys never present in logs. | TEST-SEC-12 |
| SEC-015 | Dependency audit; lockfile enforced. | TEST-DEP-01 |
| SEC-016 | Cross-user access returns 404; ownership enforced. | TEST-API-05 |
| SEC-017 | AI rate and size limits enforced. | TEST-SEC-10 |
| SEC-018 | Mainnet cannot be enabled by CI/tests; requires manual approval and separate env. | TEST-DEP-02 |
| SEC-019 | Support inputs screened for secrets; support never requests them. | TEST-SUP-01 |
| SEC-020 | Public security claims match implemented controls; no unverified audit claims. | Review checklist |

## 12. Security Explicit Non-Claims

- No external security audit has been performed. Do not state or imply one.
- The application is not a custodial service, not a bank, and does not provide investment advice.
- Spending limits are application-level controls, not wallet-level restrictions.
- Automated tests use test doubles at external boundaries; real Testnet transactions provide the payment evidence.

## 13. Security Acceptance Criteria

1. Security test suite (TEST-SEC-01 – TEST-SEC-16) passes in CI.
2. Manual checklist (TEST-SEC-00) confirms no secret-requesting fields and no secret logging.
3. Rate limits, CORS and security headers verified with integration tests.
4. Kill switch verified to block payment preparation and authorization.
5. Any critical issue blocks phase completion and Mainnet consideration.

### Phase 9 Batch 4B security headers
- Frontend CSP is enforced in `vercel.json` with `default-src 'self'`, `script-src 'self'`, `style-src 'self'`, `img-src 'self'`, `font-src 'self'`, `connect-src 'self' https://orbitpay-ai-api.onrender.com https://horizon-testnet.stellar.org`, `frame-src 'none'`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, and `form-action 'self'`.
- The LandingPage inline style was removed; stagger delay now uses CSS `:nth-child` rules.
- API CSP is `default-src 'none'; frame-ancestors 'none'`.
- HSTS is enabled only in production with `max-age=31536000` and `includeSubDomains=false`.
- API also sets `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: cross-origin`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()`.
- Report-only validation must be performed in a preview deployment before production enforcement because this repository cannot execute browser CSP reports.
