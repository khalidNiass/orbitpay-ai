# OrbitPay AI — Technology Stack

| Field | Value |
|---|---|
| Document ID | ORBIT-DOC-04 |
| Version | 1.0.0 |
| Status | Approved documentation baseline (2026-12-16) |
| Related documents | [03-DESIGN-SYSTEM.md](./03-DESIGN-SYSTEM.md), [05-SYSTEM-ARCHITECTURE.md](./05-SYSTEM-ARCHITECTURE.md), [15-TECHNICAL-DECISIONS.md](./15-TECHNICAL-DECISIONS.md) |

## 1. Rule

The technologies below are approved. Do not silently replace, add or remove them. A proposed change must be presented for approval with reasons and recorded in [15-TECHNICAL-DECISIONS.md](./15-TECHNICAL-DECISIONS.md).

Exact package versions are **not fixed in this document**. Pin versions in `package.json` at the start of the relevant phase after checking official release notes and compatibility (see TR-021). Version choices that affect a specific open decision (e.g., Freighter packages) are tracked there.

## 2. Frontend Stack

| ID | Technology | Role | Constraints |
|---|---|---|---|
| TR-001 | TypeScript (strict) | Language | `strict: true`; no implicit `any` |
| TR-002 | React | UI library | Function components and hooks; no class components |
| TR-003 | Vite | Build and dev server | Frontend builds to static assets |
| TR-004 | Custom CSS | Styling | Token-based; no Tailwind/MUI/CSS-in-JS |
| TR-005 | Zustand | Client UI state (session, theme, wallet, drafts) | Server data belongs in TanStack Query, not Zustand |
| TR-006 | TanStack Query | Server state, caching, retries | Retries disabled for mutations that create payments |
| TR-007 | React Hook Form | Form state and validation | Paired with Zod resolver |
| TR-008 | Zod | Client-side schema validation | Shares schema shapes with backend where practical; client validation never replaces server validation |
| TR-009 | `@stellar/stellar-sdk` | Transaction construction, address parsing, network config | Official Stellar SDK only |
| TR-010 | Freighter wallet adapter | Wallet detection, public key, network, message signing, transaction signing | Freighter-first adapter interface; no secret key handling. Phase 4 (2026-12-18) uses the official Freighter/Varial SDK `@stellar/varial-sdk@7.0.0` with its message-based API methods `isConnected`, `isAllowed`, `requestAccess`, `getAddress`, `getNetwork` and `disconnect`. Phase 5 (2026-12-18) adds official `signMessage` (SEP-53) and `WatchWalletChanges`; Phase 7 (2026-12-18) adds official `signTransaction` (`SUBMIT_TRANSACTION`) for the Send Payment flow. |
| TR-011 | Lightweight QR-code library | Local QR generation | No network calls; client-side only (OD-003 for exact package) |
| TR-012 | Recharts | Charts (e.g., spend per day on Dashboard/Security) | Light usage only; must respect theme colours |

### 2.1 Frontend Architecture Constraints

- Routes via a router library; exact router choice is a minor dependency approval item (default: the standard React router package compatible with React version in use).
- No `localStorage` or `sessionStorage` for auth tokens if a more secure option is available; see [08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md) §4. Session state is held with short-lived access token in memory and refresh via HttpOnly cookie.
- Freighter API calls are isolated in `src/lib/wallet/` behind a `WalletAdapter` interface so future wallets can be added in Phase 5+ without rewriting pages.
- The frontend never holds the Supabase service key or any backend secret.

## 3. Backend Stack

| ID | Technology | Role | Constraints |
|---|---|---|---|
| TR-013 | Node.js (current LTS) | Runtime | LTS version pinned in `.nvmrc` / engines field |
| TR-014 | TypeScript (strict) | Language | Shared `tsconfig` strict settings |
| TR-015 | Express | HTTP server | Modular monolith; see module list in [05-SYSTEM-ARCHITECTURE.md](./05-SYSTEM-ARCHITECTURE.md) |
| TR-016 | Modular monolith | Architecture style | Each domain module owns its routes, service, validation and data access; no cross-module writes except through exported service interfaces |
| TR-017 | Prisma ORM | Database access and migrations | Only backend uses Prisma; no raw SQL unless justified and reviewed |
| TR-018 | Supabase PostgreSQL | Managed database | Accessed only from the backend through the connection string; service-role key server-side only |
| TR-019 | Redis via Upstash | Rate limiting, challenges/nonces, idempotency locks, short-lived caches | Separate logical key prefixes; TLS connection |
| TR-020 | Zod | Server-side request/response validation | Every endpoint validates body, query, params and AI output |
| TR-021 | OpenAPI / Swagger | API contract and docs | `/api/docs` served in non-production or behind auth in production; spec generated or maintained in repo |

### 3.1 Backend Architecture Constraints

- Layered modules: `routes → validation → service → repository (Prisma) → response`. Cross-cutting middleware: auth, rate limit, request ID, structured logging, error handler.
- No transaction signing anywhere in the backend (NR-002, NR-004). The backend may **decode** and **verify** signed XDR but never produce a signature.
- Typed error model with stable error codes (see [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §2).
- All secrets through environment variables provided by the hosting platform; validation at startup (fail fast if missing).
- Phase 3.1 uses phase-specific fail-closed startup validation. Express `trust proxy` defaults to `false`; the intended Render single-proxy hop must be configured explicitly (never `true`) before client-IP or rate-limit behavior depends on it.

## 4. AI Stack

| ID | Technology | Role | Constraints |
|---|---|---|---|
| TR-022 | Provider-independent AI adapter | Interface `AiProvider` with `chat(request): Promise<AiResult>` | Application logic depends on the interface, not a vendor SDK |
| TR-023 | Free-tier hosted AI provider (development) | Primary provider during development | Provider choice is open (OD-001); verify terms and limits before adoption |
| TR-024 | Fallback provider | Secondary provider for availability | Choice is open (OD-002); must use the same structured-output contract |
| TR-025 | Structured JSON output + Zod validation | AI response format | Tool/JSON-mode output only; invalid output is rejected and never executed |
| TR-026 | Read-only tools | Wallet balance lookup, network status, contact lookup | Tools have no write side effects |
| TR-027 | Payment-draft tool | Produces `PaymentIntentDraft` | Cannot sign, submit, modify contacts or change limits |

AI details are specified in [09-AI-ASSISTANT-SPECIFICATION.md](./09-AI-ASSISTANT-SPECIFICATION.md).

## 5. Testing Stack

| ID | Technology | Scope |
|---|---|---|
| TR-028 | Vitest | Unit tests (frontend and backend), API integration tests |
| TR-029 | Playwright | Browser end-to-end tests, accessibility checks |
| TR-030 | Supertest (or the default Express test client within Vitest) | HTTP-level API tests | <!-- dependency to confirm at Phase 1 --> |
| TR-031 | Test doubles | Only at external boundaries (AI provider, wallet adapter, Stellar network) in automated tests; real Testnet is used for the required end-to-end payment evidence |

Phase 3.1 implements its API foundation tests with Node.js built-in `node:test` and Supertest@7.3.2; Vitest remains the frontend runner and the planned backend unit/coverage runner for later increments.

## 6. Hosting and DevOps

| ID | Technology | Role |
|---|---|---|
| TR-032 | Vercel | Frontend hosting |
| TR-033 | Render | Backend API hosting |
| TR-034 | Supabase | Managed PostgreSQL |
| TR-035 | Upstash | Managed Redis |
| TR-036 | GitHub Actions | CI: lint, typecheck, build, unit/API tests, Playwright (where feasible) |
| TR-037 | No Docker | MVP deployment uses platform buildpacks/native builds |
| TR-038 | Health checks and uptime monitoring | Free-tier monitoring; provider is open (OD-009) |

Domain layout: separate subdomains for the app and the API (e.g., `app.<domain>` and `api.<domain>`). Exact domains are open (OD-007). Render free-tier limits and Vercel limits must be verified before Phase 10 (OD-008).

## 7. Environment Variable Registry

This registry is the single list of configuration names. `.env.example` files list names with empty or placeholder values only. Real values are set in hosting dashboards. Never put real secrets in this repository.

**Approval status:** the variables in §7.1 keep the names already listed in the earlier baseline. The variables in §7.2 are **approved under UA-001 (user approval, 2026-12-16)**; see [15-TECHNICAL-DECISIONS.md](./15-TECHNICAL-DECISIONS.md) §5. The approval condition is binding: security-critical configuration must fail safely (see §7.3).

### 7.1 Approved names

| Name | Owner | Purpose | Secret | Required | Dev default | Production rule | Security control |
|---|---|---|---|---|---|---|---|
| `VITE_API_BASE_URL` | Frontend (Vercel) | API base URL | No (public) | Yes | `http://localhost:4000` | Exact `https://api.<domain>` origin | CORS and cookie origin |
| `VITE_STELLAR_NETWORK` | Frontend | Active network label (`testnet` only in MVP production) | No | Yes | `testnet` | `testnet`; `mainnet` only after Mainnet gate | Network UI badge and warning |
| `VITE_STELLAR_HORIZON_URL` | Frontend | Horizon URL for broadcast | No | No | From SDK/config | Testnet Horizon URL only | CSP `connect-src`; broadcast target |
| `VITE_STELLAR_NETWORK_PASSPHRASE` | Frontend | Network identifier for signing | No | Yes | Testnet passphrase (confirm OD-006) | Must match backend `STELLAR_NETWORK_PASSPHRASE` | Signing network binding |
| `VITE_STELLAR_USDC_ISSUER` | Frontend | Approved Testnet USDC issuer (Phase 4) | No (public) | No | Empty (pending OD-005) | Empty until a verified issuer is approved; must match the backend allowlist | Asset allowlist and honest USDC balances |
| `VITE_APP_ENV` | Frontend | UI environment label | No | Yes | `development` | `production-testnet` or `production-mainnet` | Prevents Mainnet banner mistakes |
| `NODE_ENV` | Backend (Render) | Runtime mode | No | Yes | `development` | `production` | Mainnet startup guard, stack-trace hiding |
| `PORT` | Backend | Listen port | No | No | `4000` | Platform-provided | — |
| `APP_ORIGIN` | Backend | Allowed web origin for CORS and origin checks | No | Yes | `http://localhost:5173` | Exact `https://app.<domain>` | CORS, CSRF origin check, cookie domain |
| `TRUST_PROXY` | Backend | Number of trusted reverse-proxy hops used to resolve the client IP for Express and rate limiting (1–10). `false` or empty disables proxy trust. | No | Yes in production | `false` | Positive integer matching the actual Render proxy hop count; startup fails closed when missing, invalid, `true`, `0`, negative or greater than 10. Never `true`. | Per-client rate limiting and IP spoofing prevention |
| `DATABASE_URL` | Backend | PostgreSQL connection through Prisma | Yes | Yes | Local/dev Postgres URL (no real credentials) | Supabase connection string for that network only | Ownership scoping, audit trail, session revocation fallback |
| `DATABASE_CA_CERT_PATH` | Backend | Path to the Supabase CA certificate for runtime and Prisma CLI connections | No (path only; certificate is not committed) | No | Local git-ignored `apps/api/certs/prod-ca-2021.crt` fallback | Render Secret File `/etc/secrets/prod-ca-2021.crt` | TLS certificate and hostname verification; fail closed when configured file is missing, unreadable or invalid |
| `SUPABASE_URL` | Backend | Supabase project URL (if a Supabase feature needs it) | No | No | Empty | Project URL for that network | Project isolation |
| `SUPABASE_ANON_KEY` | Backend | Only if a specific feature requires it | No (server-only use) | No | Empty | Per-network value | Never sent to frontend |
| `SUPABASE_SERVICE_ROLE_KEY` | Backend | Server-side Supabase admin (only if required) | Yes | No | Empty | Server only; separate project per network | Frontend has no DB access (ARCH-010) |
| `REDIS_URL` | Backend | Upstash Redis endpoint | No (endpoint only) | Yes | Empty/local Redis URL | TLS URL for that network | Challenges, rate limits, revocation deny-list |
| `REDIS_TOKEN` | Backend | Upstash Redis token | Yes | Yes | Empty | Server only | Same as above |
| `JWT_ACCESS_SECRET` | Backend | Signs 15-minute access JWTs | Yes | Yes | Placeholder only | Random 32+ bytes per deployment; separate per environment | Session token integrity; rotation forces re-auth |
| `JWT_REFRESH_SECRET` | Backend | HMAC-SHA256 key used to hash refresh tokens before storage and lookup | Yes | Yes | Placeholder only | Random 32+ bytes per deployment; separate per environment | Refresh-token storage and reuse detection |
| `AI_PRIMARY_PROVIDER` | Backend | Primary AI adapter name | No | Yes | Empty (no provider selected) | Approved provider (OD-001) | AI adapter routing |
| `AI_PRIMARY_API_KEY` | Backend | Primary provider key | Yes | Yes | Empty | Server only | AI cost and abuse control |
| `AI_FALLBACK_PROVIDER` | Backend | Fallback adapter name | No | Yes | Empty | Approved fallback (OD-002) | Availability |
| `AI_FALLBACK_API_KEY` | Backend | Fallback provider key | Yes | Yes | Empty | Server only | Availability |
| `STELLAR_NETWORK` | Backend | `testnet` or `mainnet` | No | Yes | `testnet` | `testnet` until Mainnet gate; never set by CI | Network isolation, Mainnet guard |
| `STELLAR_HORIZON_URL` | Backend | Horizon URL for reads and verification | No | Yes | Testnet Horizon URL (confirm OD-006) | Network-specific Horizon URL | Verification source |
| `STELLAR_NETWORK_PASSPHRASE` | Backend | Expected network passphrase | No | Yes | Testnet passphrase (confirm OD-006) | Must match network | Signed XDR network check |
| `USDC_ASSET_CODE` | Backend | Expected USDC code | No | Yes | `USDC` | `USDC` | Asset allowlist |
| `USDC_ASSET_ISSUER` | Backend | Verified USDC issuer for that network | No | Yes | Empty (pending OD-005) | Verified issuer only; Mainnet allowlist disabled until verified | Asset allowlist (SEC-008) |
| `FX_RATE_PROVIDER_URL` | Backend | Fiat rate source endpoint (optional until OD-012 is decided) | No | No | Empty | Approved source only | Fiat estimate honesty |
| `FX_RATE_PROVIDER_API_KEY` | Backend | Fiat rate source key (if required) | Yes | No | Empty | Server only | Same as above |
| `LOG_LEVEL` | Backend | Log verbosity (`info`, `warn`, `error`) | No | No | `info` | `info` or stricter; never logs secrets | Redaction and monitoring |
| `MONITORING_DSN` | Backend | Error/uptime monitoring DSN (OD-009) | Yes (may contain a key) | No | Empty | Provider approved under OD-009 | Incident detection |

> `SENTRY_DSN` from the earlier baseline is replaced by the provider-neutral `MONITORING_DSN` (same purpose; the provider is OD-009). This rename is part of approved UA-001.

### 7.2 Approved additions (UA-001, approved 2026-12-16)

These names come from safety controls already specified in other documents, but they were missing from the earlier registry. They are now **approved** as part of UA-001, with the binding conditions in §7.3.

| Name | Owner | Purpose | Secret | Required | Safe dev default | Production rule | Security control |
|---|---|---|---|---|---|---|---|
| `PAYMENTS_ENABLED` | Backend | Payment kill switch. `false` blocks new intent creation and authorization and returns `503 PAYMENTS_DISABLED`. | No | Yes | `true` | `true` normally; set `false` manually during an incident. A DB flag can also force disable. | SEC-010H, ARCH-009, DEP-008 |
| `MAINNET_APPROVAL_FLAG` | Backend | Operator-written confirmation that the manual Mainnet gate was approved. Startup fails when `STELLAR_NETWORK=mainnet` and this flag is absent, empty, unreadable or not the exact approved value. | No (but security-critical) | Yes on Mainnet; no on Testnet | Empty (unset) | Set only manually by the owner after written approval; never set by CI or tests | SEC-018, DEP-006 |
| `STELLAR_VERIFICATION_WINDOW_SECONDS` | Backend | Bounded time the verification job polls before marking an intent `VERIFICATION_REQUIRED` (replaces the prose value "e.g. 60 s"). | No | Yes | `60` | Value recorded in the phase report; bounded | STL-024, PRD-045 |
| `STELLAR_ASSET_ALLOWLIST` | Backend | Canonical allowlist definition (code + issuer per network). May alternatively be a config module; if an env value is used, it must match the config module and be validated at startup. | No | No | `XLM` only (USDC issuer pending OD-005) | XLM + verified USDC code and issuer for that network | SEC-008, OD-005 |
| `AI_TIMEOUT_MS` | Backend | Timeout per AI provider request before trying fallback. | No | No | `20000` | Value recorded in the phase report | AI availability and cost control |
| `AI_DAILY_MESSAGE_CAP` | Backend | Per-user daily AI message cap (UTC reset). | No | No | `100` | Value recorded in the phase report | SEC-017 |
| `RETENTION_TEST_DATABASE_URL` | Backend test-only | Separate database URL for the isolated audit-log retention verification run. Never set in a deployed environment. | No | No | Empty (unset) | Never set in production | TEST-DATA-04 isolation |
| `RETENTION_TEST_SCHEMA` | Backend test-only | Target schema name for the retention verification. Must match `orbitpay_retention_test_[a-z0-9_]` and must never be `public` or a system schema. | No | No | Empty (unset) | Never set in production | TEST-DATA-04 isolation |
| `RETENTION_TEST_NOW` | Backend test-only | Frozen clock value (`ISO-8601`) shared by the retention seed and worker so boundary rows are deterministic. | No | No | Empty (unset) | Never set in production | TEST-DATA-04 determinism |
| `RETENTION_TEST_LOCK_ID` | Backend test-only | PostgreSQL advisory-lock id for the retention worker during verification. Defaults to the production value when absent. | No | No | Empty (unset) | Never set in production | TEST-DATA-04 isolation |
| `FX_RATE_CACHE_TTL_SECONDS` | Backend | Maximum age of a cached fiat rate before it is shown as stale or unavailable. | No | No | `300` | Value recorded in the phase report | PRD-038 honest estimate |

Security-critical variables: `PAYMENTS_ENABLED`, `MAINNET_APPROVAL_FLAG`, `STELLAR_NETWORK`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `DATABASE_URL`, `REDIS_TOKEN`, `SUPABASE_SERVICE_ROLE_KEY`, and provider API keys.

Rules:
- Testnet and Mainnet use separate values, separate deployments and separate credentials. Never share a value across networks.
- Startup validation fails fast when a required variable is missing or invalid. `MAINNET_APPROVAL_FLAG` is never set in CI, tests or the Testnet environment.
- Never place real secrets or realistic credentials in this repository. Values in this table are names, defaults and rules only.

**Phase 7 payments configuration (2026-12-18):** `PAYMENTS_ENABLED` defaults to `false` and is enabled only by the exact string `true`; missing/invalid/other values fail closed. `STELLAR_ASSET_ALLOWLIST` is a comma-separated allowlist defaulting to `XLM` (XLM is always included; unknown entries fail startup validation). USDC is not allowed unless `STELLAR_ASSET_ALLOWLIST` includes `USDC` and `USDC_ASSET_ISSUER` is a valid Testnet public key; no USDC issuer is defaulted or invented. `STELLAR_VERIFICATION_WINDOW_SECONDS` accepts 1–600 (default 60).

**Phase 9 Stage 1 AI configuration (2026-12-19):** `AI_PRIMARY_PROVIDER`, `AI_PRIMARY_API_KEY`, `AI_FALLBACK_PROVIDER` and `AI_FALLBACK_API_KEY` are optional at API startup. When all provider variables are absent, the API remains operational and AI requests return `503 AI_UNAVAILABLE`. Approved fixed provider/model pairs are primary `AI_PRIMARY_PROVIDER=gemini` → Gemini Developer API `gemini-3.5-flash-lite` and fallback `AI_FALLBACK_PROVIDER=groq` → Groq `openai/gpt-oss-20b` (free tiers only; no paid automatic fallback). A partial provider pair, unapproved provider name or malformed value fails startup validation without revealing keys. `AI_TIMEOUT_MS` accepts 1,000–60,000 (default 20,000); `AI_DAILY_MESSAGE_CAP` accepts 1–10,000 (default 100). AI rate limiting and daily caps use the existing Redis store and fail closed (`503 RATE_LIMIT_UNAVAILABLE`) when Redis is unavailable. Provider keys are server-only, never sent to the frontend and never logged or returned.

### 7.3 Security-critical configuration — fail-safe rule (UA-001 condition)

Security-critical configuration must fail safely:
- **Startup:** if a required variable is missing, or a security-critical variable is missing or invalid, the service refuses to start (fail closed) and logs the variable name only, never its value.
- **Payments kill switch:** if `PAYMENTS_ENABLED` is missing, invalid, or cannot be read at request time, payment preparation and authorization are denied with `503 PAYMENTS_DISABLED` (fail closed). The DB flag can only force disable, never force enable when the env value is off.
- **Mainnet gate:** `STELLAR_NETWORK=mainnet` fails at startup unless `MAINNET_APPROVAL_FLAG` exactly matches the approved operator-set value. A missing, empty, unreadable or mismatched flag means Mainnet is denied. This applies in every `NODE_ENV`. The flag is never defaulted to true and never set in Testnet, CI or tests.
- **Secrets:** missing or weak `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `DATABASE_URL`, `REDIS_TOKEN` or provider keys stop startup; secrets are never logged or returned by health endpoints.
- **Network mismatch:** `STELLAR_NETWORK` and `VITE_STELLAR_NETWORK` must describe the same network; a mismatch blocks payment preparation.

**Phase 3.1 startup scope (authorized increment, 2026-12-18):** Phase 3.1 startup validates only current foundation configuration: required `NODE_ENV`, exact `APP_ORIGIN` (HTTPS required in production) and `STELLAR_NETWORK`; optional `PORT` (default `4000`) and `LOG_LEVEL` (`info`, `warn`, `error`; default `info`). `STELLAR_NETWORK=mainnet` still fails closed unless `MAINNET_APPROVAL_FLAG` matches the approved operator value. Variables for later integrations (`DATABASE_URL`, Redis, JWT, AI providers, Stellar credentials, payments and other post-3.1 controls) remain in the registry and templates but are not required by Phase 3.1 startup; each later increment must validate its own required values before use. The Phase 1 full-contract validator and its 21 tests remain unchanged.

**Phase 3.2 startup scope (authorized 2026-12-18):** startup also requires `DATABASE_URL`. It must be a `postgres:` or `postgresql:` URL with a username, password, database name and `sslmode=require`. One Supabase Session Pooler URL is used for both Prisma runtime and migrations; `DIRECT_URL` is not used. `REDIS_URL` and `REDIS_TOKEN` are validated as a pair when supplied and are optional at startup for availability: when absent or unreachable, `/api/v1/ready` returns 503 and rate-limit middleware fails closed. Production requires `rediss:` (TLS). Error output lists variable names and reasons only, never values.

**Database TLS certificate (approved 2026-12-20):** runtime and Prisma migrations use the same Supabase CA certificate. On Render, add the certificate as a Secret File named `prod-ca-2021.crt` and set `DATABASE_CA_CERT_PATH=/etc/secrets/prod-ca-2021.crt`. The certificate is never committed to Git. When `DATABASE_CA_CERT_PATH` is unset, local development falls back to the git-ignored `apps/api/certs/prod-ca-2021.crt` when present. A configured path that is missing, unreadable or not a valid PEM certificate fails closed. TLS certificate and hostname verification stay enabled: runtime uses `rejectUnauthorized: true`, and the Prisma CLI URL uses `sslmode=require`, `sslaccept=strict` and `sslcert=<path>`. The Session Pooler port 5432 and the existing single-URL connection architecture are unchanged.

Tests for these rules are in [12-TESTING-AND-QA.md](./12-TESTING-AND-QA.md) `TEST-DEP-02` and `TEST-SEC-13`; implementation is in Phase 1 (templates and full-contract validator), Phase 3.1 (phase-specific startup loader and fail-safe tests) and Phase 5–8 (use).

## 8. Package and Version Policy

| ID | Rule |
|---|---|
| TR-020A | Pin exact versions in lockfiles. |
| TR-020B | Any new dependency requires user approval and a short justification in the phase report. |
| TR-020C | Prefer official Stellar packages and well-maintained libraries. |
| TR-020D | Check for known vulnerabilities after install (`npm audit` output recorded). |
| TR-020E | Do not add a dependency for a single trivial function. |

## 9. Tooling Configuration

Implemented and approved for Phase 1:
- ESLint flat configuration (`eslint.config.mjs`) with TypeScript rules through `typescript-eslint`, plus Prettier. CI runs lint and `format:check`.
- `tsc --noEmit` in each workspace, checked in CI.
- Startup configuration validation tests use Node built-in `node:test` (no test dependency is needed).

Implemented for Phase 2 (authorized 2026-12-17; accepted before Phase 3.1):
- Root lint now includes `eslint-plugin-react-hooks@7.1.1` for React hook rules. Existing root tooling versions are unchanged.
- Frontend runtime dependencies, pinned exactly: `react@19.3.1`, `react-dom@19.3.1`, `react-router-dom@7.18.8`, `zustand@5.1.0`, `@tanstack/react-query@5.108.7`, `zod@4.6.7`, `react-hook-form@7.93.0`, `@hookform/resolvers@7.0.22`. No other runtime dependency is installed.
- Frontend development dependencies, pinned exactly: `vite@8.4.4`, `@vitejs/plugin-react@6.3.1`, `@types/react@19.3.4`, `@types/react-dom@19.3.0`, `vitest@5.1.2`, `jsdom@31.3.0`, `@testing-library/react@16.3.3`, `@testing-library/dom@10.4.2`, `@testing-library/jest-dom@8.0.0`, `@testing-library/user-event@14.6.15`, `@playwright/test@1.66.0`, `@axe-core/playwright@4.14.1`, `@vitest/coverage-v8@5.1.2` (V8 coverage provider for `npm run test:coverage:web`).
- Vite builds the frontend to static assets (`apps/web/dist`). `vite.config.ts`, `vitest.config.ts` and `playwright.config.ts` exist. Vitest uses jsdom and Testing Library. Playwright uses Chromium against the Vite preview server at `http://127.0.0.1:4173`; CI installs Chromium before browser tests.
- Phase 2 added no QR, wallet, Stellar SDK, chart, CSS framework or API client dependency; the Phase 4 Stellar packages are recorded below. No dependency was added to `apps/api` or `packages/shared`.
- `npm audit --audit-level=low` reports 0 vulnerabilities after the Phase 2 install (2026-12-17). The CI workflow runs this audit gate and runs the frontend production build once inside `npm run test:e2e`.
- The Phase 2 correction round fixed the `base.css` font cascade (`body` keeps the approved font stack and 1.5 line-height), gave the mobile account menu an accessible name, moved remaining UI strings into `apps/web/src/locales/en.ts`, and added 320 px drawer/modal axe checks. Moderate and minor axe results are reported as advisory annotations; serious and critical results remain blockers.

Deferred to later approved phases (no dependency is installed without separate approval):
Implemented for Phase 3.1 (authorized 2026-12-18; accepted by the project owner before Phase 3.2):
- Backend runtime dependencies, pinned exactly: `express@5.3.0`, `zod@4.6.7`, `helmet@9.0.0`, `cors@2.8.6`, `pino@10.4.0`, `pino-http@11.0.0`.
- Backend development dependencies, pinned exactly: `@types/express@5.0.6`, `@types/cors@2.8.19`, `supertest@7.3.2`, `@types/supertest@7.2.1`.
- TypeScript build uses `apps/api/tsconfig.build.json` and emits to `apps/api/dist`; development runs Node 24 native type stripping over `.ts` source (`node --watch src/index.ts`), and build rewrites relative `.ts` imports to `.js`.
- Phase 3.1 API tests use Node.js built-in `node:test` with Supertest and do not connect to external services. The Phase 1 `node:test` config validator tests remain unchanged.
- Structured JSON logging uses Pino/pino-http with request IDs and recursive key-based redaction for sensitive fields in plain objects, arrays and Pino child logger bindings. A supported Pino `streamWrite` hook applies the same key-based redaction to final serialized JSON, including child bindings. Production HTTP error logs omit stacks, internal paths, call details and raw error messages; development/test keep error diagnostics. Redaction is key-name based and not universal secret detection; free-text messages and non-plain object internals are not guaranteed to be scanned. No pino-pretty, transport or extra logging dependency is installed.
- `npm audit --audit-level=low` reports 0 vulnerabilities after the Phase 3.1 install. No dependency was added to root, `apps/web` or `packages/shared`, and existing approved versions were not upgraded.

Implemented for Phase 3.2 (authorized 2026-12-18):
- Backend runtime dependencies, pinned exactly: `@prisma/client@7.10.1`, `@prisma/adapter-pg@7.10.1`, `pg@8.23.1`, `ioredis@6.2.0`.
- Backend development dependencies, pinned exactly: `prisma@7.10.1`, `@types/pg@8.23.1`.
- Review-recorded transitive security override: root `package.json` overrides `@prisma/config`'s `effect` dependency from `3.20.0` to `3.22.1` to address `GHSA-7589-6fvf-x4pw` (ReDoS). `npm audit --audit-level=low` reports 0 vulnerabilities. Prisma CLI commands were checked after the override.
- Prisma 7 schema at `apps/api/prisma/schema.prisma` with exactly eight Phase 3 baseline models (`User`, `Wallet`, `Session`, `AuthChallenge`, `UserPreference`, `AuditLog`, `SecurityEvent`, `SpendingLimit`) and one initial migration at `apps/api/prisma/migrations/20261218000000_init/migration.sql`. Prisma config is `apps/api/prisma7.config.ts`; generated client output is `apps/api/src/generated/prisma` (git-ignored and regenerated by `prisma generate`).
- Monetary amounts use PostgreSQL `NUMERIC(20,7)` via Prisma `Decimal`; API values use fixed-scale decimal strings. No floating-point money storage is used.
- OpenAPI 3.0.3 document at `apps/api/openapi.json`, served at `GET /api/docs` only outside production. No OpenAPI UI package is installed. `npm run check:openapi` validates the document and CI runs it.
- Redis wrapper uses `ioredis` with TLS-capable `REDIS_URL` plus optional token as password when the URL has no password. The client connects during API startup, queues commands while connecting/reconnecting, uses bounded reconnect retries (3 attempts), bounded connect/ping/close timeouts and closes cleanly on shutdown. Reusable rate-limit base uses a namespaced key prefix and fails closed (503 `RATE_LIMIT_UNAVAILABLE`) when Redis is absent, fails or exhausts its reconnect attempts. No endpoint uses rate limiting yet; endpoint classes are added with their routes.
- Request validation helpers use Zod with safe issue details (no raw input values), and the typed error model covers all standard error codes plus `RATE_LIMIT_UNAVAILABLE`.
- No root, web or shared dependency was added or upgraded.

Implemented for Phase 4 (authorized 2026-12-18):
- Frontend runtime dependencies, pinned exactly: `@stellar/varial-sdk@7.0.0` and `@stellar/stellar-sdk@17.5.0`. Official Freighter documentation now calls the wallet "Varial" and designates `@stellar/varial-sdk` as the same SDK under its new name, continuing from version 7.0.0. It is required for the official `disconnect()` method, which `@stellar/freighter-api` does not expose. No other package was added.
- Review-recorded transitive security override: root `package.json` overrides `@stellar/varial-sdk`'s `semver` dependency from `7.8.4` to `7.8.6` to address `GHSA-rfgr-cjwv-66j6` (ReDoS). `npm audit --audit-level=low` reports 0 vulnerabilities.
- Network configuration is restricted to Stellar Testnet (`Networks.TESTNET` from `@stellar/stellar-sdk@17.5.0`); the official Testnet Horizon URL is `https://horizon-testnet.stellar.org`. Mainnet environment values fail closed.
- Freighter connection uses the official message-based API (`isConnected`, `isAllowed`, `requestAccess`, `getAddress`, `getNetwork`, `disconnect`). Wallet access is requested only after a user click. No private key, recovery phrase, wallet password or signing function is used.
- Balances are read live with `Horizon.Server`; no balance is shown on errors. USDC retrieval is gated by `VITE_STELLAR_USDC_ISSUER` and remains blocked while OD-005 is open.
- Phase 4 verification (2026-12-18): official Stellar docs and `Networks.TESTNET` confirm the Testnet URL and passphrase; official Freighter/Varial docs confirm the package and read methods. A live Horizon read for a Friendbot-funded Testnet public address returned `10000.0000000 XLM`, with USDC status `not_approved`. A real browser extension was not available in the automated environment; Playwright exercises the official message protocol with a test double and mocks Horizon. Frontend checks pass: 61 Vitest tests, 20 Playwright tests, and 0 audit vulnerabilities.
- Phase 4.1 wallet page UI redesign (2026-12-18): premium `My Wallet` layout using existing React components, CSS tokens and two new shared icons (`refresh`, `logout`). Added a Stellar Expert Testnet account link (`https://stellar.expert/explorer/testnet/account/<address>`) with `target="_blank"` and `rel="noopener noreferrer"`. No dependency or backend change. Checks after redesign: 62 Vitest tests, 22 Playwright tests, lint, typecheck, format:check and production build pass.

Implemented for Phase 5 (authorized 2026-12-18):
- No new dependency was added. Backend SEP-53 verification, StrKey/base64 decoding, HS256 JWT signing/verification and token hashing use Node built-in `node:crypto`. Frontend continues to use the installed `@stellar/varial-sdk@7.0.0` `signMessage` and `WatchWalletChanges` APIs plus a small `fetch` API client (`VITE_API_BASE_URL`).
- Backend configuration now requires `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` (32+ bytes after trimming, not repetitive, different from each other). Prisma generator `importFileExtension = "ts"` fixes the local Node type-stripping import mismatch; no schema or migration change.
- Auth module (`apps/api/src/modules/auth`) implements challenge creation, atomic single-use consumption, SEP-53 verification, user/wallet upsert, seven-day sessions, refresh rotation, logout revocation, session listing, security events, rate limits and exact-origin credentialed CORS. OpenAPI documents the five auth endpoints and `WRONG_NETWORK`.
- Frontend adds connection versus authentication states, session restore, progress/rejection/expiry/rate-limit handling, disconnect revocation with retry, and `WatchWalletChanges` account/network change invalidation while preserving the Phase 4.1 wallet layout.
- Phase 5 verification (2026-12-18): `npm run test:api` 61 passed and 1 live test skipped by default; the gated live Supabase smoke test passed and cleaned its rows; frontend Vitest 81/81; Playwright 27/27; config tests 21/21; OpenAPI check 60/0; foundation check 45/0; lint, typecheck, format:check and production build pass. Real Freighter extension signing was not available in the automated environment and is not claimed.

Deferred to later approved phases (no dependency is installed without separate approval):
- Vitest coverage provider (v8) and threshold gate for critical backend modules (≥ 80%, see [12-TESTING-AND-QA.md](./12-TESTING-AND-QA.md)).
- QR library, AI provider SDKs and Recharts remain deferred to later approved increments. JWT signing uses Node crypto rather than a JWT library.
- Phase 5 protected-route redirects, dashboard real data, contacts, fiat estimates, `purpose = ACCOUNT_DELETE`, `DELETE /auth/sessions`, transaction signing/broadcast (`signTransaction`), AI providers, payment endpoints and later phases require separate authorization.

## 10. Explicitly Forbidden / Not Chosen

- No Tailwind, MUI, Chakra, styled-components, Emotion (custom CSS is approved).
- No Next.js or other SSR framework (Vite + React approved).
- No alternative ORM (Prisma approved).
- No custodial wallet SDK or key-management service.
- No Docker for MVP.
- No swap/DEX SDKs, no Soroban contract tooling.
- No secrets in the frontend bundle, ever.
