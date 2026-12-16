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
| TR-010 | Freighter wallet adapter | Wallet detection, public key, network, message signing, transaction signing | Freighter-first adapter interface; no secret key handling. Method names in this documentation are provisional adapter names. Current official Freighter docs list `requestAccess`, `getAddress`, `getNetwork`, `signMessage` (SEP-53), `signTransaction`, and `WatchWalletChanges`; confirm package versions and return shapes in Phase 5 (OD-004). |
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
| `VITE_APP_ENV` | Frontend | UI environment label | No | Yes | `development` | `production-testnet` or `production-mainnet` | Prevents Mainnet banner mistakes |
| `NODE_ENV` | Backend (Render) | Runtime mode | No | Yes | `development` | `production` | Mainnet startup guard, stack-trace hiding |
| `PORT` | Backend | Listen port | No | No | `4000` | Platform-provided | — |
| `APP_ORIGIN` | Backend | Allowed web origin for CORS and origin checks | No | Yes | `http://localhost:5173` | Exact `https://app.<domain>` | CORS, CSRF origin check, cookie domain |
| `DATABASE_URL` | Backend | PostgreSQL connection through Prisma | Yes | Yes | Local/dev Postgres URL (no real credentials) | Supabase connection string for that network only | Ownership scoping, audit trail, session revocation fallback |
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
| `FX_RATE_CACHE_TTL_SECONDS` | Backend | Maximum age of a cached fiat rate before it is shown as stale or unavailable. | No | No | `300` | Value recorded in the phase report | PRD-038 honest estimate |

Security-critical variables: `PAYMENTS_ENABLED`, `MAINNET_APPROVAL_FLAG`, `STELLAR_NETWORK`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `DATABASE_URL`, `REDIS_TOKEN`, `SUPABASE_SERVICE_ROLE_KEY`, and provider API keys.

Rules:
- Testnet and Mainnet use separate values, separate deployments and separate credentials. Never share a value across networks.
- Startup validation fails fast when a required variable is missing or invalid. `MAINNET_APPROVAL_FLAG` is never set in CI, tests or the Testnet environment.
- Never place real secrets or realistic credentials in this repository. Values in this table are names, defaults and rules only.

### 7.3 Security-critical configuration — fail-safe rule (UA-001 condition)

Security-critical configuration must fail safely:
- **Startup:** if a required variable is missing, or a security-critical variable is missing or invalid, the service refuses to start (fail closed) and logs the variable name only, never its value.
- **Payments kill switch:** if `PAYMENTS_ENABLED` is missing, invalid, or cannot be read at request time, payment preparation and authorization are denied with `503 PAYMENTS_DISABLED` (fail closed). The DB flag can only force disable, never force enable when the env value is off.
- **Mainnet gate:** `STELLAR_NETWORK=mainnet` fails at startup unless `MAINNET_APPROVAL_FLAG` exactly matches the approved operator-set value. A missing, empty, unreadable or mismatched flag means Mainnet is denied. This applies in every `NODE_ENV`. The flag is never defaulted to true and never set in Testnet, CI or tests.
- **Secrets:** missing or weak `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `DATABASE_URL`, `REDIS_TOKEN` or provider keys stop startup; secrets are never logged or returned by health endpoints.
- **Network mismatch:** `STELLAR_NETWORK` and `VITE_STELLAR_NETWORK` must describe the same network; a mismatch blocks payment preparation.

Tests for these rules are in [12-TESTING-AND-QA.md](./12-TESTING-AND-QA.md) `TEST-DEP-02` and `TEST-SEC-13`; implementation is in Phase 1 (templates), Phase 3 (config loader) and Phase 5–8 (use).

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

Deferred to later approved phases (no dependency is installed without separate approval):
- React-specific ESLint rules once React code and an approved lint plugin are added.
- Vitest config with coverage (v8) and threshold gate for critical backend modules (≥ 80%, see [12-TESTING-AND-QA.md](./12-TESTING-AND-QA.md)) once test dependencies are approved.
- Playwright config with Chromium project and base URL from app env once browser E2E dependencies are approved.

## 10. Explicitly Forbidden / Not Chosen

- No Tailwind, MUI, Chakra, styled-components, Emotion (custom CSS is approved).
- No Next.js or other SSR framework (Vite + React approved).
- No alternative ORM (Prisma approved).
- No custodial wallet SDK or key-management service.
- No Docker for MVP.
- No swap/DEX SDKs, no Soroban contract tooling.
- No secrets in the frontend bundle, ever.
