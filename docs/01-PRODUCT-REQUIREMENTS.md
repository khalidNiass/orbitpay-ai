# OrbitPay AI — Product Requirements Document (PRD)

| Field | Value |
|---|---|
| Document ID | ORBIT-DOC-01 |
| Version | 1.0.0 |
| Status | Approved documentation baseline (2026-12-16) |
| Related documents | [02-UI-UX-SPECIFICATION.md](./02-UI-UX-SPECIFICATION.md), [05-SYSTEM-ARCHITECTURE.md](./05-SYSTEM-ARCHITECTURE.md), [08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md), [11-DEVELOPMENT-ROADMAP.md](./11-DEVELOPMENT-ROADMAP.md) |

---

## 1. Purpose

This document defines the approved product scope and requirements for **OrbitPay AI**, an AI-powered Stellar payment assistant. It is the source of truth for product behaviour. Every other document references the requirement IDs defined here.

OrbitPay AI is **not implemented** at the time of this baseline. This document describes what must be built in later, separately authorized phases.

## 2. Product Summary

OrbitPay AI is a web application that lets individuals and businesses describe payments in natural language. The AI interprets the request and prepares a structured **payment intent**. The application validates the recipient, amount, asset, wallet balance, network, fees and transaction details. The user reviews the payment and explicitly authorizes it through **Freighter**. Freighter signs the transaction. The frontend broadcasts the signed transaction to Stellar. The backend independently verifies the on-chain outcome.

The AI assists with payment preparation and financial information. It **never** controls the user's wallet and **never** authorizes payments.

| Item | Decision |
|---|---|
| Product name | OrbitPay AI |
| Category | AI-powered Stellar payment assistant |
| Initial platform | Web application (desktop-first, responsive) |
| Initial network | Stellar Testnet |
| Production network | Stellar Mainnet, only after manual approval (see [13-DEPLOYMENT-GUIDE.md](./13-DEPLOYMENT-GUIDE.md)) |
| Target users | Individuals and businesses |
| Authentication | Stellar wallet connection only (signed challenge) |
| Payments supported | XLM (native) and USDC (approved network-specific asset) |
| Fiat conversion | Display/estimate only; no custody, no fiat settlement. Estimates must never change the payment amount, asset, fee or spending-limit accounting (UA-003). |
| MVP exclusions | Swaps, smart contracts, custodial wallets, autonomous payments, private-key storage |

### 2.1 Primary Objective

Provide a secure, user-controlled, AI-assisted payment experience on Stellar where every payment is explicitly reviewed, signed by the user and independently verified on a validated ledger.

---

## 3. Non-Negotiable Rules (NR-001 – NR-017)

These rules apply to every requirement, design and implementation task. A conflict with any rule must be reported, not silently resolved.

| ID | Rule |
|---|---|
| NR-001 | OrbitPay AI must never request, receive, store or expose wallet private keys, recovery phrases or wallet passwords. |
| NR-002 | The AI must never sign transactions. |
| NR-003 | The AI must never independently authorize or submit payments. |
| NR-004 | The backend must never sign transactions on behalf of users. |
| NR-005 | Freighter is responsible for user-controlled transaction signing. |
| NR-006 | Every payment requires a fresh review and explicit user approval. |
| NR-007 | Every successful payment must be independently verified on a validated Stellar ledger. |
| NR-008 | Never report an unverified transaction as successful. |
| NR-009 | AI-generated information is untrusted until validated. |
| NR-010 | AI output must follow strict structured schemas and server-side validation. |
| NR-011 | Only approved assets and verified network-specific asset identifiers may be used. |
| NR-012 | No custodial wallet functionality. |
| NR-013 | No autonomous payments. |
| NR-014 | No private-key storage. |
| NR-015 | No swaps or unnecessary smart contracts in the MVP. |
| NR-016 | No fake transaction hashes, balances, payment confirmations or demonstration claims presented as real. |
| NR-017 | Security claims must reflect actual implemented and verified controls. Never claim an audit has occurred unless evidence exists. |

---

## 4. Application Pages

### 4.1 Page Inventory

| # | Page | Route (proposed) | Primary requirement IDs |
|---|---|---|---|
| 1 | Landing / Welcome | `/` | PRD-001 – PRD-010 |
| 2 | Overview / Dashboard | `/dashboard` | PRD-011 – PRD-022 |
| 3 | AI Assistant | `/assistant` | PRD-023 – PRD-033 |
| 4 | Send Payment | `/send` | PRD-034 – PRD-048 |
| 5 | Transaction History | `/transactions` | PRD-049 – PRD-058 |
| 6 | Wallet Management | `/wallet` | PRD-059 – PRD-068 |
| 7 | Security & Spending Limits | `/security` | PRD-069 – PRD-080 |
| 8 | Settings | `/settings` | PRD-081 – PRD-091 |
| 9 | Help & Support | `/support` | PRD-092 – PRD-102 |

All authenticated routes require an active wallet session. Unauthenticated access redirects to the Landing page with a clear message.

---

## 5. Detailed Requirements by Area

### 5.1 Landing / Welcome Page

| ID | Requirement | Priority |
|---|---|---|
| PRD-001 | Show eyebrow "INTELLIGENT PAYMENTS ON STELLAR" and headline "Payments on Stellar, intelligently simplified." | Must |
| PRD-002 | Provide a large hero section with a premium dashboard illustration clearly labelled as illustrative; never show fabricated wallet balances, connected-wallet states or completed transactions. | Must |
| PRD-003 | Present three benefits under the heading "Designed around the way you pay.": simpler payment instructions, you stay in control, and built for individuals and businesses. | Must |
| PRD-004 | Present a "How it works" section under the heading "From payment instructions to verified transactions." with the intended four-step workflow: Describe, Review, Approve, Verify. State through one concise early-preview disclosure that these steps describe the intended product workflow, not current functionality. | Must |
| PRD-005 | Present security and user-control messaging under the heading "Your wallet. Your decisions." with non-custodial design, wallet-controlled transaction approval, no private-key or recovery-phrase collection, and the disclosure that security features are subject to implementation and verification with no independent security audit claimed. | Must |
| PRD-006 | Keep the early-product-preview status visible as "Early product preview · Stellar Testnet". Do not describe OrbitPay AI as a fully operational payment platform or imply that wallet connections, payment preparation, signing, submission or ledger verification currently work. | Must |
| PRD-007 | Do not show an FAQ on the landing page. FAQ content remains part of the Help and Support area (PRD-092). | Must |
| PRD-008 | Provide a final CTA under the heading "A smarter payment experience starts here." with "Explore OrbitPay AI" and "Back to top", and a clean footer with product links (How it works, Benefits, Security), Help and Support, and the early-preview status. | Must |
| PRD-009 | Primary landing CTAs read "Explore OrbitPay AI" and open a working preview destination. The header "Connect Wallet" action opens the existing explanatory preview dialog. Do not show unfinished Privacy or Terms links until those pages exist. | Must |
| PRD-010 | Do not show pricing plans on the landing page. Pricing details remain open under OD-010 for a future content update. Do not advertise unimplemented capabilities or unsupported security guarantees. | Must |
| PRD-010A | Initial theme follows the visitor's device preference (`prefers-color-scheme`); a manual toggle is available. | Should |

### 5.2 Overview / Dashboard

| ID | Requirement | Priority |
|---|---|---|
| PRD-011 | Show a personalized welcome (wallet short address or user label). | Must |
| PRD-012 | Show the connected wallet address with copy control. | Must |
| PRD-013 | Show current network status (network name, reachability, last checked time). | Must |
| PRD-014 | Show XLM balance as the primary balance. | Must |
| PRD-015 | Show USDC balance separately. | Must |
| PRD-016 | Provide actions: Send Payment, Ask AI, Receive Payment, View Transactions, Manage Wallet. | Must |
| PRD-017 | Provide an AI prompt panel that links to the AI Assistant with the prompt prefilled. | Must |
| PRD-018 | Show the latest five transactions. | Must |
| PRD-019 | Show the receive address and QR code. | Must |
| PRD-020 | Clearly distinguish OrbitPay AI transactions from external wallet transactions. | Must |
| PRD-021 | Never invent balances or combined fiat valuations. Show a fiat estimate only when a verified rate is available, and label it as an estimate. An estimate is display-only and never changes a payment amount (UA-003). | Must |
| PRD-022 | If balance data is unavailable, show an explicit error/stale state, not a zero or placeholder balance. | Must |

### 5.3 AI Assistant

| ID | Requirement | Priority |
|---|---|---|
| PRD-023 | Provide a conversational AI interface with text input only in the MVP. | Must |
| PRD-024 | Show expandable structured payment cards (payment intent draft) in the chat. | Must |
| PRD-025 | Provide suggested starter prompts. | Must |
| PRD-026 | Ask clarification questions when payment information is incomplete or invalid. | Must |
| PRD-027 | Save conversation history per user. | Must |
| PRD-028 | Provide an option to disable conversation saving; when disabled, conversations are not persisted. | Must |
| PRD-029 | Allow deleting individual conversations and clearing all history. Deletion removes the conversation from active application storage promptly; backup copies may remain for the backup retention period (approved policy UA-002 in [15-TECHNICAL-DECISIONS.md](./15-TECHNICAL-DECISIONS.md); the specific period is shown only after it is verified under OD-008). Deleting a conversation never deletes an on-chain transaction or payment record. | Must |
| PRD-030 | Support multiple languages; initial release is English only. Additional languages are an open decision (OD-011). | Must |
| PRD-031 | Provide read-only wallet information tools to the AI (balances, address, network, contacts lookup). | Must |
| PRD-032 | Provide a payment-draft preparation tool that produces a validated payment intent; it cannot submit or sign. | Must |
| PRD-033 | AI can read saved contacts (names and addresses) but cannot create, modify or delete them. | Must |

### 5.4 Send Payment

| ID | Requirement | Priority |
|---|---|---|
| PRD-034 | Accept a manual Stellar wallet address as recipient. Validate address format (StrKey, existing account check where available). | Must |
| PRD-035 | Accept a saved contact as recipient. | Must |
| PRD-036 | Support XLM and USDC only, from the approved asset allowlist (see [10-STELLAR-INTEGRATION.md](./10-STELLAR-INTEGRATION.md)). | Must |
| PRD-037 | Accept numeric amount entry with strict decimal validation and asset-specific precision. | Must |
| PRD-038 | Show a reliable estimated fiat conversion when a verified rate is available; otherwise state that it is unavailable. The estimate is display-only and never changes the payment amount, asset, fee or spending-limit accounting (UA-003). | Should |
| PRD-039 | Show live Stellar network fee information (base fee, fee for the prepared transaction). | Must |
| PRD-040 | Support an optional transaction memo with length limits. | Must |
| PRD-041 | Provide a dedicated payment review screen before signing. | Must |
| PRD-042 | Request signing through Freighter only. | Must |
| PRD-043 | Submit the signed transaction from the frontend to Stellar. | Must |
| PRD-044 | Independently verify the transaction through the backend on a validated ledger. | Must |
| PRD-045 | Show detailed success, failure and pending states. Pending verification is not success. | Must |
| PRD-046 | Repeating a payment always requires a fresh review and approval. No one-click re-send. | Must |
| PRD-047 | Clearly distinguish the Stellar network fee from any future OrbitPay AI service fee. MVP service fee is zero. | Must |
| PRD-048 | Handle user rejection in Freighter as "Rejected by user" without an error alert implying system failure. | Must |

### 5.5 Transaction History

| ID | Requirement | Priority |
|---|---|---|
| PRD-049 | List all connected-wallet activity, including payments made outside OrbitPay AI. | Must |
| PRD-050 | Identify each entry as OrbitPay AI or external. | Must |
| PRD-051 | Provide date range filters. | Must |
| PRD-052 | Provide asset filters (XLM, USDC, other detected assets). | Must |
| PRD-053 | Provide status filters. | Must |
| PRD-054 | Provide source filters (OrbitPay AI / external, inbound / outbound). | Must |
| PRD-055 | Search by transaction hash, address, recipient and memo. | Must |
| PRD-056 | Provide a transaction details view with verification state, ledger, fee, memo, asset and explorer link. | Must |
| PRD-057 | Provide pagination. | Must |
| PRD-058 | Provide CSV export of the filtered result set. | Must |
| PRD-058A | Link each verified transaction to the matching Stellar Explorer page. | Must |

### 5.6 Wallet Management

| ID | Requirement | Priority |
|---|---|---|
| PRD-059 | Support one active Stellar wallet at a time. | Must |
| PRD-060 | Freighter is the first supported wallet. Additional compatible wallets are future scope. | Must |
| PRD-061 | Show XLM and USDC balances. | Must |
| PRD-062 | List other detected assets separately. | Must |
| PRD-063 | Show receive address with copy and QR code. | Must |
| PRD-064 | Provide saved contact management (create, edit, delete, mark trusted). | Must |
| PRD-065 | Show network status and the active network name. | Must |
| PRD-066 | Provide reconnect and disconnect controls. | Must |
| PRD-067 | Never request private keys, recovery phrases or wallet passwords. | Must |
| PRD-068 | Warn when Freighter is on a different network than the application. | Must |

### 5.7 Security & Spending Limits

| ID | Requirement | Priority |
|---|---|---|
| PRD-069 | Provide a mandatory maximum per-transaction amount setting. | Must |
| PRD-070 | Provide a mandatory daily spending limit. | Must |
| PRD-071 | Show a warning as the daily limit is approached (configurable threshold, default 80%). | Must |
| PRD-072 | Provide trusted contacts. | Must |
| PRD-073 | Show a warning when paying a new (non-trusted) recipient. | Must |
| PRD-074 | Show an unusual amount warning (for example, far above the user's recent average). | Should |
| PRD-075 | Show an insufficient balance warning before signing. | Must |
| PRD-076 | Show a wrong-network warning. | Must |
| PRD-077 | Show a suspicious payment warning (for example, address mismatch between contact name and address). | Should |
| PRD-078 | Enforce session expiry after 7 days and provide a secure session handling policy. | Must |
| PRD-079 | Provide manual disconnect that revokes the session immediately. | Must |
| PRD-080 | Provide a security activity log. State clearly that application limits govern OrbitPay AI flows only and cannot restrict transactions made directly in the user's wallet. | Must |

### 5.8 Settings

| ID | Requirement | Priority |
|---|---|---|
| PRD-081 | Light theme. | Must |
| PRD-082 | Dark theme. | Must |
| PRD-083 | System-default theme. | Must |
| PRD-084 | Language selection (English initially). | Must |
| PRD-085 | Preferred fiat currency selection (available list depends on OD-012). | Must |
| PRD-086 | Configurable notifications. | Must |
| PRD-087 | Conversation privacy setting (saving on/off). | Must |
| PRD-088 | Optional analytics toggle; analytics are off unless the user opts in. | Must |
| PRD-089 | Wallet information, reconnect and disconnect controls. | Must |
| PRD-090 | Session management (view and revoke sessions). | Must |
| PRD-091 | Delete OrbitPay AI account/data, with an explanation of records that may be retained for security or legal reasons. | Must |

### 5.9 Help & Support

| ID | Requirement | Priority |
|---|---|---|
| PRD-092 | FAQ. | Must |
| PRD-093 | Searchable help articles. | Must |
| PRD-094 | Beginner and advanced guides. | Must |
| PRD-095 | Contact support. | Must |
| PRD-096 | In-app support tickets. | Must |
| PRD-097 | Ticket status tracking. | Must |
| PRD-098 | Live service status. | Must |
| PRD-099 | Feedback and bug reports. | Must |
| PRD-100 | AI help assistant. | Should |
| PRD-101 | Escalation to human support. | Must |
| PRD-102 | Support must never request private keys, recovery phrases or wallet passwords. | Must |

---

## 6. End-to-End User Journeys (Acceptance Scenarios)

### 6.0 The 12-Step Payment Lifecycle

This is the single canonical definition of the 12-step payment lifecycle. The landing page presents the currently approved four-step workflow (Describe, Review, Approve, Verify) as a simplified view of this lifecycle; PRD-004 and [02-UI-UX-SPECIFICATION.md](./02-UI-UX-SPECIFICATION.md) §3 describe that four-step workflow. [16-HACKATHON-SUBMISSION.md](./16-HACKATHON-SUBMISSION.md) §6 refers to this full lifecycle. It matches the flows in [05-SYSTEM-ARCHITECTURE.md](./05-SYSTEM-ARCHITECTURE.md) §4 and the payment states in [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §10.

1. **Describe the payment.** The user writes a natural-language request in the AI Assistant or opens Send Payment and enters the details manually.
2. **Prepare a draft.** The AI returns a schema-validated draft, or the manual form is validated. The AI never signs, approves or submits.
3. **Create the intent.** When the user opens the review, the backend re-validates all fields and creates a `PaymentIntent` in `PREPARED` with warnings. No spending-limit amount is reserved yet.
4. **Start authorization.** The user selects "Approve in Freighter". The backend re-checks limits and balance, atomically reserves `amount + fee buffer` in `SpendingUsage`, moves the intent to `AWAITING_APPROVAL`, and returns the fee, sequence, network passphrase, authorization expiry and the transaction time limit.
5. **Build the unsigned transaction.** The frontend builds one payment operation with the reviewed recipient, asset, amount, memo, fee and timebounds. The timebounds end at the returned transaction time limit (no later than the authorization expiry). The backend never builds or signs for the user.
6. **Review.** The review screen shows recipient, amount, asset, network fee, service fee (0 in MVP), memo, limits and warnings. Every payment, including repeats and AI-prefilled payments, needs this step.
7. **Sign in Freighter.** Freighter shows the transaction and the user approves or rejects it. Rejection ends the flow with `REJECTED_BY_USER` and releases the reservation; nothing is broadcast.
8. **Register the signed XDR.** The frontend sends the signed XDR to the backend. The backend decodes it (without signing) and checks source, destination, asset code and issuer, amount, memo, fee bound, network, timebounds and that a valid signature from the session wallet key exists. It stores the transaction hash and moves the intent to `SIGNED`.
9. **Broadcast.** The frontend broadcasts the signed XDR to Stellar Horizon and tells the backend (`/submitted`). The intent moves to `SUBMITTED` and then `PENDING_VERIFICATION`. The broadcast response is a hint only.
10. **Independent verification.** The backend fetches the transaction from Horizon and checks the hash, inclusion in a validated closed ledger, `successful = true`, source account, exactly one matching payment operation (destination, asset code and issuer, amount), memo and network.
11. **Record success.** Only when all checks pass does the backend store `TransactionVerification(VERIFIED_SUCCESS)`, commit the reservation, create the `TransactionRecord` and move the intent to `SUCCESSFUL`. The UI then shows success, the real transaction hash and an explorer link.
12. **Resolve other outcomes.** A ledger failure, network rejection, expiry or timeout ends in `FAILED`, `EXPIRED` or `VERIFICATION_REQUIRED` as defined in [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) §10.1. An unverified transaction is never shown as successful. The reservation is released only under the rules in §10.1, so it cannot be released while the signed transaction can still confirm.

### J-01 First connection and authentication
1. Visitor opens `/`, selects "Connect Wallet".
2. Freighter is detected and the user approves access to the public key.
3. Frontend requests a one-time challenge from the backend.
4. User signs the challenge in Freighter (no transaction, no fee).
5. Backend verifies the signature, creates or loads the account for that wallet address and network, and issues a 7-day session.
6. User lands on the Dashboard with real balances and network status.

**Acceptance:** No private key or recovery phrase is requested. A reused or expired challenge is rejected. A Testnet and Mainnet address produce separate accounts.

### J-02 Natural-language payment
1. User types "Send 25 USDC to Alice".
2. AI resolves "Alice" from saved contacts (read-only) and returns a structured payment intent draft.
3. Application validates the intent and shows an expandable payment card.
4. User opens the Send Payment review with the values prefilled.
5. Spending limits and warnings are evaluated.
6. User reviews totals, fee and memo, then selects "Approve in Freighter".
7. Freighter shows the transaction; the user signs.
8. Frontend submits the signed XDR to Stellar.
9. Backend verifies the transaction on a validated ledger and stores the verified outcome.
10. UI shows "Successful" with the real transaction hash and explorer link.

**Acceptance:** The transaction hash in the UI is real and verifiable on Testnet. A submission that is accepted but not yet verified shows "Pending verification", not "Successful".

### J-03 Ambiguous request
1. User types "Send 20 to Bob".
2. Bob is not in contacts, or the asset is not stated.
3. AI asks a specific clarification question and returns status `Awaiting clarification`.
4. No transaction can be prepared until the missing fields are supplied.

### J-04 Rejection in Freighter
1. User selects "Approve in Freighter" and rejects the request.
2. Payment status becomes `Rejected by user`.
3. No transaction is submitted. Spending limit usage is released.

### J-05 Limit exceeded
1. User prepares a payment above the per-transaction limit or the remaining daily limit.
2. The backend rejects the authorization request with a typed error.
3. The UI shows the specific limit and the remaining allowance.

### J-06 Disconnect
1. User selects Disconnect.
2. Frontend forgets wallet state; backend revokes the session immediately.
3. Protected routes redirect to Landing. No further API call succeeds with the old token.

---

## 7. Out of Scope for MVP

- Swaps, DEX trading, path payments, liquidity pools.
- Smart contracts / Soroban functionality.
- Custodial wallets, fiat on/off-ramps, card payments.
- Bank transfers or fiat settlement.
- Multiple simultaneous active wallets per session.
- Wallets other than Freighter.
- Voice or image input to the AI.
- Autonomous or scheduled payments.
- Organisation/team accounts (single wallet = single account).

---

## 8. Open Product Decisions

See the open-decisions register (`OD-001` – `OD-012`) in [15-TECHNICAL-DECISIONS.md](./15-TECHNICAL-DECISIONS.md#4-open-decisions-register). Pricing plan details (OD-010), additional languages (OD-011) and preferred fiat currencies (OD-012) are product-level open decisions.

---

## 9. Requirement Traceability Matrix

This is the master traceability matrix. Detailed test cases live in [12-TESTING-AND-QA.md](./12-TESTING-AND-QA.md); phase assignments refer to [11-DEVELOPMENT-ROADMAP.md](./11-DEVELOPMENT-ROADMAP.md).

| Req ID | Short description | Documentation reference | Phase | Test ID | Acceptance evidence |
|---|---|---|---|---|---|
| PRD-001 | Landing eyebrow and headline | [02-UI-UX-SPECIFICATION.md](./02-UI-UX-SPECIFICATION.md) §3 | 2 | TEST-UI-01 | Playwright landing assertion + screenshot |
| PRD-002 | Illustrative hero dashboard preview | 02 §3 | 2 | TEST-UI-01 | Screenshot; reduced-motion check; no fabricated data assertion |
| PRD-003 | Three benefits section | 02 §3 | 2 | TEST-UI-01 | Playwright content assertion + screenshot |
| PRD-004 | "How it works" presents the intended four-step workflow with early-preview disclosure | 02 §3 | 2 | TEST-UI-02 | Content assertion: four approved steps present with disclosure |
| PRD-005 | Security messaging and no-audit-claim disclosure | 02 §3; [08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md) | 2 | TEST-UI-02 | Content review checklist |
| PRD-006 | Early-product-preview status and no unsupported functionality claims | 02 §3 | 2 | TEST-UI-01 | Content assertion |
| PRD-007 | No landing FAQ | 02 §3 | 2 | TEST-UI-01 | Content assertion (no FAQ section) |
| PRD-008 | Final CTA and footer navigation without unfinished legal links | 02 §3 | 2 | TEST-UI-01 | Playwright link check |
| PRD-009 | Primary CTA "Explore OrbitPay AI"; header Connect Wallet opens explanatory preview dialog | 02 §3 | 2 | TEST-UI-01 | Playwright assertion |
| PRD-010 | No landing pricing; OD-010 remains open | 02 §3 | 2 | TEST-UI-01 | Content assertion (no pricing section) |
| PRD-010A | Initial theme follows device preference; manual toggle available | 02 §3; [03-DESIGN-SYSTEM.md](./03-DESIGN-SYSTEM.md) §2.3 | 2 | TEST-UI-01 | Playwright color-scheme emulation + screenshot |
| PRD-011 – PRD-022 | Dashboard | 02 §4 | 2, 5, 8 | TEST-UI-03, TEST-FX-01 | Playwright dashboard test; screenshot with real Testnet data |
| PRD-023 – PRD-033 | AI Assistant | [09-AI-ASSISTANT-SPECIFICATION.md](./09-AI-ASSISTANT-SPECIFICATION.md) | 6 | TEST-AI-01 – TEST-AI-07 | API test output; UI screenshot |
| PRD-034 – PRD-048 | Send Payment | 02 §6; 09; [10-STELLAR-INTEGRATION.md](./10-STELLAR-INTEGRATION.md) | 7 | TEST-PAY-01 – TEST-PAY-07; TEST-FX-01 (PRD-038) | Real Testnet tx hash; timebounds and fiat-unavailable test output |
| PRD-049 – PRD-058A | Transaction History | 02 §7; [07-API-SPECIFICATION.md](./07-API-SPECIFICATION.md) | 8 | TEST-TX-01 – TEST-TX-04 | Test output; real tx data |
| PRD-059 – PRD-068 | Wallet Management | 02 §8; 10 | 5 | TEST-WAL-01 – TEST-WAL-03 | Screenshot; integration test |
| PRD-069 – PRD-080 | Security & Limits | 08 §6; [06-DATABASE-DESIGN.md](./06-DATABASE-DESIGN.md) §3.7–3.8 | 7 | TEST-SEC-01 – TEST-SEC-04, TEST-SEC-07 – TEST-SEC-11, TEST-SEC-13, TEST-SEC-16 | API test output; concurrency and expiry logs |
| PRD-081 – PRD-091 | Settings | 02 §10 | 2, 5, 7 | TEST-UI-04, TEST-FX-01 | Screenshot; preference persistence test |
| PRD-092 – PRD-102 | Help & Support | 02 §11; 07 | 8 | TEST-SUP-01 | API test output |
| NR-001 – NR-017 | Non-negotiable rules | 08 §2; [AGENTS.md](../AGENTS.md) | All | TEST-SEC-00 | Security review checklist |
| SEC-001 – SEC-020 | Security controls | 08 | 3, 5, 7 | TEST-SEC-00 – TEST-SEC-16; TEST-DEP-01; TEST-DEP-02 | Security test report |
| AI-001 – AI-010 | AI contracts | 09 | 6 | TEST-AI-01 – TEST-AI-07 | Schema validation tests |
| STL-001 – STL-008 | Wallet/Freighter integration | 10 §4; [10-STELLAR-INTEGRATION.md](./10-STELLAR-INTEGRATION.md) | 5 | TEST-WAL-01 – TEST-WAL-03, TEST-SEC-13, TEST-SEC-14 | Adapter tests; real Freighter evidence |
| STL-009 – STL-016 | Account reads, transaction construction, signing and broadcast | 10 §5–§7 | 4, 7 | TEST-STL-01, TEST-STL-02, TEST-PAY-02, TEST-PAY-03, TEST-PAY-07 | Live read output; real Testnet tx hash |
| STL-017 – STL-024 | Authoritative verification | 10 §8 | 8 | TEST-PAY-04, TEST-STL-03, TEST-STL-04 | Verification row with real Testnet hash |
| STL-025 – STL-028 | External history sync | 10 §9 | 8 | TEST-TX-01 – TEST-TX-04 | Sync output; CSV sample |
| STL-029 | No signing or secret access in backend | 10 §13 | 4, 9 | TEST-SEC-01 | Code review and security test |
| API-001 – API-021 | API contract | 07 | 3 | TEST-API-01 – TEST-API-10, TEST-SUP-01, TEST-FX-01 | CI test output; OpenAPI diff |
| DB-001 – DB-014 | Data model | 06 | 3 | TEST-DB-01 – TEST-DB-03 | Prisma migration check |
| QAP-001 – QAP-010 | QA policy | 12 §1 | 9 | — | CI report, coverage report |
| DEP-001 – DEP-008 | Deployment | 13 | 10 | TEST-DEP-01, TEST-DEP-02 | Health check output; deploy log |

> Every PRD requirement in §5 has an entry in this matrix. Test IDs are defined in [12-TESTING-AND-QA.md](./12-TESTING-AND-QA.md). Requirement IDs from other documents (UI, DS, TR, ARCH, DB, API, SEC, AI, STL, DEP, NR) are traced in their own documents and linked here by range.

---

## 10. Acceptance Criteria for the Product Baseline

1. Every page in §4.1 exists and behaves as specified in [02-UI-UX-SPECIFICATION.md](./02-UI-UX-SPECIFICATION.md).
2. Every payment path ends in either a ledger-verified success or an explicit non-success state.
3. No code path requests, stores or logs private keys, recovery phrases or wallet passwords.
4. Only Freighter can produce a signature; the backend has no signing code.
5. All records are scoped by authenticated wallet address and network.
6. Testnet and Mainnet configurations, credentials and databases are separated.

## 11. Document History

| Version | Date | Note |
|---|---|---|
| 1.0.0 | 2026-12-16 | Initial documentation baseline (draft; pending user approval). |
