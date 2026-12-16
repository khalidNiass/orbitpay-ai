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

- Tests: Vitest (unit, API integration), Playwright (browser E2E, accessibility), security tests, build checks. Phase 1 startup configuration validation tests use Node built-in `node:test` (no test dependency is installed yet).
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
- Phase 1 is authorized and in progress. The approved workspace layout, root tooling, environment templates, CI skeleton and minimal fail-closed startup configuration validation foundation with Node built-in `node:test` tests exist. No application features exist yet.
- Do not start Phase 2 or later phases without explicit user approval. Commits, pushes, branch changes and deployments need separate explicit approval.
