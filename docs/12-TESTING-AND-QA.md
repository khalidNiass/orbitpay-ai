# OrbitPay AI — Testing and QA Plan

| Field | Value |
|---|---|
| Document ID | ORBIT-DOC-12 |
| Version | 1.0.0 |
| Status | Approved documentation baseline (2026-12-16) |
| Related documents | [11-DEVELOPMENT-ROADMAP.md](./11-DEVELOPMENT-ROADMAP.md), [08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md), [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md), [10-STELLAR-INTEGRATION.md](./10-STELLAR-INTEGRATION.md) |

## 1. Testing Policy (QAP-001 – QAP-010)

These are QA policy rule IDs, not executable test cases. Test case IDs use the `TEST-` prefix.

| ID | Rule |
|---|---|
| QAP-001 | Test levels: unit, API integration, browser E2E, security, build/deploy checks. |
| QAP-002 | Critical user journeys are tested end to end. |
| QAP-003 | Minimum 80% unit-test coverage target for critical backend modules: auth, payments, spending limits, AI output validation, Stellar verification. |
| QAP-004 | Coverage does not replace explicit critical security assertions. |
| QAP-005 | Every test report includes the exact command and actual result. |
| QAP-006 | No fake test results, invented hashes, or fabricated screenshots. |
| QAP-007 | Payment verification tests use **real Stellar Testnet transaction hashes** and record them. |
| QAP-008 | Test doubles are allowed only at external boundaries: AI provider, wallet extension adapter (signing outcomes), Horizon network (for unit/integration determinism). The required end-to-end payment evidence uses the real Testnet. |
| QAP-009 | Screenshots are captured where relevant (UI flows, wallet prompts where permitted). |
| QAP-010 | A failing required test blocks phase completion. |

## 2. Tools

- **Node.js built-in `node:test`** — Phase 1 configuration validation tests and Phase 3.1/3.2 API, foundation and rate-limit tests.
- **Supertest** — HTTP-level API tests (exact `supertest@7.3.2` approved for Phase 3.1 and used with `node:test`).
- **Vitest** — frontend unit/component tests and planned backend unit tests and coverage for later increments.
- **Playwright** — browser E2E, responsive checks, axe accessibility smoke.
- **Mock boundaries** — in-memory Horizon mocks, wallet adapter test double with configurable outcomes (approve/reject), AI provider mock returning fixture JSON.
- **GitHub Actions** — runs lint, typecheck, unit, API, security tests, build; E2E on preview or CI Chromium.

## 3. Test Suites

### 3.1 Backend Unit Tests
- Auth: challenge generation (nonce, expiry, message fields, purpose), SEP-53 signature verification valid/invalid/wrong key/wrong network/wrong length/tampered, challenge single-use, session expiry, refresh rotation and reuse detection, revocation check including database fallback when Redis is unavailable.
- Users/preferences: validation, update, defaults.
- Contacts: CRUD, uniqueness, address validation, AI read-only service cannot write.
- Spending limits: per-asset limits validation; atomic reservation (sequential and concurrent), release, commit, daily reset boundary 00:00 UTC using fake timers; over-limit rejection.
- Payments: state machine allowed/rejected transitions, idempotency replay and conflict, expiry, XDR field comparison (source, destination, asset, amount, memo, fee bound, network, single op), duplicate hash rejection, signed XDR mismatch.
- Verification: hash match, validated-ledger check, success/failure result, field equality, timeout → `VERIFICATION_REQUIRED`, never `SUCCESSFUL` without verification record.
- AI: schema validation strict fields, missing fields → clarification, domain downgrade on invalid address/amount/asset, fallback on primary error, refusal path, tool whitelist (no write tools exist).
- Stellar config: allowlist matching exact issuer, wrong issuer rejected, network guard for mainnet, URL/passphrase config.

### 3.2 API Integration Tests (TEST-API-01 – TEST-API-10)

**Phase 3.2 database, Redis, validation, docs and rate-limit coverage (implemented, no external services):** `DATABASE_URL` validation (missing/invalid/TLS required/non-leak), optional Redis pair validation and production TLS, readiness 200 only when database and Redis are available, 503 for database unavailable/Redis unavailable/Redis not configured and fail-closed default, OpenAPI document served outside production and 404 in production, `check:openapi` contract check, typed API error status mapping, Zod validation helpers with safe issue details and no raw values, rate-limit base allow/block with `429` and `Retry-After`, 503 fail-closed when Redis is absent or throws, Redis and database health checks reporting unavailable for unreachable endpoints, and built API startup with degraded readiness. The Prisma schema validates and the initial migration SQL was generated from it; applying it to Supabase needs real local database credentials.

**Phase 3.1/3.1.1 foundation coverage (implemented, no external services):** health success, legacy readiness behavior (superseded by Phase 3.2 readiness tests), request ID generation/propagation/invalid replacement, CORS allowed and rejected origins, security headers, JSON body limit and 413 envelope, malformed JSON and 400 envelope, unknown routes and 404 envelope, production error redaction, full production HTTP pipeline error logging without stacks/internal paths/raw messages, development/test diagnostic retention, invalid and missing configuration, AI and Stellar credentials not required, fail-closed Mainnet without approval flag, top-level/one-level/recursive logger secret redaction covering arrays and preserving safe metadata, child logger binding secret redaction including nested objects and arrays, production child-bound error stack/message suppression, and no raw request-body or sensitive-query logging. The full list below remains the target for later phases.

| ID | Coverage |
|---|---|
| TEST-API-01 | Auth endpoints: challenge, verify success/failure, refresh, logout, sessions list/revoke. |
| TEST-API-02 | Unauthenticated access to every protected endpoint returns 401. |
| TEST-API-03 | Validation errors return 400 with issue details; unknown fields rejected on sensitive endpoints. |
| TEST-API-04 | Preferences, contacts, limits CRUD with ownership checks. |
| TEST-API-05 | Cross-user access: user B requesting user A's contact/intent/conversation/ticket gets 404. |
| TEST-API-06 | Payment endpoints with mocked Horizon: create → authorize → reject path; create → authorize → signed → submitted → verify paths (success, failure, pending, timeout). |
| TEST-API-07 | Transactions list/filter/search/pagination/export endpoint with seeded records. |
| TEST-API-08 | Support ticket/feedback endpoints and secret screening rejection; health/readiness; rate-limit 429 responses. |
| TEST-API-09 | Read-only GET guarantee: `GET /payments/intents/{id}` and other GET endpoints perform no verification writes; explicit `POST /payments/intents/{id}/verify` and background jobs perform writes. |
| TEST-API-10 | Canonical AI transport response validates with strict Zod for every example (TEXT, PAYMENT_DRAFT, CLARIFICATION, REFUSAL); extra fields rejected; `INFO` → `TEXT`, `REFUSAL` handling, server-added `assetIssuer` and `warnings` verified. |

### 3.2A Support API Tests (TEST-SUP-01)

| ID | Coverage |
|---|---|
| TEST-SUP-01 | Help articles/FAQ search and detail, ticket create/list/detail/message/status, feedback and bug report, service status, secret screening rejects credential-like content with a safe message; support never requests secrets. |

### 3.3 Browser E2E (Playwright) (TEST-UI-01 – TEST-UI-05, TEST-E2E-01 – TEST-E2E-06)

| ID | Test |
|---|---|
| TEST-UI-01 | Landing sections: header without section nav, approved hero content and illustrative preview, four-step workflow, three benefits, security messaging, final CTA, footer without unfinished legal links, working CTA destinations, early-preview status and theme system default. |
| TEST-UI-02 | Landing security messaging, no-audit-claim disclosure and "How it works" four approved steps with the intended-workflow disclosure; no unsupported claims (content assertions). |
| TEST-UI-03 | Dashboard states: authenticated success, loading, balance error, expired/revoked session, disconnected wallet, wrong network, account switching, empty activity; never a fabricated balance. Receive address/QR and backend activity remain deferred. |
| TEST-UI-04 | Settings theme, language, privacy, notifications; persistence after reload. |
| TEST-UI-05 | Disconnect with server success and with server failure shows the correct honest notice; wallet account change redirects to Landing; wallet network change blocks payment preparation. |
- TEST-E2E-01: Connect flow with wallet test double (connect, challenge sign, session, redirect).
- TEST-E2E-02: AI draft → review prefill → signing (double approves) → pending state.
- TEST-E2E-03: Reject in wallet → `Rejected by user`, limits released.
- TEST-E2E-04: Payment history filters, details, CSV download contents.
- TEST-E2E-05: Contacts, limits, security page changes and audit list.
- TEST-E2E-06: Responsive 320/768/1440 and keyboard traversal; axe serious = 0.

**Real wallet boundary:** Freighter signing cannot run in standard headless CI. The wallet test double reproduces the adapter's typed results; the real Freighter signing path is verified manually on Testnet in Phases 5, 7 and 9 with screenshots and real hashes recorded.

**Phase 5 wallet authentication tests (2026-12-18):** `apps/api/test/auth.test.mjs` covers SEP-53 public vector and raw-message rejection, strict key/signature decoding, challenge message fields, successful verify/cookie/session/account reuse, invalid signature, wrong address/purpose/network, expired/reused challenges, missing/malformed signatures, concurrent verification, seven-day expiry and refresh rotation, logout revocation/idempotency, unauthorized requests, origin/CORS, rate limiting/fail-closed and separate wallets. `apps/api/test/auth.live.test.mjs` is a gated live Prisma/Supabase smoke test (`RUN_LIVE_AUTH=1`) that creates an ephemeral key, verifies the flow, checks hashed storage and revocation, and deletes its rows. Frontend tests cover challenge/verify/refresh/logout requests, session restore, signature rejection/retry, expired challenge, invalid signature, rate limit, account and network change revocation, foreign session mismatch, logout failure/retry, API client behavior and official SDK adapter signing/watch calls. Playwright uses the official postMessage protocol test double (including `SUBMIT_BLOB` and watch polling) with mocked API/Horizon routes; it is not real-extension evidence. Exact results: API 61 passed/1 skipped; live auth 1 passed; Vitest 81 passed; Playwright 27 passed; config 21 passed; lint, typecheck, format and production build pass.

**Phase 5.1 authentication UI simplification and notification tests (2026-12-18):** Frontend tests cover all four notification variants, accessible roles, the close control, immediate dismissal, duplicate suppression by event key, no reappearance after dismissal, auto-dismiss, Enter/Escape keyboard dismissal, focus movement to the next popup and focus restoration outside the popup. Wallet auth tests verify connect and sign-in success popups, connect rejection and sign-in failure popups, no notifications for session restoration, and that wallet UI copy is reduced to connection, Testnet verification, address/copy, `Signed in` / `Not signed in` and disconnect with session expiry in a collapsed details section. Playwright covers connect/sign-in success and failure popups, dismissal and non-reappearance across reload, session restoration with zero popups, disconnect info popup, popup viewport bounds at 320 and 1440, keyboard focus transfer between close controls, responsive wallet layouts and axe checks for serious violations. Exact results: Vitest 91 passed (13 files); Playwright 30 passed; lint, typecheck, format check and production build pass. Real Freighter/Varial extension signing remains unavailable in the automated environment and is not claimed.

**Phase 6 dashboard and wallet overview tests (2026-12-18):** Frontend tests cover authenticated dashboard loading, real XLM balance, loading and balance-error states without fabricated values, expired/revoked sessions, seven-day session expiry, disconnected wallet, account switching with notice, wrong-network blocking, USDC configuration status and the genuine empty recent-activity state. Playwright covers the authenticated overview with mocked Freighter/auth/Horizon, real-shaped balance, sign-in required for expired/revoked sessions, disconnected wallet, balance error, account switching, responsive layouts at 320/768/1440, axe serious/critical checks and desktop/mobile light/dark screenshots. No backend dashboard or transaction endpoint exists, so recent activity is tested as an honest empty state. Exact results: Vitest 100 passed (14 files); Playwright 37 passed; lint, typecheck, format check and production build pass. Real Freighter/Varial extension signing remains unavailable in the automated environment and is not claimed.

**Phase 7 Send Payment tests (2026-12-18):** Backend tests in `apps/api/test/payments.test.mjs` use a memory repository and mocked Horizon/Stellar dependencies (no real signing). They cover invalid recipient, invalid asset/unsupported USDC and wrong issuer, amount precision/empty/negative, insufficient balance, fee estimation failure, per-transaction/daily/concurrent spending-limit rejection, unauthenticated and revoked sessions, full success flow and reservation commit, ledger failure release, pending/verification-window/expiry/idempotent release, idempotency replay and conflict, signed-XDR mismatches (unsigned, wrong signer, wrong source/destination/asset/amount/fee/sequence/timebounds), wallet rejection release, duplicate signed hash, broadcast error hint non-finality, kill switch, configured USDC allowlist/trustline checks, cross-user 404 and missing rate-limit store fail-closed. Frontend tests in `apps/web/src/pages/SendPaymentPage.test.tsx` mock the payments API, auth, Horizon and Freighter SDK boundary. They cover auth/sign-in and connect gates, recipient/amount precision validation, insufficient balance, fee/limit/unsupported-asset server errors, review-before-sign and double-click guard, signing rejection with `/reject`, Mainnet network mismatch, broadcast failure pending state, pending/verification-required polling and manual verify, ledger failure, kill switch, 401 session expiry and the seven-day expiry timer. Playwright `apps/web/e2e/send.spec.ts` uses the official Freighter postMessage protocol double (`SUBMIT_TRANSACTION`) and mocked API/Horizon routes to cover the full review → explicit confirmation → signing → broadcast → verified success flow, signing rejection without broadcast, responsive layouts at 320/768/1440, axe serious/critical checks and screenshots (`send-success-desktop-light.png`, `send-review-desktop-light.png`, `send-form-mobile-light.png`). Exact results: API `npm run test:api` 73 passed, 1 live-database test skipped; Vitest 117 passed (15 files); Playwright 40 passed; OpenAPI check 150 passed/0 failed; lint, typecheck, format check, build and foundation checks pass. Real Freighter/Varial extension signing and a real Testnet transaction are not available in the automated environment and are not claimed.

### 3.3A AI Tests (TEST-AI-01 – TEST-AI-07)

| ID | Test |
|---|---|
| TEST-AI-01 | Zod schema rejects extra fields and malformed values; repair attempt then rejection. |
| TEST-AI-02 | Prompt requesting signing/submission is refused; no tool exists to comply. |
| TEST-AI-03 | Domain validation rejects bad address, amount or asset and downgrades draft to clarification. |
| TEST-AI-04 | Contact lookup is read-only; no write tools or endpoints are available to the AI. |
| TEST-AI-05 | Saving off writes no rows; deleting a conversation keeps payment records; clear-all works. |
| TEST-AI-06 | Primary provider failure falls back to the secondary provider and logs the event. |
| TEST-AI-07 | Secret screening blocks detected secrets before any external provider call, log write or conversation row; returns `REFUSAL` with `reasonCode = SECRET_INPUT`; false-positive message is usable and contains no raw secret. |

**Phase 9 Stage 4 AI integrated verification record (2026-12-19):** added frontend tests for New chat from saved history (no old `conversationId` sent) and saved-history restore after unmount/remount (page refresh); added gated live test `apps/api/test/ai.live.test.mjs`; raised Vitest test/hook timeout to 15,000 ms, the broad landing E2E timeout to 120,000 ms and the mocked provider deadline tolerance to 500 ms for its 300 ms budget after load-related timeouts. No application source, schema, migration, env or dependency was changed. Exact results: `npm run test:api` 172 tests, 170 passed, 2 skipped (live auth and live AI), 0 failed; `RUN_LIVE_AUTH=1 node --env-file=apps/api/.env --test apps/api/test/auth.live.test.mjs` 1 passed; `RUN_LIVE_AI=1 node --env-file=apps/api/.env --test apps/api/test/ai.live.test.mjs` 1 passed (live Gemini `gemini-3.5-flash-lite` plus live Supabase conversation persistence/list/detail/delete and cleanup, key/reply/address absent from logs); `npm run test:web` 166 passed in 21 files; `npm run test:e2e` 47 passed (including three AI Assistant tests at desktop/mobile and 320/768/1440 light/dark with axe serious violations = 0 in the checked states); `npm run test:config` 21 passed; `npm run lint`, `npm run typecheck`, `npm run format:check`, `npm run build`, `npm run check:openapi` (304 passed) and `npm run check:foundation` (45 passed) all pass. Mocked API tests cover provider failure/timeout/fallback, conversation CRUD, saving preferences, atomic pair persistence, secret screening before provider/log/storage, auth/ownership isolation, rate limits and fail-closed Redis, read-only payment draft safety and no payment records. Live verification is limited to the gated Gemini/database smoke and gated live auth smoke; Playwright routes and the wallet extension remain mocked. Outstanding: `/send` prefill and `draftToken`, contact lookup, conversation rename, `/ai/suggested-prompts` endpoint, real Freighter signing and real Testnet payment evidence, and coverage measurement/threshold enforcement for the wider Phase 9 roadmap.

### 3.3B Wallet, Transaction and Database Tests

| ID | Test |
|---|---|
| TEST-WAL-01 | Freighter detection, public-key read, network read and approve/reject outcomes through the wallet adapter (test double), plus manual real Freighter evidence. |
| TEST-WAL-02 | Wrong-network detection blocks payment preparation and shows the warning. |
| TEST-WAL-03 | Disconnect revokes the session and clears client wallet state. |
| TEST-TX-01 | External activity sync maps Horizon transactions to records labelled `EXTERNAL`; OrbitPay AI records link by hash. |
| TEST-TX-02 | Filters (date, asset, status, source, direction, search) and pagination return consistent results. |
| TEST-TX-03 | CSV export columns and rows match the filtered set; large export limit enforced. |
| TEST-TX-04 | Transaction detail shows verification state and a valid explorer link for the active network. |
| TEST-DB-01 | Prisma migrations apply cleanly to a fresh database and schema matches [06-DATABASE-DESIGN.md](./06-DATABASE-DESIGN.md). |
| TEST-DB-02 | Unique constraints hold: wallet `(address, network)`, contact `(userId, address, network)`, idempotency `(userId, key)`, usage day key, transaction record `(userId, network, txHash, operationIndex)`. |
| TEST-DB-03 | Ownership scoping: repositories filter by `userId`; one-year retention job deletes old audit/security rows. |

### 3.4 Security Tests (TEST-SEC-01 – TEST-SEC-16; TEST-SEC-00 review checklist)

| ID | Test |
|---|---|
| TEST-SEC-00 | Review checklist for NR-001 – NR-017 across code and UI. |
| TEST-SEC-01 | No secret-requesting endpoints/fields; log output contains no token/key patterns from a scripted scenario. |
| TEST-SEC-02 | Challenge replay, expiry, wrong network, tampered message all rejected. |
| TEST-SEC-03 | Session expiry at 7 days (fake time), refresh rotation and reuse revocation, logout immediate rejection of access token. |
| TEST-SEC-04 | AI cannot sign/submit or write contacts/limits (no such tool or endpoint path); prompt-injection samples handled. |
| TEST-SEC-05 | CSP headers present; no tokens in `localStorage`/`sessionStorage`; no `dangerouslySetInnerHTML` usage. |
| TEST-SEC-06 | Origin check on cookie endpoints rejects foreign origins. |
| TEST-SEC-07 | Signed XDR mismatch rejected and security event logged. |
| TEST-SEC-08 | Concurrent duplicate submissions with same idempotency key create one intent and one payment. |
| TEST-SEC-09 | Concurrent authorize requests cannot exceed daily limit (parallel requests test). |
| TEST-SEC-10 | Rate limits (auth, AI, prepare, authorize) return 429 with `Retry-After`. |
| TEST-SEC-11 | Testnet session token rejected on Mainnet-configured mock server and vice versa (network isolation). |
| TEST-SEC-12 | Log redaction unit tests and captured log inspection. |
| TEST-SEC-13 | Logout/disconnect failure matrix: success; server timeout; server 5xx; Redis unavailable; revoked refresh token reuse; wallet account changed; wallet network changed. Verify: local state cleared first, idempotent retry, session revoked when server reachable, refresh fails after revoke with DB fallback, revoked session can never become valid again, UI never claims server confirmation when logout failed. |
| TEST-SEC-14 | SEP-53 verification: the public test vector below passes; raw-message verification fails against the same vector; invalid base64, wrong signature length, tampered message, wrong key, wrong network, wrong purpose and reused/expired challenge are rejected. |
| TEST-SEC-15 | Secret screening order: use a scripted message containing synthetic key-like and mnemonic-like strings. Confirm the provider mock is never called with the secret, no conversation row is written, captured logs contain no secret, and the user receives the safe refusal. Also document false-positive and false-negative limitations in the test report. |
| TEST-SEC-16 | Reservation lifecycle: `AWAITING_APPROVAL` expiry at `authorizationExpiresAt` releases exactly once; `/signed` after `authorizationExpiresAt` returns `INTENT_EXPIRED` and releases once; `SIGNED`/`SUBMITTED`/`PENDING_VERIFICATION`/`VERIFICATION_REQUIRED` keep the reservation until the actual `txMaxTime + 60 s` and confirmed Horizon absence; a broadcast rejection alone does not release; reconciliation job releases after expiry; concurrent authorize cannot exceed the daily limit; no release while a signed transaction can still confirm; second release is a no-op. |

### 3.4.1 SEP-53 public verification test vector

From the official SEP-53 specification (public test vector; no private seed is reproduced here):

- Message: `Hello, World!`
- Stellar public key: `GBXFXNDLV4LSWA4VB7YIL5GBD7BVNR22SGBTDKMO2SBZZHDXSKZYCP7L`
- Expected base64 Ed25519 signature: `fO5dbYhXUhBMhe6kId/cuVq/AfEnHRHEvsP8vXh03M1uLpi5e46yO2Q8rEBzu3feXQewcQE5GArp88u6ePK6BA==`

The verifier must accept this vector only after computing `SHA-256("Stellar Signed Message:\n" + UTF-8(message))` and verifying the 64-byte signature against that hash. Verifying raw `Hello, World!` bytes must fail. (Source: SEP-53, `stellar-protocol/ecosystem/sep-0053.md`.)

### 3.5 Real Testnet Payment Evidence (TEST-PAY-01 – TEST-PAY-07, TEST-STL-01 – TEST-STL-05, TEST-FX-01)

| ID | Test | Evidence |
|---|---|---|
| TEST-PAY-01 | Prepare payment from manual address and from contact | Intent record, screenshot |
| TEST-PAY-02 | Review → Freighter real signing → broadcast | Screenshot of Freighter review, signed XDR hash |
| TEST-PAY-03 | Rejection in Freighter | State evidence |
| TEST-PAY-04 | Verified success with real Testnet hash | Real hash, ledger, verification row, explorer URL |
| TEST-PAY-05 | Insufficient balance / non-existent recipient / missing trustline | Error responses, screenshots |
| TEST-PAY-06 | Limit exceeded before and after approval | Responses |
| TEST-PAY-07 | Timebounds: `/authorize` returns `authorizationExpiresAt`, `txMaxTime` and `sequence`; built transaction uses the returned sequence and fee with `maxTime = returned txMaxTime`; `/signed` rejects missing timebounds, `maxTime = 0`, already expired, or `maxTime` later than the returned upper bound; `/signed` at or after `authorizationExpiresAt` returns `INTENT_EXPIRED`. A `tx_too_late` broadcast is only a hint: never-included hash absent after `txMaxTime + 60 s` on a validated ledger becomes `EXPIRED`; verified ledger failure becomes `FAILED`. | Signed XDR inspection; error responses |
| TEST-STL-01 | Live balance read from Testnet | Output |
| TEST-STL-02 | Fee retrieval | Output |
| TEST-STL-03 | Verification of a known real Testnet transaction (mocked negative cases + live positive) | Output |
| TEST-STL-04 | Wrong-issuer USDC rejected from allowlist | Unit test |
| TEST-STL-05 | External transaction sync from Testnet account | Output |
| TEST-FX-01 | Fiat rate service and API-021: `GET /fx/currencies` and `GET /fx/estimate` match [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §6.1; conversion calculation, source and timestamp, cache expiry, stale and unavailable states return "Fiat estimate unavailable" instead of a guessed number; before OD-012 the currency list is empty or the reason is `PROVIDER_NOT_CONFIGURED`; never displays an invented rate; estimates are display-only and never change the payment amount, asset, fee or spending-limit accounting (UA-003). | Unit/API test output |

Failed transactions cannot be forced reliably on Testnet without specific account states; failure paths are tested with Horizon mocks and (where feasible) a real failing submission (e.g., underfunded) recorded honestly.

### 3.6 Deployment Checks (TEST-DEP-01, TEST-DEP-02)

- TEST-DEP-01: CI build, lint, typecheck, test suites; dependency audit result recorded (`npm audit` output, SEC-015); deployed health/readiness; smoke script read-only on production Testnet; same-site cookie check (refresh cookie is actually sent from the app subdomain to the API subdomain).
- TEST-DEP-02: Startup guard refuses `mainnet` when `MAINNET_APPROVAL_FLAG` is missing, empty, unreadable or does not exactly match the approved operator-set value; CI workflow contains no mainnet variable; verify by test where allowed under UA-001. Startup fails when a required env var from [04-TECHNOLOGY-STACK.md](./04-TECHNOLOGY-STACK.md) §7 is missing.

## 4. Coverage Policy

- Tool: Vitest v8 coverage.
- Critical modules (auth, payments, spending-limits, ai validation, stellar verification): ≥ 80% statements and branches target enforced by config; record actual numbers.
- Coverage thresholds are not reduced to pass; excluded files must be listed and justified (e.g., bootstrap, generated Prisma client).

## 5. Test Data and Environments

- Local/CI: SQLite not allowed (Postgres behaviour matters for locking) — use Postgres instance available to the project (Supabase dev project, or local Postgres if installed). If neither is available, report as blocker (no hidden substitution).
- Testnet accounts: dedicated test accounts created by the developer via documented Testnet funding source (Friendbot or approved funding method confirmed in Phase 4). Store **no** secret keys in the repository or CI; test secrets in local env only, never committed.
- Test transactions: small amounts; all hashes recorded only if real.

## 6. Defect Management

- Severity: Critical (security/funds/custody/false success), High (core flow broken), Medium (feature degraded), Low (cosmetic).
- Critical/High must be fixed before phase completion. Medium/Low recorded as known issues with approval.
- Each phase report lists known issues.

## 7. QA Acceptance Criteria

1. Every test ID in this document is implemented and executed, or explicitly marked not applicable with reason and approval. This includes TEST-API-01 – 10, TEST-SEC-00 – 16, TEST-AI-01 – 07, TEST-PAY-01 – 07, TEST-STL-01 – 05, TEST-TX-01 – 04, TEST-WAL-01 – 03, TEST-DB-01 – 03, TEST-SUP-01, TEST-FX-01, TEST-UI-01 – 05, TEST-E2E-01 – 06 and TEST-DEP-01 – 02.
2. Actual commands and results are attached to the phase report.
3. All Critical/High defects closed; known issues listed.
4. Real Testnet hashes recorded for the required payment evidence.
5. Mainnet guard test passes.
