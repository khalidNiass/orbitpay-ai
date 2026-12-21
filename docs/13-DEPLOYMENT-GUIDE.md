# OrbitPay AI — Deployment Guide

| Field | Value |
|---|---|
| Document ID | ORBIT-DOC-13 |
| Version | 1.0.0 |
| Status | Approved documentation baseline (2026-12-16) |
| Related documents | [04-TECHNOLOGY-STACK.md](./04-TECHNOLOGY-STACK.md), [05-SYSTEM-ARCHITECTURE.md](./05-SYSTEM-ARCHITECTURE.md), [08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md), [10-STELLAR-INTEGRATION.md](./10-STELLAR-INTEGRATION.md) |

## 1. Scope and Rules

This guide defines deployment for the MVP on **Stellar Testnet**. Mainnet is a separate, manually approved release. No deployment is performed during documentation creation.

| ID | Rule |
|---|---|
| DEP-001 | Frontend hosted on Vercel; backend on Render; database on Supabase PostgreSQL; Redis on Upstash. |
| DEP-002 | Separate application and API subdomains (exact domains: OD-007). |
| DEP-003 | CI/CD via GitHub Actions. No Docker for MVP. |
| DEP-004 | No service-role or secret credentials in the frontend bundle or repository. |
| DEP-005 | Testnet and Mainnet have strict separation: separate deployments, env vars, databases, Redis instances/namespaces and credentials. |
| DEP-006 | Mainnet activation requires explicit manual approval. Automated tests and CI must never activate Mainnet. |
| DEP-007 | Health checks and free-tier monitoring where available (provider: OD-009). |
| DEP-008 | Serious payment security incident: disable new payment preparation and submission immediately via the kill switch. |

## 2. Environments

| Environment | Purpose | Network | Data |
|---|---|---|---|
| Local | Development | Testnet (or mocks for unit tests) | Local/Dev Postgres + Redis |
| Preview (per PR, optional) | UI review | Testnet | Separate dev DB (recommended) |
| Production-Testnet | MVP deployment | **Testnet only** | Supabase project (testnet) + Upstash DB (testnet) |
| Production-Mainnet (future) | Only after approval | Mainnet | Separate Supabase project + Upstash DB |

## 3. Deployment Topology

- `app.<domain>` → Vercel static SPA build (`npm run build` in web workspace).
- `api.<domain>` → Render web service (`npm run start` in api workspace, Node LTS).
- **Same-site requirement (required):** the web app and the API must share one registrable domain, for example `app.example.com` and `api.example.com` (exact domains are OD-007). The refresh cookie is `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth`. With `SameSite=Strict`, browsers do not send the cookie on cross-site requests. Default Vercel hostnames (`*.vercel.app`) and Render hostnames (`*.onrender.com`) are different sites, so the refresh cookie will not be sent and sign-in refresh will fail. Do not rely on the default hostnames for production auth. Configure custom subdomains under one domain before testing login persistence.
- Database: Supabase Postgres connection string (use pooled connection string if supported by Prisma in the chosen setup; verify in Phase 3).
- **Database TLS certificate:** add the Supabase CA certificate (`prod-ca-2021.crt`, full PEM) as a Render **Secret File** and set the non-secret environment variable `DATABASE_CA_CERT_PATH=/etc/secrets/prod-ca-2021.crt`. Do not commit the certificate or put it in `DATABASE_URL`. Runtime connections and `prisma migrate deploy` both read this path and keep certificate and hostname verification enabled. If the configured certificate is missing, unreadable or invalid, the connection fails closed. Keep the Session Pooler port 5432 and `sslmode=require`; never set `NODE_TLS_REJECT_UNAUTHORIZED=0`, `rejectUnauthorized: false` or disable TLS. Verify that the secret file exists in the pre-deploy environment before running migrations.
- Redis: Upstash TLS URL + token.
- DNS records for subdomains are provisioned by the user (OD-007).

## 4. Pre-Deployment Checklist (Phase 10)

1. Phase 9 approved; all tests pass.
2. Environment variables listed (names in [04-TECHNOLOGY-STACK.md](./04-TECHNOLOGY-STACK.md) §7) set in Vercel (VITE_ public only) and Render (all secrets). Values never committed. Render has the Supabase CA certificate as Secret File `prod-ca-2021.crt` and `DATABASE_CA_CERT_PATH=/etc/secrets/prod-ca-2021.crt`; migration and runtime TLS verification checks pass with the correct certificate and fail with a missing or wrong certificate.
3. Supabase migrations applied to the target database; back up before running.
4. CORS `APP_ORIGIN` set to the exact app origin(s); cookie domain/path correct.
5. `STELLAR_NETWORK=testnet`; mainnet not configured.
6. AI provider keys set for primary/fallback; fallback tested.
7. Health check paths configured on Render (`/api/v1/health`).
8. Rate-limit Redis prefix unique to environment.
9. CSP and security headers configured for the deployed origin and API/Horizon connect sources.
10. Monitoring DSN/uptime checker configured (if available) and tested.
11. Rollback plan and kill-switch procedure tested.
12. Custom app and API subdomains share a registrable domain; refresh cookie is sent and accepted (same-site check).
13. Environment names match [04-TECHNOLOGY-STACK.md](./04-TECHNOLOGY-STACK.md) §7, including the approved §7.2 names (UA-001). Fail-safe checks pass: missing or invalid security-critical configuration stops startup; payments fail closed; Mainnet variables are absent from the Testnet environment.
14. Fiat rate provider and supported currency variables are set only after OD-012 approval; otherwise estimates show "unavailable"; estimates never change payment amounts (UA-003).
15. Redis fallback to the database for revocation checks is configured and tested; conversation-deletion wording matches approved UA-002 (no specific backup retention period until verified under OD-008 and recorded in §11).
16. User approval for deployment actions.

## 5. Deployment Steps (Testnet)

1. Confirm target branch and commit are approved by the user (commit/push only with explicit permission).
2. GitHub Actions runs full CI; deployment proceeds only on green main branch.
3. Render deploys the API; watch logs for startup config validation and migration status.
4. Vercel deploys the frontend.
5. Run post-deploy smoke:
   - `GET https://api.<domain>/api/v1/health` → `ok`.
   - `GET https://api.<domain>/api/v1/ready` → `ok`.
   - Load `https://app.<domain>/`, check CSP and headers.
   - Connect Freighter on Testnet, authenticate, load Dashboard balances.
   - Reload the page and confirm the session restores through the refresh cookie (same-site proof).
   - Disconnect and confirm the session is revoked; repeat with the API temporarily returning 5xx and confirm the honest "not confirmed" notice and retry.
6. Perform one small real Testnet payment: review → Freighter sign → broadcast → verified success. Record the real transaction hash, ledger and timestamp.
7. Confirm transaction history shows it as OrbitPay AI verified and external activity sync works.
8. Record deployment evidence and complete the phase report.

## 6. Environment Variable Management and Rotation

- Store secrets in Vercel/Render/Supabase/Upstash dashboards. Least privilege: separate keys per environment.
- Rotation procedure:
  - `JWT_ACCESS_SECRET`: generate a new value, update Render, redeploy. Current access tokens become invalid; valid refresh tokens can issue new access tokens. Revoked sessions stay revoked.
  - `JWT_REFRESH_SECRET`: generate a new value, update Render, redeploy. Stored refresh-token hashes no longer match, so all users must re-authenticate. If compromise is suspected, revoke related sessions first and announce if needed.
  - AI keys: create new key at provider, update Render, redeploy, revoke old key.
  - Database/Redis credentials: rotate in provider dashboard, update Render, redeploy, verify readiness.
  - If compromise is suspected: rotate immediately and follow incident process ([08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md) §10.4).
- Never log secret values during deployment; mask in CI.

## 7. Monitoring and Health

- Render health check `/api/v1/health`.
- Readiness `/api/v1/ready` validates DB and Redis connectivity and required config.
- `/api/v1/support/status` (public, sanitised) exposes component status for the in-app status panel.
- Free-tier uptime monitor (OD-009) checks the public health URL and app URL; alerts to project owner.
- Critical event alerts: see [08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md) §10. Warn on repeated auth failures and payment failures.

## 8. Kill Switch and Incident Response

- Environment flag `PAYMENTS_ENABLED=false` (plus DB flag read at request time) disables new payment preparation (`/payments/intents`) and authorization (`/authorize`) while preserving read endpoints and history. The API returns `503 PAYMENTS_DISABLED` with a clear message.
- Frontend detects the flag/error and shows a maintenance notice on Send Payment; AI refuses to create drafts with a matching notice.
- Trigger conditions: confirmed or suspected payment integrity/security incident, compromised secret, critical vulnerability in payment path.
- Re-enable only after fix, test pass and manual approval.

## 9. Rollback

- Frontend: Vercel instant rollback to previous deployment.
- Backend: Render redeploy previous commit (approved); database migrations are forward-only by default — destructive rollback requires explicit approval and a backup.
- Payment restoration after rollback: verification job resumes pending intents; no duplicate broadcast is triggered automatically.

## 10. Mainnet Release Process (Manual Gate)

The process in [05-SYSTEM-ARCHITECTURE.md](./05-SYSTEM-ARCHITECTURE.md) §4.8 applies. Preconditions:

| # | Gate | Evidence |
|---|---|---|
| 1 | All 10 phases complete and approved | Phase reports |
| 2 | Automated suites and security tests pass | CI logs |
| 3 | Real Testnet end-to-end payment verification evidence | Hashes, verification rows |
| 4 | Deployment checks pass in Testnet production | Smoke outputs |
| 5 | Mainnet USDC issuer and allowlist verified from official sources | Source URLs, recorded values |
| 6 | Mainnet environment provisioned separately (DB, Redis, credentials, domains/env flags) | Configuration checklist |
| 7 | Manual review of security claims and limitations | Signed checklist |
| 8 | Explicit written approval from project owner | Approval record |

Mainnet-specific rules:
- `STELLAR_NETWORK=mainnet` and an operator-set `MAINNET_APPROVAL_FLAG` are required; otherwise startup fails. Both names are approved configuration under UA-001 ([15-TECHNICAL-DECISIONS.md](./15-TECHNICAL-DECISIONS.md)). Security-critical configuration must fail safely: if the flag is missing, empty, unreadable or does not exactly match the approved operator-set value, Mainnet startup is denied in every `NODE_ENV`; `PAYMENTS_ENABLED` missing, invalid or unreadable denies payments.
- `PAYMENTS_ENABLED` must be set to `true` for normal operation and switched to `false` for incident response (returns `503 PAYMENTS_DISABLED`).
- `STELLAR_VERIFICATION_WINDOW_SECONDS` must be set and recorded.
- Real Mainnet value transfers only after the owner's explicit approval for each test amount/policy; otherwise use read-only smoke checks.
- Mainnet limits default conservatively until the user sets their own limits.
- CI cannot set mainnet variables; production Mainnet env is managed manually.

## 11. Free-Tier Limits (to verify before Phase 10 — OD-008)

Verify and record: Vercel bandwidth/build limits; Render free service sleep/bandwidth/limitations; Supabase database size, connections, pausing policy and **backup retention window** (must be verified under OD-008 before any specific retention promise is made in [14-USER-GUIDE.md](./14-USER-GUIDE.md) §10 and for approved UA-002); Upstash request limits; GitHub Actions minutes; monitoring limits. Document actual limits in this file in Phase 10 with source URLs.

## 12. Deployment Acceptance Criteria

1. Testnet production deployment healthy with health/readiness = ok.
2. Security headers and CORS verified.
3. One real Testnet payment verified in production with recorded hash.
4. Kill switch verified.
5. Mainnet guard verified (cannot start or deploy Mainnet accidentally).
6. Same-site cookie arrangement verified: custom app/API subdomains under one registrable domain; refresh works after reload; default hostnames are not used for production auth.
7. All evidence recorded without fabricated data.

## 13. Open Deployment Decisions

OD-007 custom domains/subdomains; OD-008 free-tier limits/costs; OD-009 monitoring provider; OD-005 Mainnet USDC issuer; OD-006 Stellar endpoints/explorer format.
