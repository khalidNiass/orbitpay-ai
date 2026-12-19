# AGENTS.md — Permanent Rules for OrbitPay AI

These rules govern every AI agent and developer working on this repository. Read them fully before any change. They apply to all phases and all files.

## 1. Project Identity and Scope

- OrbitPay AI is an AI-powered Stellar payment assistant with a React/Vite frontend and an Express/TypeScript backend (modular monolith).
- The approved scope is defined in [docs/01-PRODUCT-REQUIREMENTS.md](docs/01-PRODUCT-REQUIREMENTS.md). Implement only approved requirements. Do not add unnecessary features.
- Do not silently substitute blocked services, technologies or packages. Report missing dependencies and blockers and wait for a decision.
- Present technical improvements for approval before implementing them.

## 2. Non-Negotiable Security Rules

1. Never request, receive, store, log or expose wallet private keys, recovery phrases or wallet passwords.
2. The AI must never sign transactions.
3. The AI must never independently authorize or submit payments.
4. The backend must never sign transactions for users.
5. Freighter performs all user-controlled signing.
6. Every payment needs a fresh review and explicit user approval.
7. Every successful payment must be independently verified on a validated Stellar ledger.
8. Never report an unverified transaction as successful.
9. Treat AI output as untrusted until schema-validated and domain-validated on the server.
10. Use only the approved asset allowlist with verified network-specific identifiers.
11. No custodial wallet functionality, no autonomous payments, no private-key storage, no swaps or smart contracts in the MVP.
12. Never fabricate transaction hashes, balances, confirmations, test results or audit claims.

If a request or requirement conflicts with these rules, flag the conflict and stop. Do not silently choose.

## 3. Wallet and Payment Authorization

- Wallet connection (reading the public key) is not ownership proof. Ownership requires a verified signature of a single-use challenge.
- Session duration is 7 days. Disconnect revokes the session immediately.
- One account per `(wallet address, network)`. Testnet and Mainnet identities stay separate.
- Payment flow is fixed: AI/manual draft → validation → limits → review → Freighter approval → frontend broadcast → backend independent ledger verification → recorded outcome.
- The backend may decode and verify signed XDR but must never sign or broadcast user payments.
- Repeating a payment always requires a new review and approval.

## 4. Technology Restrictions

- Approved stack only: see [docs/04-TECHNOLOGY-STACK.md](docs/04-TECHNOLOGY-STACK.md). Do not replace or add technologies without explicit approval.
- No Tailwind, no CSS-in-JS, no alternative ORM, no SSR framework, no Docker for MVP.
- No new package installation without user approval. Pin versions in lockfiles. Check vulnerabilities.
- Use the official `@stellar/stellar-sdk`. Do not invent Stellar endpoints, network passphrases or the USDC issuer; verify from official sources and record them.

## 5. Repository Protection

- Inspect before changing.
- Preserve existing work and unrelated files.
- Make small, controlled changes.
- No destructive commands (`git reset --hard`, `git clean`, force push, deleting user data) without explicit permission.
- Do not overwrite unrelated files.

## 6. Git and Deployment Approval

Require explicit user permission before: commits, pushes, branch changes, merges, deployments, production changes, or publishing/submitting anything. Do not deploy or enable Mainnet unless explicitly approved through the Mainnet release process.

## 7. Testing Requirements

- Tests: Phase 3.1 API foundation tests use Node built-in `node:test` with Supertest; Vitest remains for frontend tests and planned backend unit/coverage tests in later increments; Playwright covers browser E2E and accessibility. Phase 1 startup configuration validation tests use Node built-in `node:test`.
- Critical backend modules target ≥ 80% unit coverage, but coverage never replaces explicit security assertions.
- Report exact test commands and actual results. No fake results, no invented transaction hashes, no weakened assertions to make tests pass.
- Real Stellar Testnet transaction hashes are required for payment verification evidence.
- Stop when required tests fail. Report blockers immediately.

## 8. Documentation Updates

- Keep documentation in `docs/` in sync with implementation. Update requirement traceability in [docs/01-PRODUCT-REQUIREMENTS.md](docs/01-PRODUCT-REQUIREMENTS.md) and open decisions in [docs/15-TECHNICAL-DECISIONS.md](docs/15-TECHNICAL-DECISIONS.md).
- Requirement IDs (`PRD-`, `UI-`, `SEC-`, `API-`, `DB-`, `AI-`, `STL-`, `TEST-`, `DEP-`, `NR-`, `OD-`, `ADR-`) must stay consistent.
- Distinguish approved decisions from open decisions.

## 9. Phase-by-Phase Development

- Work on one authorized phase at a time. Full phase definitions are in [docs/11-DEVELOPMENT-ROADMAP.md](docs/11-DEVELOPMENT-ROADMAP.md).
- Do not start Phase 1 or any phase without explicit user approval.
- A phase is complete only when: tasks are done, acceptance criteria pass, required tests pass, evidence is provided, documentation is updated, and the user reviews and approves.
- Every completion report lists: changed files, implemented functionality, test commands, actual results, known issues, supporting evidence.

## 10. Mainnet Restrictions

- Mainnet requires manual approval only. Automated tests and CI must never activate Mainnet.
- Testnet and Mainnet require separate deployments, databases, Redis, credentials and configuration.
- Mainnet activation requires: all phases complete, all tests and security checks passed, real Testnet end-to-end payment evidence, deployment checks passed, verified Mainnet asset allowlist, and explicit written approval.
- On a serious payment security incident, immediately disable new payment preparation and submission via the kill switch.

## 11. Current Project Status

- The documentation baseline is approved (2026-12-16). UA-001, UA-002 and UA-003 are approved and recorded in [docs/15-TECHNICAL-DECISIONS.md](docs/15-TECHNICAL-DECISIONS.md) §5. OD-001 – OD-012 remain open.
- Phase 1 is completed and approved. Its commit `653aa053fad1dd9f9e4208ad76ddf07f81a60ed5` is on `origin/main`, and CI run 49915504444 passed. The user-authorized local commit `b95f60b2a404c5dca6f628bc8380d6e1e9908db3` adds `apps/web/OrbitPay AI Orbital Fintech Logo.png`; preserve it.
- Phase 2 (Frontend Foundation and Design System) and the Phase 2.1 follow-up were implemented, reviewed and accepted before Phase 3.1. They use the approved frontend packages, custom CSS design system, light/dark/system themes, responsive shell, landing page, nine routes, honest placeholders, reusable components, stores, locale catalogue and tests.
- Phase 3.1 (Backend Foundation) and Phase 3.1.1 (logging remediation) are accepted by the project owner (2026-12-18). They use Express 5, phase-specific startup configuration validation, `/api/v1/health` and `/api/v1/ready`, standard error envelope, request IDs, Helmet, explicit CORS allowlist, JSON body limit, Pino/pino-http structured logging with redaction, Supertest + `node:test` tests, scripts, foundation allowlist, CI step and affected documentation.
- Phase 3.2 (Backend Data and API Contract Foundation) is authorized (2026-12-18) and implemented in `apps/api`: Prisma 7 schema and initial migration for the eight Phase 3 baseline models, `DATABASE_URL` validation (single Supabase Session Pooler URL with `sslmode=require`; no `DIRECT_URL`), reusable Prisma client and database health check, Redis wrapper and fail-closed rate-limit base, Zod validation helpers and typed errors, OpenAPI document at `/api/docs` outside production, dependency allowlists and tests. The generated Prisma client is git-ignored. `/api/v1/ready` returns 503 when a required dependency is degraded or Redis is not configured. The Redis client connects during API startup, queues commands while connecting/reconnecting, uses bounded reconnect retries (3 attempts) and closes cleanly on shutdown; rate limiting remains fail-closed during genuine outages. The initial migration still needs to be applied to the Supabase project with the local ignored password; no database password is in the repository or chat. Phase 3.2 is implemented and awaits owner review and audit.
- Changes remain uncommitted. Phase 3.3 and later increments are not authorized. Do not commit, push, change branches or deploy without separate explicit approval. No authentication/JWT, wallet challenge/Freighter, Stellar SDK, AI provider, payment, transaction, support or FX module exists.
