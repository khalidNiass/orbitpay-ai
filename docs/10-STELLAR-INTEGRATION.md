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
| Horizon URL | `https://horizon-testnet.stellar.org` | `https://horizon.stellar.org` | Reference values; confirm against official Stellar docs at Phase 4 and record (OD-006) |
| Network passphrase | `Test SDF Network ; September 2015` | `Public Global Stellar Network ; September 2015` | Reference values; confirm with `@stellar/stellar-sdk` `Networks` constants at Phase 4 |
| Explorer base URL | `https://stellar.expert/explorer/testnet` | `https://stellar.expert/explorer/public` | Proposed; confirm in Phase 4 (OD-006) |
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
| STL-001 | Wallet adapter interface abstracts Freighter. The method names below are **provisional adapter interface names** until verified at Phase 5 (OD-004): `isAvailable()`, `getPublicKey()`, `getNetwork()`, `signMessage(message)`, `signTransaction(xdr, opts)`, `watchWalletChanges(callback)`. Current official Freighter docs list `requestAccess`, `getAddress`, `getNetwork`, `signMessage` (SEP-53), `signTransaction`, and `WatchWalletChanges`. Confirm package versions and return shapes before coding; do not assume the adapter names equal the official method names. |
| STL-002 | Freighter access is never automatic; public key read follows the user's click/approval in Freighter. |
| STL-003 | Wallet network must match the app's configured network before preparing a payment. Mismatch shows a blocking warning. |
| STL-004 | Signing request uses Freighter's transaction signing API with the correct network passphrase; the XDR shown by Freighter must be the same XDR registered with the backend. |
| STL-005 | A user rejection returns a typed "rejected" result; it is not an error toast and no transaction is broadcast. |
| STL-006 | Wallet adapter code must never call any secret-exporting function. |
| STL-007 | Exact Freighter npm packages and API versions are open (OD-003) and official integration methods are open (OD-004). Verify from official Freighter documentation at Phase 5 before coding. |
| STL-008 | `signMessage` is used only for authentication and re-authentication challenges. Freighter signs messages per **SEP-53**: the signature covers `SHA-256("Stellar Signed Message:\n" || UTF-8(message))`. The server verifies that hash with the challenge public key and requires a base64-decoded 64-byte Ed25519 signature. Exact Freighter response fields and encoding are confirmed at Phase 5 (OD-004); see [08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md) §4.2. |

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

## 12. Configuration Verification Checklist (Phase 4)

- [ ] Official Stellar docs confirm Horizon URLs and network passphrases; record source URLs and date.
- [ ] SDK `Networks` constants match configured values.
- [ ] Testnet USDC issuer confirmed from official Circle/Stellar sources (record source URL, issuer, asset ID).
- [ ] Mainnet USDC issuer confirmed (record source URL) — note this does not enable Mainnet.
- [ ] Explorer URL format confirmed with a real Testnet hash.
- [ ] Fee retrieval endpoint and units confirmed (stroops vs XLM).
- [ ] Horizon Transaction object fields confirmed: `ledger`, `successful`, `source_account`, `envelope_xdr` and the latest-ledger source (`history_latest_ledger` or latest ledger endpoint).
- [ ] Transaction timebounds behavior confirmed (`TransactionBuilder.setTimeout` / `setTimebounds`, `tx_too_late`).
- [ ] Freighter package versions and current API methods confirmed from official docs (`requestAccess`, `getAddress`, `getNetwork`, `signMessage` SEP-53, `signTransaction`, `WatchWalletChanges`).

Unchecked items remain open decisions (OD-003 – OD-006) and block the dependent implementation.

## 13. Stellar Requirements Register

| ID | Requirement | Phase | Test |
|---|---|---|---|
| STL-001 – STL-008 | Wallet/Freighter integration | 5 | TEST-WAL-01 – 03, TEST-SEC-13, TEST-SEC-14 |
| STL-009 – STL-012 | Account/fee/sequence reads | 4 | TEST-STL-01, 02 |
| STL-013 – STL-016 | Signing/broadcast rules | 7 | TEST-PAY-02, 03, TEST-PAY-07 |
| STL-017 – STL-024 | Verification | 8 | TEST-PAY-04, TEST-STL-03, 04 |
| STL-025 – STL-028 | History sync | 8 | TEST-TX-01 – 04 |
| STL-029 | No signing or secret access in backend; verified by code review and test | 4, 9 | TEST-SEC-01 |
