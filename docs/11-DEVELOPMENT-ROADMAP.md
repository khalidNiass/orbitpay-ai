# OrbitPay AI — Development Roadmap (Ten Phases)

| Field | Value |
|---|---|
| Document ID | ORBIT-DOC-11 |
| Version | 1.0.0 |
| Status | Approved documentation baseline (2026-12-16) |
| Related documents | [AGENTS.md](../AGENTS.md), [04-TECHNOLOGY-STACK.md](./04-TECHNOLOGY-STACK.md), [12-TESTING-AND-QA.md](./12-TESTING-AND-QA.md), [13-DEPLOYMENT-GUIDE.md](./13-DEPLOYMENT-GUIDE.md) |

## 0. Governance Rules for Every Phase

1. Only **one authorized phase** runs at a time. The user must explicitly approve the start of each phase.
2. Inspect the repository before changing anything. Preserve existing work. Make small, controlled changes.
3. No destructive Git or file commands without explicit permission (`git reset --hard`, `git clean`, force push, deleting unrelated files).
4. No unapproved package installation, replacement or technology substitution. Present blockers and proposed alternatives for approval.
5. Stop when required tests fail. Do not skip failed acceptance criteria. Report blockers immediately.
6. No commits, pushes, branch changes, merges, deployments or production changes without explicit user permission.
7. A phase is complete only when: all tasks are done, all acceptance criteria pass, required tests pass, evidence is provided, documentation is updated, and the user reviews and approves.
8. Every completion report lists: changed files, implemented functionality, test commands, actual results, known issues and supporting evidence. No invented results or transaction references.
9. Mainnet is never enabled by code, tests or CI.

## 1. Phase 1 — Project Foundation and Repository Setup

**Objectives:** Create a clean monorepo workspace, standards, environment templates, linting/formatting and CI foundation. No features.

**Prerequisites:** Approved documentation package; user authorizes Phase 1.

**Tasks:**
1. Inspect repository; confirm no conflicting files.
2. Define workspace layout (proposed: `apps/web`, `apps/api`, `packages/shared` for shared Zod schemas/constants; or `frontend/` + `backend/` — choose and record for approval before scaffolding).
3. Initialise root `package.json` with workspaces, TypeScript base config, `.nvmrc`/engines.
4. Add ESLint, Prettier, `.editorconfig`, `.gitignore` review.
5. Add `.env.example` files for web and api (names only, no secrets).
6. Add GitHub Actions workflow skeleton: install, lint, typecheck, build (tests enabled as they arrive).
7. Add `README` development section (preserving existing content).
8. Define branch/commit conventions (proposal only; no commits without permission).

**Dependencies:** None.

**Files/modules affected:** root configs, CI workflow, workspace scaffolding (to be approved).

**Restrictions:** No application features, no dependencies beyond approved tooling (TypeScript, ESLint, Prettier, Vite/Express only if scaffolding requested as part of foundation — keep Phase 1 to tooling and empty workspaces).

**Tests:** CI runs lint + typecheck on empty workspace; verify expected output and record.

**Acceptance criteria:** `npm run lint`, `npm run typecheck`, `npm run build` succeed; `.env.example` contains every env name from [04-TECHNOLOGY-STACK.md](./04-TECHNOLOGY-STACK.md) §7, including the approved §7.2 names (UA-001); no secrets committed; startup config validation fails closed when required or security-critical values are missing or invalid.

**Required evidence:** Commands + outputs, directory tree, CI run log, list of installed packages with versions and audit result.

**Definition of done:** All checks pass in CI; user approves layout and tooling.

---

## 2. Phase 2 — Frontend Foundation and Design System

**Objectives:** React/Vite application shell, routing, responsive layout, themes, reusable components and accessibility baseline. Pages may be presentational with empty states only.

**Prerequisites:** Phase 1 approved.

**Tasks:**
1. Scaffold React + TypeScript + Vite app in the approved workspace.
2. Implement tokens and themes from [03-DESIGN-SYSTEM.md](./03-DESIGN-SYSTEM.md) (light/dark/system).
3. Implement layout: sidebar, top bar, mobile drawer, skip link, footer.
4. Implement routing with placeholder pages for all 9 routes, protected-route wrapper (auth gate placeholder).
5. Build core components DS-001 – DS-017, DS-026, DS-027 (buttons, inputs, cards, badges, alerts, dialogs, table, pagination, toast, skeletons, empty/error states, copy, theme toggle).
6. Landing page static sections and animated hero illustration with reduced-motion fallback.
7. Accessibility checks in CI (Playwright + axe smoke) and keyboard focus styles.
8. Set up Zustand stores (theme, ui) and TanStack Query provider.

**Dependencies:** Phases 1; design system doc; package approvals for Vite/React/router/Zustand/TanStack Query/Zod/React Hook Form.

**Files/modules affected:** `apps/web` (or `frontend/`) all source, styles, tests.

**Restrictions:** No real wallet calls, no API calls beyond health stub if needed, no fake balances presented as real; placeholders must be clearly labelled or use empty states. No tailwind.

**Tests:** Vitest component tests for key components; Playwright smoke for Landing, navigation, theme switch, responsive drawer, axe serious violations = 0.

**Acceptance criteria:** All 9 routes render with layout; light/dark/system work and persist; no horizontal overflow at 320 px; keyboard navigation works; focus visible; reduced motion honored; `prefers-color-scheme` honored initially; tests pass; build succeeds.

**Required evidence:** Screenshots desktop/mobile light/dark; axe report; test output; build output.

**Definition of done:** Criteria met and user approves visual baseline.

---

## 3. Phase 3 — Backend Foundation and API

**Objectives:** Express modular-monolith skeleton, database foundation with Prisma, validation, error handling, OpenAPI and security middleware (auth endpoints can be stubs until Phase 5 where auth flow is completed, or implemented here per plan).

**Prerequisites:** Phase 2 approved (or parallel only if approved); Supabase project available (free tier) or local Postgres for development; Redis (Upstash) or local alternative for development — verify availability (OD-008).

**Tasks:**
1. Express app with module folders from [05-SYSTEM-ARCHITECTURE.md](./05-SYSTEM-ARCHITECTURE.md) §3.
2. Middleware: request ID, structured logger with redaction, helmet, CORS, body limit, rate-limit base (Redis), auth middleware (token verification), error handler, not-found handler.
3. Prisma setup; initial migrations for `User`, `Wallet`, `Session`, `AuthChallenge`, `UserPreference`, `SecurityEvent`, `AuditLog` base; connection to Supabase Postgres with pooling as supported.
4. Zod validation helpers and typed error model per [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §2.
5. Health and readiness endpoints.
6. OpenAPI/Swagger setup and spec route.
7. Config loader with startup env validation (fail fast).
8. Redis client wrapper with namespaced keys.

**Dependencies:** Phase 1; approved packages (Express, Prisma, Zod, jsonwebtoken or approved JWT lib, Redis client, OpenAPI tools, helmet, cors, pino or approved logger).

**Files/modules affected:** `apps/api` core, `prisma/`.

**Restrictions:** No Stellar calls, no AI calls, no payment endpoints yet; no Swagger in production without protection; no secrets in code.

**Tests:** Vitest unit + API integration tests for health, error envelope, validation, 404, rate-limit base; Prisma migration check; startup config failure test.

**Acceptance criteria:** `/api/v1/health`, `/api/v1/ready` work; migrations apply cleanly on a fresh DB; structured logs show redaction; OpenAPI serves; lint/typecheck/build pass; API tests pass.

**Required evidence:** Migration output, API test output, sample redacted log lines, OpenAPI screenshot or JSON, health check responses.

**Definition of done:** Criteria met, user approves API foundation.

---

## 4. Phase 4 — Stellar Integration

**Objectives:** Verified network configuration, SDK wrappers, asset allowlist, account/balance/fee retrieval and ledger query functions (backend read-only) plus frontend network config. No signing yet.

**Prerequisites:** Phase 3 approved; OD-006 verification research performed.

**Tasks:**
1. Research and record: Horizon URLs, network passphrases, explorer URL format, USDC issuers per network, fee API (official sources with URLs and date). Update [10-STELLAR-INTEGRATION.md](./10-STELLAR-INTEGRATION.md) and [15-TECHNICAL-DECISIONS.md](./15-TECHNICAL-DECISIONS.md).
2. Implement backend Stellar config module and allowlist.
3. Horizon client with timeouts/retries and typed errors.
4. Read-only wrappers: load account/balances, account existence, fee estimate, fetch transaction by hash, is-ledger-validated check.
5. Wallet API endpoints (`/wallet`, `/wallet/balances`, `/wallet/network-status`, `/wallet/account-exists`) with session scoping (temporary test auth if Phase 5 not done — must be removed before completion or use test-only middleware disabled in prod).
6. Confirm and record the Horizon Transaction object fields used for verification: `ledger`, `successful`, `source_account`, `envelope_xdr`; confirm the latest validated ledger source (`history_latest_ledger` or latest ledger endpoint); confirm `TransactionBuilder.setTimeout` / `setTimebounds` behavior. Record source URLs and date (OD-006).
7. Frontend network config and helper for formatting addresses.
8. Unit tests with mocked Horizon; live Testnet smoke script (manual, documented) that reads a known public Testnet account and records output.

**Dependencies:** Phase 3; `@stellar/stellar-sdk`; approved HTTP client (Node fetch or approved lib).

**Files/modules affected:** `apps/api/src/modules/stellar`, `apps/api/src/config/stellar.ts`, frontend `src/lib/stellar`.

**Restrictions:** No signing, no transaction submission from backend, no mainnet enablement or mainnet keys.

**Tests:** Unit tests for config guard, allowlist matching (wrong issuer rejected), balance parsing, error mapping; live Testnet read smoke.

**Acceptance criteria:** Live Testnet balance read works and is recorded; wrong-issuer USDC is rejected from the allowlist; no mainnet endpoint is reachable when `STELLAR_NETWORK=testnet`; config verification checklist completed (mainnet USDC may remain open); Horizon `ledger` field and latest-ledger source confirmed from official docs and recorded.

**Required evidence:** Verification notes with source URLs; test output; live read output (public data only).

**Definition of done:** Criteria met and user approves recorded network/asset values.

---

## 5. Phase 5 — Wallet Connection and Assets

**Objectives:** Freighter integration, signed authentication challenge, session management, wallet state, balances/assets display on Dashboard and Wallet pages.

**Prerequisites:** Phase 4 approved; OD-003/OD-004 research done; OD-012 decided or fiat estimates shown as "unavailable".

**Tasks:**
1. Verify Freighter packages and API methods from official docs; record versions.
2. Implement `WalletAdapter` (detect, connect, network, signMessage, signTransaction stub for later) and Zustand wallet store.
3. Implement backend auth challenge/verify/refresh/logout/sessions per [08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md) §4, including **SEP-53 signature verification** (prefix + UTF-8 message → SHA-256 → Ed25519 verify; 64-byte signature check; SEP-53 test vector) and the failure-safe logout with database fallback when Redis is unavailable.
4. Frontend auth flow: Connect Wallet → challenge → signMessage → session; silent refresh; failure-safe logout/disconnect with honest "not confirmed" notice; session-expired modal; wallet account/network change detection (`WatchWalletChanges` where supported plus mandatory pre-sign re-check of address and network).
5. Protected routes enforced; unauthenticated redirect.
6. Dashboard real data: address, balances (XLM primary, USDC separate, others separate), network status, receive address + QR, latest transactions placeholder.
7. Wallet page: active wallet card, balances, contacts CRUD API + UI (Contacts module), reconnect/disconnect, wrong-network warning.
8. Fiat estimate service and display (MVP scope, approved UA-003): select a rate source only after OD-012 approval, fetch rates server-side with timeout, store source and timestamp, cache with short TTL (`FX_RATE_CACHE_TTL_SECONDS`, approved UA-001), and return stale or unavailable states as "Fiat estimate unavailable". Never show an invented rate. Estimates are display-only and must not change the payment amount, asset, fee or spending-limit accounting. Implement the read-only endpoints in [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §6.1: `GET /fx/currencies` and `GET /fx/estimate`. Before OD-012 is approved, return an empty currency list or `available: false` with `PROVIDER_NOT_CONFIGURED`. Unit/API tests cover conversion, source and timestamp, cache expiry, stale and unavailable handling, and no change to payment or limit data (TEST-FX-01).
9. Security header/CSP verified in deployment preview or local production build.

**Dependencies:** Phase 4; Freighter; auth packages; QR library; OD-012 for the fiat rate source and supported currencies (UA-003 approved scope; UA-001 approved `FX_RATE_CACHE_TTL_SECONDS`); Playwright with a wallet test double (Freighter not available in headless CI by default — use a test-only adapter double for E2E; real Freighter extension manual verification on Testnet is required evidence).

**Files/modules affected:** `modules/auth`, `modules/wallet`, `modules/users`, `modules/contacts`, `modules/security` (session events), frontend auth/wallet/dashboard/wallet pages.

**Restrictions:** Never request/store secrets; no payment signing yet; AI not yet.

**Tests:** Unit tests for challenge generation, signature verify (valid/invalid/replayed/expired), token issue/verify, revocation; API tests for auth and ownership; Playwright with wallet double for connect/disconnect; manual Testnet Freighter connect evidence (screenshots).

**Acceptance criteria:** Real Freighter connection + challenge signature on Testnet works (SEP-53 procedure); replay/expired challenge rejected; invalid signature length/encoding rejected; logout revokes immediately (old token rejected); logout timeout/5xx/Redis-down paths fail safe and never claim false confirmation; revoked refresh token reuse rejected; wallet account change ends the session and network change blocks payments; 7-day session expiry enforced; Testnet/Mainnet identity separation test passes; Dashboard shows real Testnet balances; wrong network warns; `GET /fx/currencies` and `GET /fx/estimate` match [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §6.1; before OD-012 they return an empty list or `available: false`; an available fiat estimate shows source and timestamp, never a guessed rate, and never changes the payment amount, asset, fee or limit accounting.

**Required evidence:** Test output, screenshots, manual connect session log, session table snippet (hashed tokens only).

**Definition of done:** Criteria met, user approves auth and wallet flow.

---

## 6. Phase 6 — AI Payment Assistant

**Objectives:** Provider-independent AI adapter with primary + fallback, structured outputs validated with Zod, conversation history with privacy controls, suggested prompts, read-only tools, payment draft cards.

**Prerequisites:** Phase 5 approved; OD-001/OD-002 verified and approved (provider accounts/keys in env).

**Tasks:**
1. Research and verify primary/fallback provider capabilities, limits and terms; record (OD-001/002).
2. Implement `AiProvider` adapters; config-driven selection; timeouts; fallback logic.
3. Implement prompt builder (system prompt, injection resistance), tool executor (read-only tools), schema validation + repair + reject.
4. Implement `/ai/*` endpoints, conversation storage with opt-out, deletion, suggested prompts.
5. Frontend AI Assistant page: chat UI, suggestions, streaming/typing indicator (per decision), payment intent cards, clarification rendering, conversation list and actions.
6. Enforce AI rate limits and daily caps.
7. Tests: mocked provider unit tests; one live provider test recorded as evidence (redacted).

**Dependencies:** Phase 5; approved AI SDK or direct HTTP client; OD-001/002.

**Files/modules affected:** `modules/ai`, frontend `pages/assistant`, `lib/ai`.

**Restrictions:** AI cannot sign/submit/write; no auto-action from drafts; no storing when saving is off; no secrets to provider.

**Tests:** TEST-AI-01 – TEST-AI-07; TEST-API-10; Playwright conversation with mocked provider and one real provider smoke (manual or gated).

**Acceptance criteria:** Draft flow, clarification flow, refusal of policy conflicts, contact disambiguation, tool reads real wallet data, schema validation rejects malformed/extra fields, saving off persists nothing, delete conversation keeps payment records, rate limits work.

**Required evidence:** Test output, redacted provider exchange sample, screenshots of chat and draft card.

**Definition of done:** Criteria met, user approves AI behaviour.

---

## 7. Phase 7 — Payment Validation, Security and User Authorization

**Objectives:** Payment intents, limits, recipient validation, idempotency, review screen, Freighter approval, signed XDR validation, security warnings and controls.

**Prerequisites:** Phase 6 approved; Phase 4 asset verification; kill switch design.

**Tasks:**
1. Implement payments module: intent creation, state machine, idempotency, events, expiry, and the scheduled reconciliation job defined in [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §10.1 (`AWAITING_APPROVAL` release at `authorizationExpiresAt`; `SIGNED`/`SUBMITTED`/`PENDING_VERIFICATION`/`VERIFICATION_REQUIRED` release only after the actual `txMaxTime + 60 s` passes and Horizon confirms the hash is absent on a validated ledger; a broadcast rejection alone does not release).
2. Implement contacts lookup for recipients, warnings (new recipient, unusual amount, insufficient balance, wrong network, suspicious address/name mismatch).
3. Implement spending limits: per-asset limits CRUD (XLM and USDC rows), atomic reservation/commit/release guarded against double release, daily UTC reset, usage API, Security page UI per [06-DATABASE-DESIGN.md](./06-DATABASE-DESIGN.md) §3.7–3.8.
4. Implement `/authorize`, `/reject`, `/signed`, `/submitted`; store `authorizationExpiresAt` and the returned `txMaxTime` upper bound at `/authorize`; decode/validate signed XDR including **timebounds** (`maxTime` above 0 and no later than the returned upper bound, still in future) and **signer-key validation** against the session wallet key; store the envelope's actual `maxTime` as `txMaxTime`; enforce tx hash uniqueness.
5. Implement frontend Send Payment 4-step flow with review, warnings, Freighter signing, timebounds set from `txMaxTime`, broadcast, pending state; fiat estimate display with source/timestamp or "unavailable" (PRD-038); Accept prefill from AI draft token; force fresh review on repeat.
6. Frontend wallet adapter `signTransaction`; wrong-network block.
7. Security tests for idempotency, concurrency, limit bypass, XDR mismatch, kill switch, rate limits.

**Dependencies:** Phase 6; approved packages (no new ones expected beyond existing).

**Files/modules affected:** `modules/payments`, `modules/spending-limits`, `modules/security`, `modules/audit`, frontend send flow, wallet adapter signing.

**Restrictions:** Backend never signs or broadcasts; no auto-resubmit with new sequence; no success before verification (verification may be minimal pass-through to Phase 8 but UI must show pending until then; end-to-end payment verification evidence is required in Phase 8/9).

**Tests:** TEST-PAY-01, 02, 03, 05, 06, 07; TEST-SEC-07, 08, 09, 10, 16; TEST-DB-02; integration tests with mocked Horizon for signed XDR validation (including timebounds and signer key) and verification transitions; manual real Testnet payment recorded (real hash) if Phase 8 verification code is ready, otherwise Phase 8.

**Acceptance criteria:** Real Testnet payment can be prepared, reviewed, signed in real Freighter (manual evidence), broadcast and observed; transactions always carry timebounds ending at or before the authorization limit; limits enforced atomically under concurrent requests (automated test); reservation expiry/reconciliation never releases a reservation while a signed transaction can still confirm; duplicate submits do not duplicate payments; mismatch XDR rejected; reject in Freighter leaves state `Rejected by user` and releases the reservation; UI never shows success before verification.

**Required evidence:** Test output, concurrency test log, screenshots of review and Freighter prompt, kill-switch test.

**Definition of done:** Criteria met (Phase 7 verification may defer the final authoritative success check to Phase 8 by explicit agreement recorded in the report), user approves.

---

## 8. Phase 8 — Transactions and History

**Objectives:** Authoritative ledger verification, transaction record store, external activity sync, filters, details, pagination, CSV export, explorer links, Support/Help module completion.

**Prerequisites:** Phase 7 approved.

**Tasks:**
1. Implement verification service per [10-STELLAR-INTEGRATION.md](./10-STELLAR-INTEGRATION.md) §8 with polling, background job and the reconciliation job; use `ledger` (not `ledger_attr`), `successful`, and the latest validated ledger check.
2. Implement `TransactionRecord`/`TransactionVerification` writes; `SUCCESSFUL` only with verified record; ledger failure releases reservation.
3. Sync external wallet activity from Horizon; merge with OrbitPay AI records; filters, search, pagination.
4. Transaction History page with filters in URL, details, CSV export, explorer links.
5. Complete Help & Support: articles, search, tickets, messages, status, feedback, secret screening, AI help assistant (uses same AI adapter with restricted help prompt) and escalation.
6. Notifications module and UI bell/preferences.
7. Complete Dashboard latest transactions with real verified data and source distinction.
8. Real Testnet end-to-end payment test collecting real hashes for verified success, rejected, failure cases.

**Dependencies:** Phase 7.

**Files/modules affected:** `modules/transactions`, `modules/support`, `modules/notifications`, frontend transactions/support/dashboard.

**Restrictions:** No fake status; external records not labelled OrbitPay AI; no success from broadcast response.

**Tests:** TEST-PAY-04 (real hash evidence), TEST-STL-03/04, TEST-TX-01 – 04, TEST-SUP-01, API tests for support endpoints.

**Acceptance criteria:** Real Testnet payments show `Successful` only after verified ledger outcome with matching hash and fields; external transactions visible and labelled; CSV export matches filters; explorer links open real transactions; support flow works with secret screening.

**Required evidence:** Real Testnet tx hashes (success and at least one non-success or failure test as feasible), verification record excerpts, CSV sample, screenshots.

**Definition of done:** Criteria met and user approves.

---

## 9. Phase 9 — Testing, QA and Security Review

**Objectives:** Complete automated test coverage, critical security checks, Testnet end-to-end journeys, remediation and final review.

**Prerequisites:** Phase 8 approved.

**Tasks:**
1. Close coverage gaps to ≥ 80% for critical backend modules (auth, payments, limits, AI validation, verification).
2. Full Playwright critical journeys on a staging/Testnet environment.
3. Security tests TEST-SEC-01 – 16 and manual checklist (TEST-SEC-00; secrets, logs, headers, CORS, kill switch, dependency audit).
4. Accessibility audit with axe and keyboard review.
5. Rate limit tuning and recording of final thresholds.
6. Fix all critical/high defects; document known issues and limitations.
7. Produce QA report with commands and actual results.

**Dependencies:** Phase 8.

**Files/modules affected:** Tests, small fixes, docs updates.

**Restrictions:** No weakening assertions to pass; no silent skip; no mainnet.

**Tests:** Full suite: `npm test`, `npm run test:api`, `npm run test:e2e`, `npm run test:security`, coverage report, build.

**Acceptance criteria:** All tests pass; coverage target met for critical modules; no critical/high security findings open; required real Testnet evidence present; accessibility serious violations = 0.

**Required evidence:** CI run links/logs, coverage report, security checklist, Testnet hashes, screenshots.

**Definition of done:** Criteria met and user approves QA report.

---

## 10. Phase 10 — Deployment, Documentation and Hackathon Submission

**Objectives:** Deploy to Vercel/Render on Testnet with health checks, finalize documentation, collect evidence and prepare hackathon submission. Mainnet is **not** enabled.

**Prerequisites:** Phase 9 approved; OD-007 domains, OD-008 hosting limits, OD-009 monitoring verified.

**Tasks:**
1. Prepare build and deploy settings; environment variables in dashboards; separate preview/production with Testnet only.
2. Configure custom subdomains; HTTPS; CORS allowlist; cookie domain.
3. Configure health checks and free-tier uptime monitoring; alert to owner (no secrets in URLs).
4. Verify production deployment: smoke tests read-only + one small real Testnet payment with evidence.
5. Finalize all docs, traceability matrix, open decisions, README status.
6. Collect hackathon materials: problem, solution, architecture diagram, live Testnet demo link, real hashes, screenshots, known limitations, no unverified claims.
7. Deployment runbook and rollback/kill-switch procedure.

**Dependencies:** Phase 9; user approval for deployment actions; accounts for Vercel/Render already provisioned by user.

**Files/modules affected:** Deploy configs, docs, README, submission document.

**Restrictions:** No Mainnet activation. No secrets in repo. Deployment only after explicit permission.

**Tests:** TEST-DEP-01 (build on CI, health checks, smoke), TEST-DEP-02 (mainnet guard test).

**Acceptance criteria:** Production Testnet deployment healthy; smoke tests pass; one real Testnet payment verified in production recorded; docs complete; mainnet guard confirmed; submission package complete.

**Required evidence:** Deploy logs, health endpoint outputs, live URL, real tx hash, screenshots, submission document.

**Definition of done:** Criteria met, user approves, and only then may Mainnet planning start under the separate Mainnet release process.
