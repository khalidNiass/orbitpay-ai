# orbitpay-ai
AI-powered Stellar payment assistant for natural-language transactions, wallet-controlled approvals, and payment safety.

> **Project status: Phase 1 foundation in progress.** The documentation baseline is approved. The workspace layout is approved. Phase 1 scaffold files exist (workspaces, configs, environment templates, CI skeleton) with a minimal fail-closed configuration validation foundation and tests. Approved development tooling is installed and the npm lockfile exists. `npm run lint`, `npm run typecheck`, `npm run format:check` and `npm run test:config` pass. `npm audit` reports 0 vulnerabilities. The build script is a no-op and is not evidence of a real application build. No application features, deployments or commits exist yet. Phase 2 has not started.

## Product Overview

OrbitPay AI is a web-based payment assistant for individuals and businesses on Stellar. Users describe a payment in natural language. The AI interprets the request and prepares a structured payment intent. The application validates the recipient, amount, asset, wallet balance, network, fees and transaction details. The user reviews the payment and explicitly authorizes it in **Freighter**. Freighter signs the transaction. The frontend broadcasts the signed transaction to Stellar. The backend independently verifies the on-chain outcome on a validated ledger.

The AI assists with payment preparation and financial information. It never controls the user's wallet and never authorizes payments.

- **Initial network:** Stellar Testnet
- **Production network:** Stellar Mainnet, only after all checks pass and manual written approval is given
- **Authentication:** Stellar wallet connection only (signed challenge)
- **MVP assets:** XLM and network-specific USDC

## Core Capabilities (planned for MVP)

- Wallet-only sign-in with a signed one-time challenge and 7-day session.
- AI Assistant: natural-language requests, clarification, structured payment draft cards, saved or unsaved history.
- Send Payment: manual address or contact, XLM/USDC, fee display, dedicated review, Freighter signing, broadcast, independent verification.
- Transaction History: all wallet activity, OrbitPay AI vs. external labels, filters, search, pagination, CSV export, explorer links.
- Wallet Management: Freighter, balances, receive address/QR, contacts, reconnect/disconnect.
- Security & Spending Limits: per-transaction and daily limits, warnings, trusted contacts, session controls, security log.
- Settings: light/dark/system themes, language, fiat currency, notifications, privacy, data deletion.
- Help & Support: FAQ, articles, tickets, service status, feedback, help assistant, human escalation.
- Landing page with pricing placeholders marked TBD.

## Non-Negotiable Safety Rules

1. Never request, receive, store or expose private keys, recovery phrases or wallet passwords.
2. The AI never signs, authorizes or submits payments; the backend never signs for users.
3. Freighter performs user-approved signing.
4. Every payment needs a fresh review and explicit approval.
5. Every successful payment is verified on a validated Stellar ledger; never report an unverified transaction as successful.
6. AI output is untrusted until validated against strict schemas.
7. Only approved assets with verified network-specific identifiers are used.
8. No custodial wallets, no autonomous payments, no swaps or smart contracts in the MVP.
9. Never fabricate hashes, balances, confirmations or audit claims.

## Technology Summary

| Area | Stack |
|---|---|
| Frontend | TypeScript, React, Vite, custom CSS, Zustand, TanStack Query, React Hook Form, Zod, `@stellar/stellar-sdk`, Freighter-first wallet adapter, QR library, Recharts |
| Backend | Node.js, TypeScript, Express (modular monolith), Prisma, Supabase PostgreSQL, Upstash Redis, Zod, OpenAPI/Swagger |
| AI | Provider-independent adapter, primary + fallback hosted providers (open decision), strict JSON output, Zod validation, read-only tools, draft preparation |
| Testing | Vitest, Playwright, unit, API integration, E2E, security tests |
| Hosting | Vercel (web), Render (API), Supabase (DB), Upstash (Redis), GitHub Actions, no Docker |

Exact providers and versions are listed in the open decisions register in [docs/15-TECHNICAL-DECISIONS.md](docs/15-TECHNICAL-DECISIONS.md).

## Architecture Overview

OrbitPay AI is a modular monolith with a React SPA frontend and an Express API. Trust boundaries: browser, Freighter extension (signing), backend API (auth, AI orchestration, limits, payment state, verification), and external services (Stellar Horizon, AI providers, Supabase, Upstash). The frontend broadcasts signed transactions; the backend verifies them independently. Full diagrams are in [docs/05-SYSTEM-ARCHITECTURE.md](docs/05-SYSTEM-ARCHITECTURE.md).

## Documentation Navigation

| Document | Contents |
|---|---|
| [docs/01-PRODUCT-REQUIREMENTS.md](docs/01-PRODUCT-REQUIREMENTS.md) | Product scope, requirement IDs, traceability matrix |
| [docs/02-UI-UX-SPECIFICATION.md](docs/02-UI-UX-SPECIFICATION.md) | Pages, layouts, states, interaction rules |
| [docs/03-DESIGN-SYSTEM.md](docs/03-DESIGN-SYSTEM.md) | Colours, typography, spacing, components, accessibility |
| [docs/04-TECHNOLOGY-STACK.md](docs/04-TECHNOLOGY-STACK.md) | Approved technologies and constraints |
| [docs/05-SYSTEM-ARCHITECTURE.md](docs/05-SYSTEM-ARCHITECTURE.md) | Modules, flows, Mermaid diagrams, cross-cutting rules |
| [docs/06-DATABASE-DESIGN.md](docs/06-DATABASE-DESIGN.md) | Entities, relationships, indexes, ownership, retention |
| [docs/07-API-SPECIFICATION.md](docs/07-API-SPECIFICATION.md) | Endpoints, schemas, errors, state machine |
| [docs/08-SECURITY-ARCHITECTURE.md](docs/08-SECURITY-ARCHITECTURE.md) | Threat model, auth security, limits, logging, incidents |
| [docs/09-AI-ASSISTANT-SPECIFICATION.md](docs/09-AI-ASSISTANT-SPECIFICATION.md) | AI adapter, schemas, tools, conversation rules |
| [docs/10-STELLAR-INTEGRATION.md](docs/10-STELLAR-INTEGRATION.md) | Network config, assets, Freighter, transaction flow, verification |
| [docs/11-DEVELOPMENT-ROADMAP.md](docs/11-DEVELOPMENT-ROADMAP.md) | Ten phases with tasks, tests, acceptance criteria, evidence |
| [docs/12-TESTING-AND-QA.md](docs/12-TESTING-AND-QA.md) | Test policy, suites, coverage, evidence rules |
| [docs/13-DEPLOYMENT-GUIDE.md](docs/13-DEPLOYMENT-GUIDE.md) | Environments, deployment steps, monitoring, Mainnet gate |
| [docs/14-USER-GUIDE.md](docs/14-USER-GUIDE.md) | How users will use the application |
| [docs/15-TECHNICAL-DECISIONS.md](docs/15-TECHNICAL-DECISIONS.md) | Approved decisions (ADR) and open decisions register |
| [docs/16-HACKATHON-SUBMISSION.md](docs/16-HACKATHON-SUBMISSION.md) | Submission plan, evidence checklist, honesty rules |
| [AGENTS.md](AGENTS.md) | Permanent rules for agents and developers |

## Development

### Workspace Layout (Phase 1, approved)

| Path | Purpose | Phase |
|---|---|---|
| `apps/web` | React + Vite frontend (empty placeholder in Phase 1) | 2 |
| `apps/api` | Express + TypeScript API (empty placeholder in Phase 1) | 3 |
| `packages/shared` | Shared Zod schemas and constants (ADR-020; empty placeholder in Phase 1) | 2/3 |
| `scripts` | Repository checks that use Node built-ins only | 1 |

### Prerequisites

- Node.js 24 LTS (pinned in `.nvmrc`; `engines` in `package.json` requires `>=24 <25`).
- npm 11 or newer.

### Environment Templates

- Frontend: `apps/web/.env.example` (public `VITE_` names only).
- Backend: `apps/api/.env.example`.
- The templates list every name from [docs/04-TECHNOLOGY-STACK.md](docs/04-TECHNOLOGY-STACK.md) §7, including approved §7.2 names (UA-001).
- Copy a template to `.env` locally and fill values. Never commit real values. `.gitignore` ignores `.env*` files except `.env.example`.
- Keep `STELLAR_NETWORK=testnet` and `MAINNET_APPROVAL_FLAG` unset in local, CI and Testnet environments.

### Foundation Commands

| Command | Purpose | Current status |
|---|---|---|
| `npm run check:foundation` | Check layout, env names, secret placeholders, `.gitignore`, CI mainnet guard and approved dependencies | Pass |
| `npm run test:config` | Run minimal startup configuration validation tests | Pass (21 tests) |
| `npm run build` | Run workspace builds where present | No-op only; not evidence of a real application build (Phase 1 has no build artifacts) |
| `npm run lint` | Run ESLint with `eslint.config.mjs` | Pass |
| `npm run typecheck` | Run TypeScript `--noEmit` in each workspace | Pass |
| `npm run format:check` | Check formatting with Prettier | Pass |

Tooling is installed as root development dependencies at the approved exact versions (`globals@17.15.0` and `eslint@10.17.0` corrected by user approval). `package-lock.json` exists. `npm audit` reports 0 vulnerabilities. The CI workflow uses pinned official action commits and runs foundation checks, config tests, lint, typecheck, format check and the no-op build placeholder. CI has not run yet.

### Startup Configuration Validation (Phase 1 foundation)

- `apps/api/src/config/validate-config.mjs` is a minimal dependency-free validator.
- It checks required security-critical variables and fails closed on missing, empty or invalid values, including supplied non-string optional security-critical values.
- Mainnet is denied unless an exact approved operator value is configured; missing, empty, unreadable or mismatched values fail closed in every `NODE_ENV`.
- Mainnet gate tests never set a non-empty `MAINNET_APPROVAL_FLAG` under UA-001. Branches that require one are documented in the test file and verified by code review.
- Errors include variable names and reason codes only, never values.
- Phase 3 integrates it into Express startup and implements the full environment contract.
- Tests: `npm run test:config`.

### Branch and Commit Conventions (proposal only)

- Keep `main` stable. Use short branches such as `phase-N/<short-name>`, `feat/<short-name>`, `fix/<short-name>`, `docs/<short-name>` or `chore/<short-name>`.
- Use Conventional Commits: `type(scope): summary`. Suggested types: `feat`, `fix`, `docs`, `test`, `chore`, `ci`, `refactor`. Suggested scopes: `web`, `api`, `shared`, `docs`, `ci`, `config`.
- Write the summary in the imperative mood and keep one logical change per commit.
- Do not commit secrets or real credentials.
- No commits, pushes or branch changes without explicit user permission (AGENTS.md §6).

## Development Roadmap

1. Project Foundation and Repository Setup
2. Frontend Foundation and Design System
3. Backend Foundation and API
4. Stellar Integration
5. Wallet Connection and Assets
6. AI Payment Assistant
7. Payment Validation, Security and User Authorization
8. Transactions and History
9. Testing, QA and Security Review
10. Deployment, Documentation and Hackathon Submission

Each phase needs explicit user approval before start and completion. Details: [docs/11-DEVELOPMENT-ROADMAP.md](docs/11-DEVELOPMENT-ROADMAP.md).

## Current Project Status

- **Documentation package:** approved baseline (18 Markdown files: `README.md`, `AGENTS.md`, and 16 documents in `docs/`).
- **Phase 1 foundation:** workspace layout approved; scaffold, root configs, env templates, CI skeleton, ESLint flat config, minimal fail-closed configuration validation foundation and its tests created. Approved tooling is installed. Lint, typecheck, format and config tests pass. `npm audit` reports 0 vulnerabilities. The build script is a no-op and is not evidence of a real application build.
- **Application code:** none (placeholder files, config validation foundation and tests only; no features).
- **Dependencies installed:** 8 approved development dependencies; no runtime dependencies. Lockfile exists.
- **Deployments:** none.
- **Open decisions:** 12 items (OD-001 – OD-012) in [docs/15-TECHNICAL-DECISIONS.md](docs/15-TECHNICAL-DECISIONS.md).
- **User-approved decisions (2026-12-16):** UA-001 (environment variable contract, with fail-safe configuration condition), UA-002 (conversation deletion and backup disclosure, with OD-008 backup-retention condition), UA-003 (fiat estimates in MVP scope, with OD-012 provider/currency open). See [docs/15-TECHNICAL-DECISIONS.md](docs/15-TECHNICAL-DECISIONS.md) §5.
- **Next step:** user reviews the Phase 1 evidence. CI remains unverified; triggering CI needs separate approval to commit and push. Do not start Phase 2.
