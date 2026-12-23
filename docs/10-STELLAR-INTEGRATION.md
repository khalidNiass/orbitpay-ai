# OrbitPay AI — Stellar Integration Specification

| Field | Value |
|---|---|
| Document ID | ORBIT-DOC-10 |
| Version | 1.0.0 |
| Status | Approved documentation baseline (2026-12-16) |
| Related documents | [04-TECHNOLOGY-STACK.md](./04-TECHNOLOGY-STACK.md), [05-SYSTEM-ARCHITECTURE.md](./05-SYSTEM-ARCHITECTURE.md), [08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md), [15-TECHNICAL-DECISIONS.md](./15-TECHNICAL-DECISIONS.md) |

## 1. Role of Stellar in OrbitPay AI

Stellar provides accounts, asset balances and the ledger. OrbitPay AI uses it for:

- Reading account balances and account existence.
- Preparing **unsigned** payment transactions (native XLM and USDC).
- Getting fee and sequence information.
- Receiving the user's signature from Freighter and broadcasting the signed transaction from the frontend.
- **Independently verifying** the transaction outcome on a validated ledger (backend).

The backend never signs and never broadcasts user payments. No Soroban smart contracts are used in the MVP.

## 2. Network Configuration

| Item | Testnet | Mainnet | Status |
|---|---|---|---|
| Network name | `TESTNET` | `MAINNET` | Approved |
| Horizon URL | `https://horizon-testnet.stellar.org` | `https://horizon.stellar.org` | Phase 4 verified Testnet value (2026-12-18) against [Stellar Networks docs](https://developers.stellar.org/docs/networks); frontend fails closed outside Testnet |
| Network passphrase | `Test SDF Network ; September 2015` | `Public Global Stellar Network ; September 2015` | Phase 4 verified Testnet value matches `@stellar/stellar-sdk@17.5.0` `Networks.TESTNET` and the [Stellar Networks docs](https://developers.stellar.org/docs/networks); frontend fails closed outside Testnet |
| Explorer base URL | `https://stellar.expert/explorer/testnet` | `https://stellar.expert/explorer/public` | Phase 4.1 (2026-12-18) uses `https://stellar.expert/explorer/testnet/account/<address>` for wallet account links; transaction hash path remains open (OD-006) |
| Enabled in MVP | Yes | **No** until manual approval ([13-DEPLOYMENT-GUIDE.md](./13-DEPLOYMENT-GUIDE.md)) | Approved |

Rules:
- One backend deployment is configured for one network (`STELLAR_NETWORK` env var). Testnet and Mainnet use **separate deployments, separate databases, separate Redis, separate credentials**. They are never mixed in a single environment.
- Startup guard: if `STELLAR_NETWORK=mainnet` and `MAINNET_APPROVAL_FLAG` is absent, empty, unreadable or does not exactly match the approved operator-set value, the server refuses to start (SEC-018). This applies in every `NODE_ENV`; no flag is ever set in CI, tests or Testnet.
- CI and automated tests may only use Testnet or a mocked Horizon; they must never set mainnet.
- All Stellar endpoints and passphrases are centralised in `src/config/stellar.ts` (backend) and `src/lib/stellar/network.ts` (frontend). No hardcoded URLs scattered in code.

## 3. Asset Handling and Allowlist

| Asset | Code | Issuer | Network | Status |
|---|---|---|---|---|
| Lumens | `XLM` | native (`null` issuer) | both | Approved |
| USDC | `USDC` | **TBD — must be verified** | Testnet | Open: OD-005 |
| USDC | `USDC` | **TBD — must be verified** | Mainnet | Open: OD-005 |

### 3.1 Allowlist Rules
- Server owns the allowlist (`STELLAR_ASSET_ALLOWLIST` or config module). Frontend receives only the allowlist for its network from the backend.
- USDC matching requires **both** `asset_code === "USDC"` and `asset_issuer === <approved issuer for that network>`. A USDC with a different issuer is treated as an unrelated asset, listed under "Other assets", and is never selectable for payment.
- Mainnet USDC issuer/asset ID must be confirmed from official Circle/Stellar documentation before Mainnet enablement. If unverified, Mainnet asset allowlist stays disabled and payment preparation is blocked.
- Only XLM and USDC can be selected in Send Payment and AI drafts. Other balances are display-only.

## 4. Wallet Integration (Freighter)

| ID | Rule |
|---|---|
| STL-001 | Wallet adapter interface abstracts Freighter. Phase 4 (2026-12-18) verified the read-only connection path uses the official Freighter/Varial SDK `@stellar/varial-sdk@7.0.0` and its message-based API methods `isConnected`, `isAllowed`, `getAddress`, `requestAccess`, `getNetwork` and `disconnect` ([Connecting](https://docs.varialwallet.com/extension-varial-sdk/connecting), [Reading Data](https://docs.varialwallet.com/extension-varial-sdk/reading-data)). The provisional adapter names `signMessage(message)`, `signTransaction(xdr, opts)` and `watchWalletChanges(callback)` and their return shapes remain to be verified at Phase 5 (OD-004). |
| STL-002 | Freighter access is never automatic; public key read follows the user's click/approval in Freighter. |
| STL-003 | Wallet network must match the app's configured network before preparing a payment. Mismatch shows a blocking warning. |
| STL-004 | Signing request uses Freighter's transaction signing API with the correct network passphrase; the XDR shown by Freighter must be the same XDR registered with the backend. |
| STL-005 | A user rejection returns a typed "rejected" result; it is not an error toast and no transaction is broadcast. |
| STL-006 | Wallet adapter code must never call any secret-exporting function. |
| STL-007 | Phase 4 confirmed the official package and read-only connection methods in `@stellar/varial-sdk@7.0.0` (the renamed continuation of `@stellar/freighter-api`; `disconnect()` is only in the new package). Signing-related methods and return shapes remain to be verified in Phase 5 (OD-004). |
| STL-008 | `signMessage` is used only for authentication and re-authentication challenges. Freighter signs messages per **SEP-53**: the signature covers `SHA-256("Stellar Signed Message:\n" || UTF-8(message))`. The server verifies that hash with the challenge public key and requires a base64-decoded 64-byte Ed25519 signature. Phase 5 (2026-12-18) verified `signMessage(message, { address, networkPassphrase })` and `WatchWalletChanges` in `@stellar/varial-sdk@7.0.0`; the wallet message request uses the `SUBMIT_BLOB` postMessage and the response returns `signedMessage`/`signedBlob` in base64 plus `signerAddress`. See [08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md) §4.2 and §4.10. |

> **Phase 5 verification boundary (2026-12-18):** Automated Playwright tests use a test double for the official Freighter/Varial postMessage protocol (including `SUBMIT_BLOB` signing and `WatchWalletChanges` polling) and mocked API/Horizon routes. The frontend adapter calls only official SDK functions (`isConnected`, `isAllowed`, `requestAccess`, `getAddress`, `getNetwork`, `signMessage`, `WatchWalletChanges`, `disconnect`). A real extension was not available in the automated environment, so real-extension signing is not claimed and remains required manual evidence. `signTransaction` remains deferred to Phase 7/9; no Mainnet network or passphrase is enabled.

## 5. Reading Account Data (Backend and Frontend)

| ID | Operation | Where | Notes |
|---|---|---|---|
| STL-009 | Load account (balances, sequence) | Backend | Use Horizon `loadAccount`/REST. Cache balances ≤ 15 s server-side. The backend reads the current sequence for `/authorize` and returns it to the frontend; the frontend does not fetch a signing sequence directly. |
| STL-010 | Account existence check for recipient | Backend | A non-existent recipient cannot receive a classic payment; return warning/error with clear message. |
| STL-011 | Fee retrieval | Backend/frontend | Fetch base fee (`feeStats`/`fetchBaseFee`) and add margin for the transaction. MVP transactions have 1 payment operation plus optional memo. Display base fee in XLM and stroops. |
| STL-012 | Sequence number | Backend reads for `/authorize`; frontend uses the returned value | If `tx_bad_seq` occurs on broadcast, the broadcast response is a hint. The backend checks Horizon and applies the state machine in [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §10.1; a broadcast rejection alone does not mark the intent failed or release the reservation. The user starts a new review; no silent re-sign. |

## 6. Transaction Construction (Frontend)

- Build with `@stellar/stellar-sdk` (`TransactionBuilder`, `Account`, `Operation.payment`, `Asset.native()` or `new Asset("USDC", issuer)`, `Memo.text`).
- `fee`: quoted fee (stroops); `networkPassphrase`: from app network config.
- Source account: session wallet address and current sequence.
- Operations: exactly one `payment` operation in the MVP. (Path payments and multiple operations excluded.)
- Destination: validated recipient address.
- Amount: exact decimal string from the reviewed intent.
- Memo: optional text memo ≤ 28 UTF-8 bytes; if the user provides a longer memo, validation blocks it.
- **Timebounds (required):** set `maxTime = txMaxTime` returned by `/authorize` (never later than the authorization expiry or intent expiry) and `minTime = 0` or the current time. Use `TransactionBuilder.setTimeout(secondsUntilTxMaxTime)` or `setTimebounds(min, max)` from the pinned `@stellar/stellar-sdk` version (official SDK docs; confirm the exact call at Phase 4/7). A transaction without timebounds or with `maxTime = 0` is rejected. If a transaction expires before it is included (`tx_too_late`), it failed and the user must start a new review.
- XDR is displayed via Freighter's own review; the review screen shows the same values.
- No "auto retry with new sequence" without a new review (PRD-046).

### 6.1 Fee Model
- Stellar network fee: shown as `baseFee × operations` with margin policy (e.g., 2× base fee during congestion is **not** automatic in MVP unless approved; default = fetched base fee, minimum 100 stroops). The exact policy is a Phase 4/7 implementation decision recorded in the phase report.
- OrbitPay AI service fee: 0 in MVP; shown separately with "(MVP)" label (PRD-047). Any future fee requires product approval, disclosure and a separate transfer operation design.

## 7. Signing and Broadcast

| ID | Rule |
|---|---|
| STL-013 | Signing occurs only in Freighter via `signTransaction(xdr, { networkPassphrase, address })` (confirm exact option names at Phase 5 under OD-004); the returned `signedTxXdr` is submitted to the backend `/signed` endpoint for validation before broadcast. The backend also checks timebounds and that a signature verifies against the session wallet public key. |
| STL-014 | Broadcast from the frontend to Horizon `POST /transactions` with `tx=signedXdr`. The response (hash/ledger or error) is a hint only. The frontend then calls `/submitted` with the hash. |
| STL-015 | The frontend never reports success from the broadcast response; it waits for backend verification status. |
| STL-016 | On network rejection, the frontend sends the error code to the backend; the backend independently checks Horizon before final failure classification where needed. |

### 7.1 Broadcast Retry Policy
- If broadcast times out or returns a network error, the frontend may retry broadcasting **the same signed XDR** (same hash) a bounded number of times with backoff (e.g., up to 3 attempts, 2 s/5 s). This never creates a new payment.
- The UI stays `Pending verification` / "Submitting…" until resolved.
- If the transaction is not found after the verification window, status is `Verification required`; UI explains that the payment may still confirm and offers "Check status" which triggers `/verify`. No new payment is created automatically.

### 7.2 Phase 7 implementation record (2026-12-18)

- **Transaction builder:** `apps/web/src/lib/payments/transaction.ts` builds a single-payment Testnet transaction with `TransactionBuilder`, `Operation.payment`, native XLM or configured USDC issuer, the server-returned sequence, base fee, network passphrase and `setTimeout` bounded by the returned `txMaxTime`. Non-Testnet passphrases are rejected. The server does not build, sign or broadcast.
- **Wallet signing:** `apps/web/src/lib/wallet/freighter.ts` exposes `signTransaction` using the official `@stellar/varial-sdk` (`SUBMIT_TRANSACTION`), with Freighter network and signer-address checks in the Send Payment flow. No private key or recovery phrase is ever requested or stored.
- **Broadcast:** the frontend submits `tx=signedXdr` to `POST https://horizon-testnet.stellar.org/transactions`, then registers `{ txHash, outcomeHint }` with the backend `/submitted` endpoint. Broadcast success or error is only a hint; UI success requires backend verification.
- **Signed XDR validation:** the backend decodes the signed envelope with the pinned Stellar SDK without signing and checks exactly one payment operation, source, recipient, asset code and issuer, normalized amount, no memo, exact quoted fee, exact expected sequence, valid future timebounds within the authorization limit, and at least one valid Ed25519 signature for the session wallet. Duplicate hash is rejected; mismatch does not release the reservation during the signing window.
- **Spendable XLM safety:** payment prepare, authorize and AI draft validation compute spendable XLM in integer stroops with BigInt: `raw native balance - ((2 + subentry_count + num_sponsoring - num_sponsored) * base_reserve_in_stroops) - native selling_liabilities`. The base reserve is read from the latest Horizon ledger; missing, malformed or negative data fails closed. XLM payments require `amount + fee <= spendable XLM`; USDC payments require `fee <= spendable XLM`. The frontend uses the same calculation as advisory display and validation, while the backend independently rechecks prepare and authorize.
- **Independent verification:** Horizon `GET /transactions/{hash}` and the latest ledger are checked. Success requires `ledger > 0 && ledger <= latestLedger`, envelope field checks (hash, source, destination, asset/issuer, amount, memo), and `successful === true`. Ledger failure releases the reservation; absent after `txMaxTime + 60 s` on a validated ledger becomes `EXPIRED` and releases; absence during the verification window yields `PENDING_VERIFICATION` or `VERIFICATION_REQUIRED`. A broadcast error hint never finalizes or releases by itself.
- **SDK loading:** Horizon/XDR helper modules are loaded lazily with `createRequire` and the Testnet passphrase is the literal official value, keeping API startup fast. `@stellar/stellar-sdk@17.5.0` is declared in `apps/api` as well as root/web.

## 8. Backend Verification (Authoritative)

| ID | Check | Requirement |
|---|---|---|
| STL-017 | Hash equals signed XDR hash and intent `txHash`. | Match |
| STL-018 | Transaction fetched from Horizon is on a **validated/closed ledger**. The Horizon Transaction object provides `ledger` (the sequence number of the ledger that included the transaction; official Stellar Horizon docs, replacing the old `ledger_attr` name) and `successful`. Check that the transaction's `ledger` is closed and `ledger <= history_latest_ledger` from the Horizon root or the latest ledger endpoint, and never treat an unvalidated or pending state as success. Confirm exact endpoint and field names at Phase 4 (OD-006). | Validated ledger |
| STL-019 | `successful === true` (and result code success); failure → `FAILED`. | Outcome |
| STL-020 | Source account equals session wallet address. | Source |
| STL-021 | Exactly one payment operation matching intent: destination, asset (code + issuer or native), amount (exact decimal), memo (type + value). | Fields |
| STL-021A | At `/signed`, the envelope contains at least one signature that verifies against the session wallet public key; timebounds exist with `maxTime` above 0, no later than the `txMaxTime` upper bound returned by `/authorize`, and still in the future (defence in depth on top of ledger rules). `/signed` stores the envelope's actual `maxTime` as the intent's `txMaxTime`. | Signer and timebounds |
| STL-022 | Network passphrase/network matches the session network. | Network |
| STL-023 | Only when all pass: write `TransactionVerification(VERIFIED_SUCCESS)`, `TransactionRecord(ORBITPAY_AI)`, status `SUCCESSFUL`. | No false success |
| STL-024 | Verification runs on `/submitted`, on polling `/verify` (bounded interval with backoff), and on a background job for `PENDING_VERIFICATION`/`VERIFICATION_REQUIRED` intents. | Reliability |

Horizon usage:
- Query transaction: `GET /transactions/{hash}` — confirm exact endpoint and response fields in Phase 4 from official docs (OD-006).
- Use server-side Horizon client with timeouts and modest retry on 5xx/429 (honour `Retry-After`). No unbounded pagination. Keep request volumes low.

## 9. Transaction History Sync (External Activity)

| ID | Rule |
|---|---|
| STL-025 | The backend syncs wallet activity from Horizon (payments/transactions affecting the address, bounded window and cursor per wallet) for display and CSV export. |
| STL-026 | Synced rows are labelled `EXTERNAL` unless linked to an existing `PaymentIntent` by hash. External rows are observed data and are not "verified by OrbitPay AI" payments. |
| STL-027 | Sync failures show an error/stale state with retry; no cached data is presented as current without a timestamp. |
| STL-028 | Pagination for history merges stored OrbitPay AI records and synced external records deterministically (sort by `occurredAt` desc, `txHash` tiebreaker). |

### 9.1 Phase 8 implementation note (2026-12-19)

- **STL-025 (bounded Horizon history):** implemented as live, bounded reads of the latest 200 account transactions from Stellar Testnet Horizon (`order=desc`, failed transactions included) with server-side envelope decoding (`envelope.ts`, classic and fee-bump transactions). No persistent cursor or background save is implemented; `POST /transactions/sync` and CSV export remain deferred.
- **STL-026 (external vs OrbitPay AI labels):** achieved by merging Horizon rows with existing `TransactionRecord` and `PaymentIntent` rows scoped to user + wallet + TESTNET. External rows are `EXTERNAL` with `orbitPayVerified: false`. Stored verified OrbitPay AI rows (verification outcome `VERIFIED_SUCCESS` and matching fields) are `ORBITPAY_AI` with `orbitPayVerified: true` and `SUCCESSFUL`; mismatches or unverified outcomes are never promoted to successful or OrbitPay-verified.
- **STL-027 (failures and stale data):** Horizon timeouts/errors return `503 NETWORK_UNAVAILABLE`; the page shows a retryable error state, never stale data as current, and displays `meta.horizonFetchedAt` on successful responses.
- **STL-028 (deterministic merge/pagination):** list merges Horizon rows, stored records and non-confirmed intents deterministically (newest first, txHash/operationIndex tiebreakers), applies filters and 20-per-page pagination server-side, and reports summary counts plus `meta.windowLimit`/`windowFilled`. Horizon and stored records above the latest validated ledger or pending intents remain `PENDING`; unverified records remain `UNVERIFIED`.
- **Assets:** XLM is always supported; USDC only when explicitly allowlisted and configured with a valid Testnet issuer. Unsupported or wrong-issuer assets are excluded and counted, not fabricated.
- **Explorer links:** transaction detail links use the Stellar Expert Testnet transaction URL returned by the backend, opened in a new tab with `rel="noopener noreferrer"`.

## 10. Network Errors and User-Facing Behaviour

| Condition | Detection | UX / Status |
|---|---|---|
| Recipient account does not exist | Account lookup fails | Inline error in Step 1; no signing |
| Insufficient balance | Balance check / `op_underfunded` | Warning before signing; failure after if state changed |
| USDC trustline missing on recipient (or sender) | Balance/account inspection | Explain missing USDC trustline; block before signing |
| Wrong Freighter network | `getNetwork()` mismatch | Blocking banner |
| `tx_bad_seq` | Broadcast hint; backend verifies Horizon | Broadcast rejection is not proof. Follow [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §10.1: verified ledger failure -> `FAILED`; absent after `txMaxTime + 60 s` on a validated ledger -> `EXPIRED`; otherwise verification continues. User starts a new review. |
| `tx_too_late` / expired | Broadcast hint; backend verifies Horizon | Follow [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §10.1. If included and failed on a validated ledger -> `FAILED`; if never included and the hash is absent after the actual `txMaxTime + 60 s` on a validated ledger -> `EXPIRED`. New review required. |
| Horizon timeout | Client timeout | `Pending verification` / retry same signed XDR |
| Horizon 5xx / 429 | Response code | Backoff and retry within limits; if persistent, `Pending verification` and retry later |
| Transaction failed on ledger (`tx_failed`) | Verify result codes | `Failed` with safe reason; no success |
| Not found after window | Verify timeout | `Verification required`; never success |

## 11. Explorer Links

- Build from network-specific explorer base URL + transaction hash; backend provides `explorerUrl` in API responses. Frontend opens in a new tab with `rel="noopener noreferrer"`.
- Exact explorer host/path format must be verified in Phase 4 (OD-006). If unverified, link is omitted rather than guessed.
- Phase 4.1 (2026-12-18) confirms the Testnet **account** explorer link format used on the wallet page: `https://stellar.expert/explorer/testnet/account/<address>`. The address is URI-encoded, and the link opens in a new tab with `rel="noopener noreferrer"`. Transaction hash links remain unverified and are omitted until OD-006 closes.

## 12. Configuration Verification Checklist (Phase 4)

- [x] Official Stellar docs confirm the Testnet Horizon URL (`https://horizon-testnet.stellar.org`) and network passphrase (`Test SDF Network ; September 2015`) — [Stellar Networks docs](https://developers.stellar.org/docs/networks), checked 2026-12-18. Mainnet values are reference-only and the frontend rejects them.
- [x] SDK `Networks` constants match configured values — `@stellar/stellar-sdk@17.5.0` `Networks.TESTNET` verified 2026-12-18.
- [ ] Testnet USDC issuer confirmed from official Circle/Stellar sources (record source URL, issuer, asset ID). **Open: OD-005.** `USDC_ASSET_ISSUER` and `VITE_STELLAR_USDC_ISSUER` are empty; no issuer is invented.
- [ ] Mainnet USDC issuer confirmed (record source URL) — note this does not enable Mainnet.
- [x] Testnet account explorer URL format confirmed on 2026-12-18 for the wallet page: `https://stellar.expert/explorer/testnet/account/<address>` (opened in a new tab with `rel="noopener noreferrer"`).
- [ ] Transaction explorer URL format confirmed with a real Testnet hash (OD-006).
- [ ] Fee retrieval endpoint and units confirmed (stroops vs XLM).
- [ ] Horizon Transaction object fields confirmed: `ledger`, `successful`, `source_account`, `envelope_xdr` and the latest-ledger source (`history_latest_ledger` or latest ledger endpoint).
- [ ] Transaction timebounds behavior confirmed (`TransactionBuilder.setTimeout` / `setTimebounds`, `tx_too_late`).
- [x] Freighter/Varial package version and connection/read API methods confirmed from official docs on 2026-12-18: `@stellar/varial-sdk@7.0.0` with `isConnected`, `isAllowed`, `requestAccess`, `getAddress`, `getNetwork` and `disconnect` ([Installation](https://docs.varialwallet.com/extension-varial-sdk/installation), [Connecting](https://docs.varialwallet.com/extension-varial-sdk/connecting), [Reading Data](https://docs.varialwallet.com/extension-varial-sdk/reading-data)).
- [ ] Signing-related API methods and return shapes confirmed at Phase 5 (`signMessage` SEP-53, `signTransaction`, `WatchWalletChanges`).

Unchecked items remain open decisions (OD-003 – OD-006) and block the dependent implementation.

### 12.1 Phase 4 Verification Record (2026-12-18)

- **Network:** Testnet Horizon and passphrase match official Stellar documentation and `@stellar/stellar-sdk@17.5.0` `Networks.TESTNET`. Runtime configuration rejects Mainnet, a wrong passphrase or a non-Testnet Horizon URL. Freighter's network is verified by both `network === "TESTNET"` and the official passphrase before any balance request.
- **Wallet SDK:** `@stellar/varial-sdk@7.0.0` is the official Freighter/Varial SDK. Existing `@stellar/freighter-api` remains at 6.0.1 without `disconnect()`. OrbitPay uses only read-only/connection methods; no private key, recovery phrase, wallet password or signing method is accessed in Phase 4.
- **Security override:** root `package.json` overrides `@stellar/varial-sdk`'s `semver` dependency to `7.8.6` for `GHSA-rfgr-cjwv-66j6`. `npm audit --audit-level=low` reports 0 vulnerabilities.
- **Live balance evidence:** a Friendbot-funded Testnet public address returned `10000.0000000` XLM from `Horizon.Server` on 2026-12-18, with USDC status `not_approved`. No secret key was generated, requested, stored or logged.
- **Test boundary:** a real browser Freighter/Varial extension was not available in the automated environment. Vitest mocks the SDK boundary; Playwright exercises the official `window.postMessage` protocol with a test double and mocks Horizon for deterministic browser states. A real extension connection remains manual evidence for a later verification step.
- **USDC blocker:** OD-005 is still open. `VITE_STELLAR_USDC_ISSUER` is empty; the UI shows a blocked USDC state and never invents an issuer or balance.
- **Phase 4.1 wallet UI (2026-12-18):** the Wallet page now shows a premium `My Wallet` layout with a navy XLM balance hero, refresh, live indicator, connected-account card, copy action, Stellar Expert Testnet account link, Freighter / Varial identification, XLM and USDC asset cards, and network/non-custodial security cards. Existing wallet flows, Testnet verification, USDC gating and routes are unchanged. No dependency or backend change. Checks after redesign: 62 Vitest tests, 22 Playwright tests, lint, typecheck, format:check and production build pass.

## 13. Stellar Requirements Register

| ID | Requirement | Phase | Test |
|---|---|---|---|
| STL-001 – STL-008 | Wallet/Freighter integration | 5 | TEST-WAL-01 – 03, TEST-SEC-13, TEST-SEC-14 |
| STL-009 – STL-012 | Account/fee/sequence reads | 4 | TEST-STL-01, 02 |
| STL-013 – STL-016 | Signing/broadcast rules | 7 | TEST-PAY-02, 03, TEST-PAY-07 |
| STL-017 – STL-024 | Verification | 8 | TEST-PAY-04, TEST-STL-03, 04 |
| STL-025 – STL-028 | History sync | 8 | TEST-TX-01 – 04 |
| STL-029 | No signing or secret access in backend; verified by code review and test | 4, 9 | TEST-SEC-01 |
