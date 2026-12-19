# OrbitPay AI — Technical Decisions and Open Decisions Register

| Field | Value |
|---|---|
| Document ID | ORBIT-DOC-15 |
| Version | 1.0.0 |
| Status | Approved documentation baseline (2026-12-16) |
| Related documents | All documentation files. Architecture: [05-SYSTEM-ARCHITECTURE.md](./05-SYSTEM-ARCHITECTURE.md); stack: [04-TECHNOLOGY-STACK.md](./04-TECHNOLOGY-STACK.md) |

## 1. Purpose

This document records approved decisions (ADR-style) and the register of open decisions. An open decision is **not** an approved technical fact. Do not present an open item as decided.

## 2. Approved Decisions

| ID | Topic | Decision | Consequences | Status |
|---|---|---|---|---|
| ADR-001 | Application shape | Web SPA (React + Vite) + Express modular-monolith API | Simple deployment on Vercel + Render; clear module boundaries | Approved |
| ADR-002 | Network strategy | Testnet first; Mainnet only after manual gate and separate environment | Network identity in data model; startup guard | Approved |
| ADR-003 | Authentication | Wallet-only with signed one-time challenge and 7-day session | No passwords/email; challenge table and Redis nonce | Approved |
| ADR-004 | Account identity | One account per `(wallet address, network)` | Testnet and Mainnet identities always separate | Approved |
| ADR-005 | Signing authority | Freighter signs; backend never signs | Backend can only decode/verify XDR | Approved |
| ADR-006 | Broadcast location | Frontend broadcasts signed transaction to Stellar | Browser must reach Horizon; CSP connect-src includes Horizon | Approved |
| ADR-007 | Verification authority | Backend independently verifies on a validated ledger | No success without stored verification record | Approved |
| ADR-008 | AI architecture | Provider-independent adapter with primary + fallback; strict JSON + Zod | Providers pluggable; output validated and domain-checked | Approved |
| ADR-009 | AI permissions | Read-only tools and draft preparation only; no write tools | Contacts/limits not modifiable by AI | Approved |
| ADR-010 | Asset scope | XLM + network-specific USDC only; allowlist by code + issuer | Exact issuer values are open (OD-005) | Approved scope |
| ADR-011 | Spending limits model | Per-asset mandatory per-transaction and daily limits; atomic reservation; daily reset 00:00 UTC | Normalized per-asset `SpendingLimit`/`SpendingUsage` tables keyed by `assetKey`; row locking; guarded create/commit/release; reservation expiry rules in [06-DATABASE-DESIGN.md](./06-DATABASE-DESIGN.md) §3.8.1 and [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §10.1 | Approved |
| ADR-012 | Idempotency | Client idempotency key per intent; unique intent ID and tx hash | Replays return original result | Approved |
| ADR-013 | Data access | Backend-only database access via Prisma; separate Supabase project per network | No frontend DB/Supabase credentials | Approved |
| ADR-014 | Styling | Custom CSS with tokens; no CSS framework | Full control; consistent design system | Approved |
| ADR-015 | Hosting | Vercel frontend, Render backend, Supabase DB, Upstash Redis, GitHub Actions; no Docker | Free-tier limits to verify (OD-008) | Approved |
| ADR-016 | Logging | Structured JSON logs with redaction; 1-year audit retention | No sensitive values in logs | Approved |
| ADR-017 | Mainnet kill-switch | Payments kill switch disables preparation and submission in incidents | Env + DB flag; returns PAYMENTS_DISABLED | Approved |
| ADR-018 | AI conversation privacy | Saving configurable; deletion never deletes payment/chain records | Stateless mode when saving off | Approved |
| ADR-019 | Fiat estimates | Display only when a verified rate exists; otherwise unavailable. No combined cross-asset fiat valuation on Dashboard | Avoid fabricated figures | Approved |
| ADR-020 | Shared schemas | Share Zod schemas/constants between web and api where practical (workspace package or duplicated types with contract tests) | Final packaging decided in Phase 1 | Approved principle |
| ADR-021 | Monetary storage | Store Stellar amounts as PostgreSQL `NUMERIC(20,7)` through Prisma `Decimal`; API returns fixed-scale decimal strings; never use floating point for money | Fixed in the Phase 3.2 initial migration and schema comments | Approved (Phase 3.2, 2026-12-18) |
| ADR-022 | Database connection | Use one Supabase Session Pooler `DATABASE_URL` (TLS required, `sslmode=require`) for both Prisma runtime and migrations; no `DIRECT_URL` | Single private connection in `apps/api/.env`; no second connection variable | Approved (Phase 3.2, 2026-12-18) |

## 3. Design Decisions Recorded for Later Phases (not open service choices)

These are documentation-level recommendations that require confirmation during the named phase, not separate products:

| Item | Recommendation | Phase to confirm |
|---|---|---|
| Monorepo layout | `apps/web`, `apps/api`, `packages/shared` | 1 |
| Router package | Standard React Router package compatible with chosen React version | 1 |
| JWT library | Well-maintained JWT library or Node crypto-based tokens; record choice | 3 |
| Logger library | Structured logger (e.g., pino) with redaction hooks | 3 |
| Horizon client library | Backend uses official Stellar SDK `Horizon.Server` (no separate HTTP client for Stellar) | 4 |
| HTTP client for AI providers | Provider SDK or fetch; choose per verified provider | 6 |
| CSV generation | Small self-written serialiser (no new dependency) | 8 |
| AI response streaming | Non-streaming with typing indicator (simpler validation) | 6 |
| Signed XDR storage | Hash only; frontend keeps XDR for retry | 7 |
| Account deletion | Immediate revocation + anonymisation of retained records | 3/7 |
| Auth message signature | SEP-53: `SHA-256("Stellar Signed Message:\n" || UTF-8(message))`, Ed25519 verify, 64-byte signature check | 5 |
| Transaction timebounds | `/authorize` returns `authorizationExpiresAt` and a `txMaxTime` upper bound (`<= authorizationExpiresAt`); the unsigned expiry is `authorizationExpiresAt`. Signed envelope `maxTime` must satisfy `0 < maxTime <=` that upper bound and still be in the future. `/signed` stores the actual envelope `maxTime` as the intent's `txMaxTime`; after signing, expiry uses only actual `txMaxTime + 60 s` with confirmed Horizon absence. Use `TransactionBuilder.setTimeout` or `setTimebounds`. | 7 |
| AI response contract | Internal strict model schema (`09` §4) mapped to canonical strict transport schema (`07` §9.2) | 6 |
| Wallet change detection | Freighter `WatchWalletChanges` where supported plus mandatory pre-sign address/network re-check | 5 |

## 4. Open Decisions Register

| ID | Topic | Current status | Why it matters | Technical impact | Recommended verification method | Phase | Approval required |
|---|---|---|---|---|---|---|---|
| OD-001 | Exact free-tier AI provider (primary) | Approved for implementation (2026-12-19): Gemini Developer API, model `gemini-3.5-flash-lite` (free tier only; no paid tier). Keys optional at startup; absent keys return `503 AI_UNAVAILABLE` while the API stays up. | Provider capability, structured output, free-tier quotas and terms decide feasibility | Adapter implementation, prompt/schema support, rate limits, cost | Check official provider docs/pricing/terms; test structured output and limits; record source URLs and date | 9 (Stage 1) | Yes (user approves provider and account) |
| OD-002 | Fallback AI provider | Approved for implementation (2026-12-19): Groq, model `openai/gpt-oss-20b` (free tier only; no paid fallback). Triggered by primary timeout, HTTP/network error, rate limit or invalid output after one repair. | Availability if primary fails or hits limits | Adapter config, keys, error handling | Verify second provider supports structured output and free tier; test failover | 9 (Stage 1) | Yes |
| OD-003 | Compatible Stellar wallet package versions (Freighter npm packages, QR library, others) | Open | API stability and security | `package.json` versions, adapter code | Official Freighter npm/GitHub release notes; check compatibility with current React/TS; `npm audit` | 5 (QR in 2) | Yes (dependency policy) |
| OD-004 | Official wallet integration methods (Freighter API: connect, getNetwork, signMessage, signTransaction, wallet-change events) | Open. Current official Freighter docs list `requestAccess`, `getAddress`, `getNetwork`, `signMessage` (SEP-53), `signTransaction`, and `WatchWalletChanges`; exact package versions and return shapes still need confirmation. | Auth and signing correctness and UX | Wallet adapter implementation, message format/encoding, response fields | Read official Freighter developer docs and package types; test on Testnet with real extension; record method names, versions and return shapes | 5 | Yes |
| OD-005 | Correct USDC issuer and asset identifiers per network | Open | Wrong issuer = wrong asset; critical for payments | Asset allowlist, balance detection, verification, explorer checks | Official Circle and Stellar documentation / issued asset lists for Testnet and Mainnet; verify by comparing live account trustline issuer; record source URLs and date | 4 (Mainnet value re-verified before Mainnet) | Yes |
| OD-006 | Exact Stellar network-service APIs and endpoints (Horizon URLs, passphrases, fee endpoint, tx lookup, explorer URL format, retry docs) | Open | Core integration correctness | Config module, Horizon client, explorer links | Official Stellar developer docs and SDK `Networks` constants; live Testnet read checks; record values | 4 | Yes (recorded verification) |
| OD-007 | Custom domain and subdomain names (app/api) | Open | CORS, cookies, auth challenge domain, links | Env vars, DNS, allowed origins | Domain availability/registrar check by owner; choose subdomains | 10 (config earlier) | Yes |
| OD-008 | Actual hosting free-tier limits and costs (Vercel, Render, Supabase, Upstash, GitHub) | Open | Feasibility, sleep behaviour, quotas | Deployment design, Redis/DB connection limits, cold starts | Review official pricing/limits pages; record limits and date in [13-DEPLOYMENT-GUIDE.md](./13-DEPLOYMENT-GUIDE.md) §11 | 1/3/10 | Yes |
| OD-009 | Monitoring provider | Open | Uptime and alerting | DSN/env vars, health checks, alert destinations | Compare free-tier monitoring options; choose one with uptime checks and error tracking if available | 10 (may start Phase 9) | Yes |
| OD-010 | Pricing plan details | Open | Future pricing content (not shown on the approved Phase 2 landing page) | Static content only if later approved; no billing code in MVP | Product decision by owner; until decided show no pricing and no payment collection | Future content update | Yes |
| OD-011 | Supported additional languages (beyond English) | Open | i18n scope, AI language support, support content | Locale catalogues, AI prompt language handling, tests | Product decision; check translation effort and UI fit | Post-MVP / settings scaffolding in 2 | Yes |
| OD-012 | Preferred fiat currencies supported for estimates, and FX rate provider | Open | Fiat estimate display and currency settings. Fiat estimates are approved MVP scope under UA-003; this decision chooses the provider and currency list. | Currency list and per-currency rounding, FX provider adapter and endpoint in API-021, cache, source/timestamp display; without it API-021 returns an empty list or `available: false` | Choose supported currency list and per-currency precision; verify a free FX rate source (official or trusted source, caching, stale/unavailable handling, disclaimer). Record source URLs and date. | 2 (UI) / 5 (service; [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §6.1, roadmap Phase 5 task 8) | Yes |

## 5. User Approval Register (UA Register — approved)

The user explicitly approved UA-001, UA-002 and UA-003 on **2026-12-16**. These decisions are approved and their conditions are binding for implementation. OD-001 – OD-012 remain open; an approval here does not resolve an open decision.

| ID | Existing approved requirement | Approved decision | Reason | Impact | Alternatives considered | Approval conditions (binding) | Phase affected | Status |
|---|---|---|---|---|---|---|---|---|
| UA-001 | Approved stack and security controls (ARCH-009, SEC-010H, SEC-018, STL-024, SEC-017); env names in [04-TECHNOLOGY-STACK.md](./04-TECHNOLOGY-STACK.md) §7 | Adopt the environment variable contract in [04-TECHNOLOGY-STACK.md](./04-TECHNOLOGY-STACK.md) §7.2: `PAYMENTS_ENABLED`, `MAINNET_APPROVAL_FLAG`, `STELLAR_VERIFICATION_WINDOW_SECONDS`, `STELLAR_ASSET_ALLOWLIST`, `AI_TIMEOUT_MS`, `AI_DAILY_MESSAGE_CAP`, `FX_RATE_CACHE_TTL_SECONDS`; rename `SENTRY_DSN` to provider-neutral `MONITORING_DSN`; define `JWT_ACCESS_SECRET` (access JWT signing) and `JWT_REFRESH_SECRET` (HMAC key for refresh-token hashing). `PAYMENTS_ENABLED` and `MAINNET_APPROVAL_FLAG` are security-critical. | Other documents already depend on these controls, but the names were missing from the approved registry. | Startup config validation, kill switch, Mainnet guard, AI limits, verification window, FX cache, token hashing. | Keep prose-only controls (not testable); use different names; defer FX cache variable until OD-012. | **Security-critical configuration must fail safely:** startup fails closed when a required or security-critical variable is missing or invalid; payments fail closed (deny) when `PAYMENTS_ENABLED` or `MAINNET_APPROVAL_FLAG` cannot be read or validated; Mainnet never starts without an exact approved `MAINNET_APPROVAL_FLAG`; the flag is never set in Testnet, CI or tests; secrets are never committed or logged. | 1 (env templates), 3 (config loader), 5–8 (use) | **Approved 2026-12-16** |
| UA-002 | PRD-027, PRD-028, PRD-029, PRD-091; UI-025, UI-069 | Conversation deletion policy: deleting one conversation or "Clear all" hard-deletes rows from active application storage promptly. No 30-day soft-delete retention. Backup copies may remain only for the hosting provider's backup retention window, which must be verified (OD-008) and disclosed in the UI and user guide. Conversation deletion never deletes payment records or on-chain transactions. | The earlier database document contradicted itself (soft delete with 30-day purge vs prompt hard delete). Users must get an honest explanation. | Database deletion code, UI confirmation text, user guide, backup disclosure, privacy review. | Short soft-delete window (must be disclosed); immediate hard delete with no backup disclosure (not honest if backups exist). | Actual backup retention must be **verified under OD-008 before making specific retention promises**. Until verified, UI and guide say only that backup copies may remain for the backup retention period, with no specific number. The retention period and source URL are recorded in [13-DEPLOYMENT-GUIDE.md](./13-DEPLOYMENT-GUIDE.md) §11 before public use. | 3 (schema), 6 (AI conversations), 7 (UI), 10 (deployment disclosure) | **Approved 2026-12-16** |
| UA-003 | PRD-021, PRD-038, PRD-085; OD-012 | Fiat estimates stay in MVP scope. Roadmap Phase 5 task 8 implements rate fetching, source/timestamp, caching, stale/unavailable handling and tests; no invented provider is assumed. | Fiat estimates were approved scope but had no roadmap task. | Adds a small backend rate service and UI estimate display; no custody or settlement. | Defer fiat estimates to post-MVP (requires changing PRD-038 from Should and PRD-021/PRD-085 expectations). | Fiat **provider and supported currencies remain open under OD-012**; no provider is chosen by this approval. **Estimates are display-only and must not change the payment amount, asset, fee or spending-limit accounting.** When no verified rate exists, show "Fiat estimate unavailable"; never invent a rate. | 5 (service), 7 (payment review display), 2 (settings UI) | **Approved 2026-12-16** |

**Approval record:** UA-001, UA-002 and UA-003 approved by the user on 2026-12-16. Conditions above remain in force and must be verified in the named phases. No other UA item exists.

## 6. Conflict Log

Rules applied when requirements interact:

- **Privacy vs. audit retention:** user deletion is allowed, but security/audit records are retained for one year and payment records are anonymised for integrity; this is documented in the Settings UI (PRD-091) and [06-DATABASE-DESIGN.md](./06-DATABASE-DESIGN.md) §7.
- **Spending limits vs. self-custody:** limits apply to OrbitPay AI flows only; stated in PRD-080 and the guide.
- **Landing pricing (PRD-010) vs. no unimplemented capabilities:** the approved Phase 2 landing page shows no pricing plans; pricing details remain open under OD-010.
- **Conversation deletion vs. backups (approved, UA-002):** active storage deletion is prompt; backup retention is disclosed separately and is not presented as immediate erasure; no specific retention period is promised until verified under OD-008.
- **AI read scope vs. approved PRD (resolved):** extra AI read tools for limits and recent transactions were removed so the AI matches PRD-031 and PRD-033.

## 6.1 Phase 7 Send Payment implementation notes (2026-12-18)

- **Implementation, not a decision change:** Phase 7 keeps Testnet only, XLM plus explicitly allowlisted USDC only, backend non-signing/no-broadcast, and independent Horizon verification. OD-005 (USDC issuer) remains open; no issuer is defaulted and USDC stays unavailable until both `STELLAR_ASSET_ALLOWLIST` and `USDC_ASSET_ISSUER` are explicitly configured with a verified issuer.
- **Default spending limits:** on first use, `SpendingLimit` rows are auto-persisted with XLM/USDC per-transaction `100.0000000` and daily `500.0000000` and a `DEFAULT_LIMIT_APPLIED` warning. XLM reserves amount + fee; USDC reserves amount only (fee is paid in XLM). Limits remain enforced server-side and are not client-trusted.
- **Verification:** ledger confirmation requires a validated ledger (`ledger > 0 && ledger <= latestLedger`) plus matching hash/source/destination/asset/amount/memo and `successful === true`. Broadcast responses are only hints. Expiry is evaluated lazily on payment requests; a scheduled background reconciliation worker and transaction history sync remain deferred to Phase 8.
- **Scope notes:** the Phase 7 prepare request uses a flat recipient string (contacts not implemented), no memo, no fiat estimate, no AI draft prefill, and no AI Assistant. The `20261219000000_phase7_payments` migration is applied to the configured Supabase database (`prisma migrate status` reports schema up to date). Real Freighter/Varial extension signing and a real Testnet transaction remain manual evidence.

## 6.2 Phase 9 Stage 1 AI provider approval notes (2026-12-19)

- **Implementation, not a decision change beyond OD-001/OD-002 approval:** Phase 9 Stage 1 implements the stateless AI core with direct HTTP provider adapters. Primary is Gemini Developer API `gemini-3.5-flash-lite`; fallback is Groq `openai/gpt-oss-20b`. Both model identifiers are fixed in code; environment values `gemini`/`groq` select only the approved primary/fallback slots. No paid provider or model is selected automatically.
- **Configuration:** `AI_PRIMARY_PROVIDER`, `AI_PRIMARY_API_KEY`, `AI_FALLBACK_PROVIDER`, `AI_FALLBACK_API_KEY`, `AI_TIMEOUT_MS` and `AI_DAILY_MESSAGE_CAP` keep existing names. Absent provider configuration leaves the API operational and makes AI requests return `503 AI_UNAVAILABLE`; partial/malformed configuration fails validation without revealing keys.
- **Scope notes:** no conversation persistence or database migration, no contacts tool (no Contact model exists), no transaction-status tool, no `draftToken`, no preferences API, no frontend AI UI and no live provider calls using real wallet/payment data. AI drafts never create or reserve a `PaymentIntent`; the existing `/send` workflow remains the only payment preparation/execution path after explicit user action.

## 7. Decision Change Process

Any change to an approved decision requires: a short proposal, impact analysis across documents, an entry here with status `Proposed` (or in the UA register for user-approval items), and explicit user approval before implementation. Update the related documents and traceability matrix in the same change.
