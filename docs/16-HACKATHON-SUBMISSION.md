# OrbitPay AI — Hackathon Submission Plan

| Field | Value |
|---|---|
| Document ID | ORBIT-DOC-16 |
| Version | 1.0.0 |
| Status | Approved documentation baseline (2026-12-16) |
| Related documents | [01-PRODUCT-REQUIREMENTS.md](./01-PRODUCT-REQUIREMENTS.md), [05-SYSTEM-ARCHITECTURE.md](./05-SYSTEM-ARCHITECTURE.md), [13-DEPLOYMENT-GUIDE.md](./13-DEPLOYMENT-GUIDE.md), [14-USER-GUIDE.md](./14-USER-GUIDE.md) |

## 1. Purpose

This document defines the plan, required evidence and honesty rules for submitting OrbitPay AI to a hackathon after implementation is complete and approved. **No submission claim may be written until the corresponding functionality exists and is verified.**

## 2. Submission Narrative (planned, to be confirmed after build)

- **Problem:** Sending crypto payments requires knowing addresses, assets, fees and network details. Users want natural-language convenience without giving up control of their wallet.
- **Solution:** OrbitPay AI turns plain-language requests into reviewed, wallet-signed, ledger-verified Stellar payments.
- **Differentiators:**
  - User custody through Freighter only; no secret handling.
  - AI prepares and explains; the user authorizes; the network and backend verify.
  - Structured AI output validated server-side, not free-form execution.
  - Spending limits, recipient warnings and full audit trail.
  - Full Stellar history with clear OrbitPay AI vs. external labels.
- **Network:** Stellar Testnet (with documented Mainnet readiness gate).

## 3. Honesty Rules for Submission

1. State clearly that the product runs on **Stellar Testnet**.
2. Do not claim an external security audit.
3. Do not claim Mainnet readiness beyond what is implemented, tested and approved.
4. Use only real transaction hashes, real screenshots and real test output.
5. Clearly separate implemented features from roadmap items (e.g., future wallets, prices TBD, extra languages).
6. Report known limitations honestly (see §7).

## 4. Required Evidence Checklist (to collect in Phase 10)

| # | Evidence | Source | Status |
|---|---|---|---|
| 1 | Live application URL (Testnet) | Vercel deployment | Pending implementation |
| 2 | Live API URL and health response | Render | Pending |
| 3 | Repository link with documentation package | GitHub (push only after user approval) | Pending |
| 4 | Architecture diagram (from doc 05, rendered) | Documentation | Available as Mermaid source |
| 5 | Screenshot: Landing (desktop, light/dark) | App | Pending |
| 6 | Screenshot: Dashboard with real Testnet balances | App | Pending |
| 7 | Screenshot: AI Assistant with payment draft card and clarification | App | Pending |
| 8 | Screenshot: Send Payment review with warnings | App | Pending |
| 9 | Screenshot: Freighter approval prompt (if permitted) | User/device | Pending |
| 10 | Real Testnet transaction hashes: verified success; failure/rejection where available | Stellar explorer + verification record | Pending |
| 11 | Transaction History with OrbitPay AI and external entries | App | Pending |
| 12 | Automated test report (unit, API, E2E, security) with commands and results | Local run 2026-12-22 (CI link pending) | Available locally: API 245 passed, web 215 passed, browser 47 passed, security 61 passed. See [12-TESTING-AND-QA.md](./12-TESTING-AND-QA.md) §10 |
| 13 | Coverage report for critical backend modules | Local run 2026-12-22 | Available: API 97.35% lines / 91.19% branches; frontend 82.95% lines |
| 14 | Demo video or script (2–3 min): connect → AI request → review → Freighter → verification → history | Screen recording | Pending |
| 15 | Known limitations list | Phase 9 report | Available: §7 below and [17-LAUNCH-READINESS-REPORT.md](./17-LAUNCH-READINESS-REPORT.md) |

## 5. Demo Script (planned)

1. Open Landing page; show the approved headline, early-preview status and illustrative dashboard preview briefly.
2. Connect Freighter on Testnet; show the challenge message and approval.
3. Dashboard: real XLM and USDC balances, network badge, receive QR.
4. AI Assistant: type "Send 5 XLM to Alice"; show either draft or clarification. Show contact lookup without modification.
5. Review screen: recipient, amount, asset, fee, service fee 0, warnings.
6. Approve in Freighter; show signed transaction sent.
7. Show "Pending verification" then "Successful" with the real hash and explorer link.
8. Open the explorer link to show the real transaction.
9. Transaction History: show the OrbitPay AI entry next to an external transaction and apply a filter. CSV export is not implemented, so do not show it.
10. Security page: limits and security log.
11. Mention privacy: AI conversation saving toggle; support never asks for secrets.
12. Close with security model summary and honest limitations.

## 6. Required Written Sections for the Submission Form (template)

- Project name: OrbitPay AI
- One-line summary: "Describe a Stellar payment in plain language; review it, sign it in your own wallet, and see it verified on-chain."
- Track(s): to be selected by the owner.
- Tech stack: from [04-TECHNOLOGY-STACK.md](./04-TECHNOLOGY-STACK.md).
- How it works: summary of the intended four-step workflow on the landing page (Describe, Review, Approve, Verify); the full payment lifecycle remains in [01-PRODUCT-REQUIREMENTS.md](./01-PRODUCT-REQUIREMENTS.md) §6.0.
- Security model: no key handling, Freighter signing, backend verification, limits, structured AI.
- What was built during the hackathon: accurate phase list with dates.
- Links: live app, repository, demo video, testnet hashes.
- Team / contact: owner-provided.
- What's next: additional wallets (after approval), more languages (OD-011), Mainnet only after the manual release process.

## 7. Known Limitations to Disclose (expected; confirm against final build)

- Testnet only.
- One active wallet, Freighter only.
- XLM and USDC only; no swaps or smart contracts.
- Fiat estimates only when a verified rate source is available.
- AI responses are drafts; not financial advice; AI cannot execute payments.
- Spending limits govern OrbitPay AI flows only.
- No external security audit.
- Test coverage numbers as measured; any untested edges listed.
- The current landing page does not display pricing plans; no billing is implemented.

## 8. Submission Checklist

- [ ] Phase 10 approved by user.
- [ ] All evidence items collected and real.
- [ ] No secrets, keys or personal data in screenshots, repository or video.
- [ ] README and docs reflect final implemented state.
- [ ] Mainnet not enabled.
- [ ] Owner approval to publish/submit (explicit).

## 9. Current Status (2026-12-22)

The application exists and runs locally, and the API is deployed on Render. The frontend deployment URL is not recorded in this repository, so the live app link is still an owner input.

- Implemented and tested locally: Phases 1–9 through the audit-log retention work, including the AI Assistant, conversation saving, Settings preferences, transaction history and the retention worker with its isolated verification harness.
- Evidence that is real today: the local test, coverage, lint, typecheck, build and OpenAPI results in [12-TESTING-AND-QA.md](./12-TESTING-AND-QA.md) §10; the API health and readiness responses from the Render deployment; Horizon Testnet reachability.
- Evidence that is still missing: a live application URL, real Testnet transaction hashes, Freighter screenshots, a demo video, a CI run link for this work and a clean `npm audit`.
- No submission, publication or public claim has been made.

See [17-LAUNCH-READINESS-REPORT.md](./17-LAUNCH-READINESS-REPORT.md) for the GO/NO-GO decision and the owner action list.
