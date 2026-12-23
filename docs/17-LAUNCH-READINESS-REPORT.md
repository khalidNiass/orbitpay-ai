# OrbitPay AI — Launch-Readiness Report (2026-12-22)

| Field | Value |
|---|---|
| Scope | Phase 9 completion, local verification, retention preflight, deployment inspection, Testnet readiness |
| Network | Stellar Testnet only. Mainnet is not enabled. |
| Git | No commit, push or deploy was made. All work stays uncommitted. |

## 1. Verdict

**NO-GO for a public Testnet demonstration today.**

The code and the local evidence are ready: every local suite passes and the foundation, OpenAPI and build gates are green. Four items block a public demo:

1. The Render API runs an older build than the repository and still serves `/api/docs`.
2. The Vercel frontend URL is unknown and no cross-site-safe domain is configured, so signed-in flows cannot persist a session on default hostnames.
3. There is no real Testnet payment evidence with a Freighter signature and a transaction hash.
4. The dependency audit fails on a dev-only `mysql2` finding.

All four need owner action. No further local coding closes them.

## 2. Work Completed in This Run

- Set `RETENTION_TEST_DATABASE_URL` locally from `DATABASE_URL` (Session Pooler, port 5432, no `schema` parameter) and `RETENTION_TEST_SCHEMA=orbitpay_retention_test_20261222`. Added `scripts/set-retention-test-env.mjs` for this copy; it prints no secret.
- Ran the read-only retention preflight; it passed (see §4).
- Ran the complete local verification (see §3).
- Fixed the two real gate failures found:
  - `check:foundation` failed on the four `RETENTION_TEST_*` names and on the unapproved `@vitest/coverage-v8`. Registered them in `docs/04-TECHNOLOGY-STACK.md` and in `scripts/check-foundation.mjs`.
  - `package-lock.json` did not match `apps/web/package.json` for `@vitest/coverage-v8` (`^5.1.2` against `5.1.2`), which would break `npm ci`. Regenerated the lockfile; the diff contains only coverage packages.
- Fixed one slow browser test: the mobile theme-switch test takes about 26 s alone and hit the 30 s default inside the full run. It now sets a 90 s timeout; no assertion changed.
- Inspected the live Render API and Horizon Testnet read-only; recorded results in [13-DEPLOYMENT-GUIDE.md](./13-DEPLOYMENT-GUIDE.md) §12A.
- Updated [12-TESTING-AND-QA.md](./12-TESTING-AND-QA.md) §9.5 and §10, [16-HACKATHON-SUBMISSION.md](./16-HACKATHON-SUBMISSION.md) and the README status.

## 3. Test Evidence (local, 2026-12-22)

| Check | Result |
|---|---|
| `npm run test:config` | 21 passed |
| `npm run test:api` | 247 tests: 245 passed, 2 skipped (gated live tests), 0 failed |
| `npm run test:security` | 61 passed |
| `npm run test:web` | 215 passed in 27 files |
| `npm run test:e2e` | 47 passed, including 22 axe serious/critical checks, keyboard and responsive checks |
| `npm run test:coverage:api` | 97.35% lines, 91.19% branches, 95.83% functions (thresholds 80/80 met) |
| `npm run test:coverage:web` | 82.95% lines, 79.69% statements, 76.79% branches, 85.34% functions |
| `npm run lint` | clean |
| `npm run format:check` | clean |
| `npm run typecheck` | pass (api, web, shared) |
| `npm run build` | pass; web JS 992 kB (245 kB gzip), one chunk-size warning |
| `npm run check:openapi` | 304 passed |
| `npm run check:foundation` | 45 passed |
| `npm audit --audit-level=low` | **fails**: 2 high findings, `mysql2@3.24.4` under the dev-only `prisma` CLI (GHSA-f763-mv98-7rv9). The latest `mysql2` is 3.27.0; the advisory range is `<=3.24.6`. |

The audit failure already exists at commit `8b15080`. A root `overrides` entry for `mysql2` would fix it, but that changes the dependency tree, so it needs owner approval.

## 4. Retention Database Verification

Preflight (`npm run retention:test:preflight`, read-only) result:

- Database `postgres`, role `postgres`, `CREATE` privilege on the database: yes.
- Target schema `orbitpay_retention_test_20261222` does not exist; no `orbitpay_retention_test*` schema exists.
- Project confirmed by `npm run db:migrate:status`: same Session Pooler host on port 5432, 3 migrations, "Database schema is up to date".
- `public` row counts: `audit_logs` 0, `security_events` 113, `payment_events` 19, `payment_intents` 5, `transaction_records` 2, `transaction_verifications` 2.
- No credentials, host or SQL were printed. No mutation of any kind was made.

**Approved step 2 is done (2026-12-22):** `npm run retention:test:create-schema` created the empty schema `orbitpay_retention_test_20261222`, owner `postgres`, with 0 relations. `public` row counts are unchanged. A second run refuses.

**Approved step 3 is done (2026-12-22):** `npm run retention:test:migrate` applied all three migrations inside `orbitpay_retention_test_20261222`. The schema holds 16 tables and 15 enum types; `public` counts and migration history are unchanged.

**Approved step 4 is done (2026-12-22):** `npm run retention:test:seed` inserted 1214 fixture rows into the test schema only: 1204 audit rows (1201 eligible, 3 boundary keeps), 5 security events (2 eligible), and the payment preservation fixtures. `public` counts are unchanged. One fixture defect was fixed: `payment_intents.source` used the invalid literal `ORBITPAY_AI` and now uses `AI`.

**Approved step 5 is done (2026-12-22):** the dry-run reported 1201 eligible `audit_logs` and 2 eligible `security_events` and deleted nothing. `verify:seeded` passed 15 of 15 checks, and all 19 row counters are identical before and after. One harness defect was fixed: `lib.mjs` did not re-export `assertPrismaTargetsSchema`.

**Approved step 6 is done (2026-12-22):** `retention:test:execute` deleted exactly 1201 audit rows in 3 batches and 2 security events in 1 batch, with 0 failures. `retention:test:verify` passed 24 of 24 checks; the 6 payment fixtures survived and `public` counts are unchanged. The retention worker is verified inside the isolated schema.

**Approved step 7 is done (2026-12-22):** the repeat execution deleted 0 rows (0 eligible, 0 failures, exit 0) and the post-run verification passed 24 of 24 checks with all 19 counters unchanged. The worker is idempotent.

**Approved step 8 is done (2026-12-22):** `retention:test:cleanup` dropped `orbitpay_retention_test_20261222` only (exit 0). No test schema remains, the other schemas are unchanged and the six `public` counts still read 0 / 113 / 19 / 5 / 2 / 2. The retention lifecycle is fully proven; the isolated test schema is closed.

## 5. Deployment and Live Verification

Read-only results:

- API health 200; readiness 200 with `configuration`, `database` and `redis` all `ok`.
- Error envelope safe, foreign-origin CORS preflight denied, security headers present.
- Horizon Testnet reachable, passphrase `Test SDF Network ; September 2015`.

Open findings (details in [13-DEPLOYMENT-GUIDE.md](./13-DEPLOYMENT-GUIDE.md) §12A):

1. The deployed API is behind the repository. `/api/v1/users/preferences` returns 404, and `/api/docs` returns 200, which the current code forbids in production. Live headers also differ from current code.
2. `NODE_ENV` on Render is not confirmed as `production`. The exposed `/api/docs` suggests it may not be.
3. `SameSite=Strict` cookies need one registrable domain for web and API. Default `*.vercel.app` and `*.onrender.com` hosts cannot keep a session.
4. The Vercel frontend URL is not in the repository, so SPA routing, CSP and header checks were not verified live.
5. Use `/api/v1/health` for uptime monitors; `/health` returns 404.

## 6. Stellar Testnet Acceptance

Verified without a wallet or a payment:

- Horizon Testnet is reachable and returns the approved passphrase.
- All wallet, payment, history and assistant journeys pass against the protocol test double (47 browser tests, 215 unit tests, 245 API tests).
- Mainnet stays blocked by configuration and tests.

Not verified (cannot be done by an agent):

- Freighter extension connection with a real account.
- SEP-53 sign-in with a real signature.
- Live balance retrieval in production.
- XLM payment preparation, review, signing, broadcast and Horizon verification.
- USDC payment. The USDC issuer is still undecided (OD-005), so USDC stays blocked.
- Transaction history for a real account.
- AI Assistant with a live provider key and a real payment draft.

No real payment was started and no wallet was touched.

## 7. Deferred Features (not complete, not claimed)

- CSV export and `POST /transactions/sync`; no stored cursor or background sync.
- Contacts CRUD and contact lookup for the AI.
- Fiat estimates (need a verified rate source).
- USDC payments (OD-005).
- `/send` prefill from an AI draft and `draftToken`.
- Conversation rename and `/ai/suggested-prompts`.
- Help and Support tickets, notifications.
- Receive QR codes (the Receive panel shows the real address and a Stellar Expert link only).
- A spending-limit editor (limits stay server-side and are shown in the Send Payment review).
- Repeating payments, account deletion (`purpose=ACCOUNT_DELETE`), `DELETE /api/v1/auth/sessions`.
- Scheduled production runs for the retention and reconciliation workers.
- Real Testnet payment evidence, and the open Phase 7 real-wallet `INSUFFICIENT FUNDS FOR FEE` check.
- Mainnet. It stays blocked and needs the manual release process.
- No external security audit exists.

## 8. Required Owner Actions

1. Decide the `mysql2` override (pin to 3.27.0) or accept the audit gate as known. CI's audit step fails until then.
2. Approve the retention database sequence, starting with `npm run retention:test:create-schema`.
3. Check the Render service: `NODE_ENV=production`, `TRUST_PROXY`, HTTPS `APP_ORIGIN`, and redeploy from current `main` after committing the work.
4. Give the Vercel URL and confirm the custom domain plan for the `SameSite=Strict` cookie.
5. After the redeploy, repeat the read-only checks; expect `/api/docs` to return 404 and headers to match.
6. Run the manual Testnet journey with Freighter on a funded account: connect, sign in, balance, AI draft or manual send, review, sign, verify, history. Record the real hash.
7. Approve commit and push so CI runs on the real tree; attach the CI run link.
8. Decide the remaining open decisions (OD-005 USDC issuer, OD-007 domains) before any public demo.

## 9. GO/NO-GO

| Area | Status |
|---|---|
| Local code, tests, coverage, lint, format, typecheck, build | GO |
| Retention isolation harness and preflight | GO; next step needs approval |
| Dependency audit | NO-GO (dev-only finding, needs a decision) |
| Production API deployment | NO-GO (stale build, `NODE_ENV` not confirmed) |
| Production frontend deployment | NO-GO (URL unknown, cookie domain not verified) |
| Real Testnet acceptance with Freighter | NO-GO (no evidence yet) |
| Hackathon submission package | NO-GO (needs items 1–8 above) |

## 10. Frontend Production-Readiness Increment (2026-12-23)

Scope: make the web app present only genuine capabilities. No backend feature was invented, no authentication rule was weakened and no payment, commit, push or deploy was made.

### 10.1 Removed demo and preview presentation

- Removed the "Phase 7 preview" banner, the "Phase 2"/"Phase 8" wording, the "Coming later" wallet quick actions and the "Transaction history is not connected yet" copy.
- Landing page: the four-step note now says all four steps run on Stellar Testnet. "Intended workflow preview" and "Early product preview" became "Workflow example" and "Stellar Testnet · Mainnet not enabled". The workspace illustration keeps its "Illustrative … no payment is sent" label.
- Sidebar and mobile drawer now show "Testnet only" with the real network limit.
- Landing footer no longer calls the interface a development preview.
- `DataTable`, `PlaceholderPage` and the unused table, placeholder and preview CSS were deleted. `Pagination` moved to `components/ui/Pagination.tsx`. Locale keys with no remaining use were removed.

### 10.2 Truthful pages

- Overview: Recent activity calls `GET /api/v1/transactions?page=1&limit=5` with the in-memory access token. It shows loading, empty, error and retry states and links to Transactions. A 401 expires the session.
- Overview: Receive opens a dialog with the real public address, a copy action and a Stellar Expert link. No QR code is generated and the dialog says so.
- Overview and Wallet now label the fee-adjusted amount "Spendable balance" and add a note that the amount plus the network fee must stay inside it. The XLM asset card shows the total balance with a note.
- Send Payment quick action links to `/send`; the meta text names the real step ("Review and sign in Freighter").
- Security: replaced the placeholder with a page that explains the server-side limits, where to read them, the session rules and what OrbitPay AI never does. There is no limit editor, because the API has none.
- Help: replaced the placeholder with a FAQ, an honest "no ticket system" card and a link to the Stellar Laboratory account creator.
- Settings: removed the disabled language select, the currency card and the notification/privacy placeholders. Language now shows the current value and states that English is the only language.
- Settings: the conversation preference no longer shows "Loading…" forever when no wallet is connected.

### 10.3 Defects fixed

- One wallet control in the top bar (the duplicate account menu was removed). The control opens the existing wallet dialog and links to the Wallet page when connected.
- The network badge reads TESTNET only for a detected wallet and switches to a "Wrong network" warning with the real network name otherwise.
- Transaction filters now push one history entry per action, and Back and Forward restore the filters, the page and the request.
- The direction filter no longer wraps, so its label lines up with the other fields.
- The theme is initialised once, in `main.tsx`.
- `vitest.config.ts`: the `coverage` block moved inside `test`, so Vitest reads it. The 80 % statement and branch thresholds now fail the run; before this change they were ignored (a run at 76.79 % branches exited 0).
- Skip link: measured in Chromium. It sits at `top: -80px` and stays off screen at every scroll position; it becomes visible only when focused. The copy seen in earlier full-page screenshots came from a focused link during the test run, not from a layout fault. A browser test now locks this behaviour.

### 10.4 Authentication and session

- No change to the Freighter challenge flow, cookie flags or API authorisation. The client never defaults to `localhost` in a production build: without `VITE_API_BASE_URL` it calls the deployed origin at `/api/v1`.
- Cross-site session loss remains an owner decision (OD-007). The refresh cookie is `SameSite=Strict` and scoped to `/api/v1/auth`, so the web app and the API must share a registrable domain (for example `app.<domain>` and `api.<domain>`). Default `*.vercel.app` plus `*.onrender.com` cannot keep a session.

### 10.5 Performance

- Every signed-in page is a lazy route chunk inside the app shell, with an accessible "Loading page…" fallback.
- The logo went from 895 kB (1254 × 1254 PNG) to 18 kB (128 × 128 PNG, high-quality resampling), which covers 40 px at 3× density.
- Build result: initial bundle 846 kB (213 kB gzip), plus per-page chunks (Send Payment 63.6 kB, Assistant 31.7 kB, Transactions 18.1 kB, Overview 17.7 kB, Wallet 13.0 kB). The main chunk still contains the Stellar SDK because the wallet store is loaded by the app shell. Splitting that needs a larger refactor and is not done.

### 10.6 Verification

| Check | Command | Result |
|---|---|---|
| Frontend unit suite | `npm run test:web` | 238 passed in 28 files |
| Frontend coverage gate | `npm run test:coverage:web` | pass; 82.54 % statements, 82.04 % branches, 95.38 % functions, 88.88 % lines over `src/lib` and `src/stores` (thresholds 80/80, now enforced) |
| Browser and accessibility | `npm run test:e2e` | 49 passed, including a new landing axe run (light, dark, mobile) and skip-link visibility checks |
| Lint | `npm run lint` | clean |
| Typecheck | `npm run typecheck` | pass |
| Format | `npm run format:check` | clean |
| Production build | `npm run build` | pass, 1.16 s |

Added tests: 19 wallet-store failure and recovery tests (rejected signature, expired and rate-limited challenges, 5xx and network failures, mismatched restored session, failed logout retry, network switch both ways), a recent-activity list and error test, a Receive dialog test, a Back/Forward filter test and the two landing browser tests.

Not verified: real Freighter signing, a real Testnet payment, and the deployed frontend (no Vercel URL exists in the repository).
