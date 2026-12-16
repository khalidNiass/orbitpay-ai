# OrbitPay AI — UI/UX Specification

| Field | Value |
|---|---|
| Document ID | ORBIT-DOC-02 |
| Version | 1.0.0 |
| Status | Approved documentation baseline (2026-12-16) |
| Related documents | [01-PRODUCT-REQUIREMENTS.md](./01-PRODUCT-REQUIREMENTS.md), [03-DESIGN-SYSTEM.md](./03-DESIGN-SYSTEM.md), [04-TECHNOLOGY-STACK.md](./04-TECHNOLOGY-STACK.md), [09-AI-ASSISTANT-SPECIFICATION.md](./09-AI-ASSISTANT-SPECIFICATION.md) |

## 1. Scope

This document defines the information architecture, page layouts, interaction rules and states of the OrbitPay AI web application. Visual tokens (colour, type, spacing, components) are defined in [03-DESIGN-SYSTEM.md](./03-DESIGN-SYSTEM.md). Requirement IDs (`PRD-*`, `UI-*`) trace to [01-PRODUCT-REQUIREMENTS.md](./01-PRODUCT-REQUIREMENTS.md).

## 2. Global Layout and Navigation

| ID | Requirement |
|---|---|
| UI-001 | Desktop (≥ 1024 px): fixed sidebar navigation on the left and a top header with network badge, wallet chip, theme toggle and account menu. |
| UI-002 | Mobile (< 1024 px): top header with menu button; navigation opens in a side drawer. |
| UI-003 | Authenticated navigation items: Overview, AI Assistant, Send Payment, Transactions, Wallet, Security, Settings, Help. |
| UI-004 | The active route is visually and programmatically marked (`aria-current="page"`). |
| UI-005 | Unauthenticated users can see only the Landing page, Help public articles and the Connect Wallet flow. |
| UI-006 | Every page has one `<h1>` and a logical heading order. |
| UI-007 | Network badge always shows `TESTNET` or `MAINNET`; a wrong-network state shows a warning banner. If the network inside Freighter changes, the app blocks payment preparation and shows a blocking warning until it matches. |
| UI-008 | No horizontal overflow at 320 px width. |
| UI-009 | All interactive controls are reachable and operable by keyboard with visible focus. |
| UI-010 | Motion respects `prefers-reduced-motion: reduce`. |

### 2.1 Global States

- **Loading:** skeleton layouts for cards and lists; never a spinner-only full page for more than 300 ms.
- **Empty:** icon, one-sentence explanation, one primary action.
- **Error:** what failed, a short reason in plain language, and a retry action. Never show a fabricated value.
- **Offline / network unavailable:** persistent banner; read-only cached data (if any) is labelled "Last updated …".
- **Wallet not connected / locked:** prompt to open Freighter; no signing attempt.
- **Wallet account changed in Freighter:** the app clears local session data, calls logout, and returns to the Landing page with the message "Your wallet account changed. Connect again."
- **Sign-out not confirmed by the server:** show "Signed out on this device. We could not confirm the server session ended. It expires on <date>. Retry sign out." Never say the server session ended when the request failed.

## 3. Landing / Welcome Page (`/`)

Sections in order (PRD-001 – PRD-010A):

1. **Header** — logo, anchor links (Features, How it works, Security, Stellar, Pricing, FAQ), theme toggle, "Connect Wallet" button.
2. **Hero** — H1 "The smarter way to send payments on Stellar"; supporting text; primary CTA "Connect Wallet"; secondary CTA "See how it works". Animated illustration (SVG/CSS, lightweight) showing: describe → validate → review → sign in Freighter → verify on Stellar. Illustration pauses when off-screen and is static under reduced motion.
3. **Features** — natural-language payments, explicit approval, ledger verification, spending limits, transaction history, multi-language support (marked "English first").
4. **How it works** — a short summary of the 12-step payment lifecycle defined in [01-PRODUCT-REQUIREMENTS.md](./01-PRODUCT-REQUIREMENTS.md) §6.0, including the statement that OrbitPay AI never signs or holds funds.
5. **Security and user control** — states only controls that are planned for MVP: wallet-only auth, Freighter signing, no key storage, spend limits, 7-day sessions. No audit claims.
6. **Stellar** — short explanation of accounts, XLM, USDC and ledger confirmation.
7. **Pricing** — three placeholder plan cards (Free, Plus, Business) with "TBD" price labels and a note: "Pricing is not final. No payment is collected in the MVP." (OD-010).
8. **FAQ** — collapsible list, at least 8 questions.
9. **Final CTA** — "Get Started" → Connect Wallet.
10. **Footer** — product links, docs/help links, legal links, network notice.

**Connect Wallet interaction:**
- If Freighter is absent: explain how to install it and link to the official source; do not offer any alternative that asks for a secret key.
- If Freighter is locked: show "Unlock Freighter and try again".
- If Freighter is on the wrong network: show a non-dismissable warning until corrected or acknowledged.
- After public-key read: show the challenge-signing step ("Sign the message in Freighter. This is free and does not move funds.").

## 4. Overview / Dashboard (`/dashboard`)

Requirement refs: PRD-011 – PRD-022.

| ID | Requirement |
|---|---|
| UI-011 | Greeting with short wallet address (`GABC…WXYZ`); small label "Wallet session active". |
| UI-012 | Balance cards: **XLM primary** (largest card), **USDC separate** card. A fiat estimate appears only when a verified rate exists and is labelled "≈ estimate". The estimate is display-only and never changes payment amounts (UA-003). |
| UI-013 | Quick action row: Send Payment, Ask AI, Receive Payment, View Transactions, Manage Wallet. |
| UI-014 | AI prompt panel: textarea with example placeholder ("Send 10 XLM to Alice"), submit opens AI Assistant with the prompt. |
| UI-015 | Receive panel: full address, copy button with "Copied" confirmation, QR code generated locally, download/PNG optional. |
| UI-016 | Latest 5 transactions table with source badge (OrbitPay AI / External), direction, asset, amount, counterparty, status, date and link to details. "View all" links to `/transactions`. |
| UI-017 | Network status card: network name, horizon reachability, last refreshed time. |
| UI-018 | Missing or failed balance fetch shows an error card with retry; never a zero or invented balance. |

## 5. AI Assistant (`/assistant`)

Requirement refs: PRD-023 – PRD-033; detailed behaviour in [09-AI-ASSISTANT-SPECIFICATION.md](./09-AI-ASSISTANT-SPECIFICATION.md).

| ID | Requirement |
|---|---|
| UI-019 | Two-pane layout on desktop: conversation list (left) and chat (right); single pane with drawer on mobile. |
| UI-020 | Chat input is text only; Enter sends, Shift+Enter adds a newline; input has a character limit (2,000). |
| UI-021 | Suggested prompt chips shown on an empty conversation. |
| UI-022 | Payment intent cards are collapsible; collapsed shows recipient, amount, asset; expanded shows all fields, warnings and a "Review payment" button that opens `/send` prefilled. |
| UI-023 | Clarification messages render as a normal assistant message and the card stays in `Awaiting clarification`. |
| UI-024 | Missing asset, recipient or amount is highlighted on the card as "Needs information". |
| UI-025 | Conversation list supports rename (optional), delete, and "Clear all". The confirmation dialog states: "This conversation is removed from active storage. On-chain transactions and payment records are not deleted. Backup copies may remain until the backup retention period ends." (This wording follows the approved deletion policy UA-002 in [15-TECHNICAL-DECISIONS.md](./15-TECHNICAL-DECISIONS.md). Do not show a specific backup retention period until it is verified under OD-008.) |
| UI-026 | When conversation saving is off, a banner says "Saving is off. This chat is not stored." and the conversation list is disabled. |
| UI-027 | Assistant messages are labelled "AI — verify before paying". AI text is never rendered as trusted HTML. |
| UI-028 | Typing/streaming indicator while the assistant responds; errors show a retry and a plain-language message. |
| UI-029 | The assistant cannot perform actions beyond draft preparation; the card's button navigates to Send Payment and never triggers signing. |

## 6. Send Payment (`/send`)

Requirement refs: PRD-034 – PRD-048.

### 6.1 Steps

| Step | Content | Rules |
|---|---|---|
| 1. Recipient & amount | Recipient mode toggle (Address / Saved contact), address field, asset selector (XLM, USDC), numeric amount, optional memo, fiat estimate, fee display | Validate on blur; inline errors; address checksum/length support |
| 2. Review | Recipient address + contact name (if any), amount, asset, estimated fiat, network fee, service fee (0, labelled), memo, total debit estimate, spend-limit impact, warnings | Read-only summary; explicit checkbox-free confirmation button "Approve in Freighter" |
| 3. Signing | Freighter prompt state; instructions; cancel | Only Freighter can sign; cancel → `Rejected by user` |
| 4. Result | Submitted → pending verification → verified success/failure; hash, ledger, explorer link; actions: View transaction, New payment | Never show success before verification |

| ID | Requirement |
|---|---|
| UI-030 | Dedicated review is mandatory on every payment, including repeats and AI-prefilled payments. |
| UI-031 | Amount input accepts digits and one decimal separator; rejects letters, negative values, excess precision. |
| UI-032 | Fiat estimate shows the source and timestamp; if unavailable, show "Fiat estimate unavailable". Estimates are display-only and never change the payment amount, asset, fee or spending-limit accounting (UA-003). Exact provider and supported currencies remain open under OD-012. |
| UI-033 | Fee line shows Stellar network fee in stroops/XLM and the estimated fiat equivalent if available. |
| UI-034 | Service fee line reads "OrbitPay AI service fee: 0 XLM (MVP)". |
| UI-035 | Warnings (new recipient, unusual amount, limit near, insufficient balance, wrong network, suspicious address) render as distinct inline alerts with severity icons and text. |
| UI-036 | If the limit is exceeded, the primary button is disabled and the reason is shown. |
| UI-037 | While awaiting verification, show "Pending verification" with the hash and an automatic poll status; do not allow "Retry broadcast" to create a second payment. |
| UI-038 | Failure states distinguish: rejected by user, rejected by network, expired, verification required, timeout. Each shows a clear next step. |
| UI-039 | Repeating a payment prefills the form but forces a new review. |

## 7. Transaction History (`/transactions`)

Requirement refs: PRD-049 – PRD-058A.

| ID | Requirement |
|---|---|
| UI-040 | Filter bar: date range (from/to), asset, status, source (OrbitPay AI / External), direction (Sent / Received), text search (hash, address, recipient, memo). |
| UI-041 | Filter state is reflected in the URL query so views can be shared/bookmarked. |
| UI-042 | Table columns: Date, Direction, Counterparty, Asset, Amount, Status, Source, Hash (short) with copy. |
| UI-043 | Status badges use semantic colours and text, never colour alone. |
| UI-044 | Pagination with page size 20; shows total count where known. |
| UI-045 | "Export CSV" exports the current filtered set with a clear column set; export states loading/success/failed. |
| UI-046 | Details drawer/page: full hash, ledger, timestamp, fee, memo, source, verification state, explorer link (opens new tab with `rel="noopener noreferrer"`). |
| UI-047 | Empty state distinguishes "No transactions yet" from "No results for these filters". |

## 8. Wallet Management (`/wallet`)

Requirement refs: PRD-059 – PRD-068.

| ID | Requirement |
|---|---|
| UI-048 | Active wallet card: Freighter status (installed/locked/connected), public key, network, connect/reconnect/disconnect buttons. |
| UI-049 | Balances: XLM and USDC cards; "Other assets" table lists remaining trustline assets separately. |
| UI-050 | Receive section: address, copy, QR code. |
| UI-051 | Contacts section: list, search, add/edit/delete; each contact shows name, address, network, trusted toggle. Address validation on save. |
| UI-052 | Delete contact confirmation; a contact used in past payments can be deleted without affecting history. |
| UI-053 | Disconnect clears local wallet and session state immediately, then asks the server to revoke the session. The UI shows a brief "Signing out…" state. If the server confirms, the app says the session ended. If confirmation fails (timeout, network error, server error), the app shows the honest notice from §2.1, keeps a retry action, and never claims server confirmation. The wallet stays in Freighter. |
| UI-054 | The page never includes fields for secret keys, recovery phrases or wallet passwords. |

## 9. Security & Spending Limits (`/security`)

Requirement refs: PRD-069 – PRD-080.

| ID | Requirement |
|---|---|
| UI-055 | Limits form: one mandatory row for XLM and one mandatory row for USDC. Each row has a maximum per-transaction amount and a daily limit in that asset's own units (see [06-DATABASE-DESIGN.md](./06-DATABASE-DESIGN.md) §3.7 and [08-SECURITY-ARCHITECTURE.md](./08-SECURITY-ARCHITECTURE.md) §6). The form cannot be saved with an empty row. |
| UI-056 | Usage meter: used today, remaining, reset time "00:00 UTC", and the warning threshold (default 80%). |
| UI-057 | Trusted contacts management, linked to Contacts. |
| UI-058 | Warning preferences: new recipient, unusual amount, suspicious payment toggles. |
| UI-059 | Session card: current session start/expiry, other sessions list, "Sign out this device" and "Sign out all". |
| UI-060 | Activity log table: time, event, detail, IP (if available), with pagination. |
| UI-061 | Permanent explanatory note: "Limits apply only to payments prepared in OrbitPay AI. They cannot stop transactions you sign directly in your wallet." |
| UI-062 | Changing a limit requires confirmation and is written to the audit log. |

## 10. Settings (`/settings`)

Requirement refs: PRD-081 – PRD-091.

| ID | Requirement |
|---|---|
| UI-063 | Appearance: Light / Dark / System segmented control; applies immediately and persists. |
| UI-064 | Language selector (English initially; others disabled with "Coming later"). |
| UI-065 | Preferred fiat currency selector limited to supported currencies (OD-012). |
| UI-066 | Notification preferences: payment results, limit warnings, security alerts, product news (opt-in). |
| UI-067 | Privacy: "Save AI conversations" toggle (PRD-028); analytics opt-in toggle. |
| UI-068 | Wallet and sessions summary with reconnect/disconnect. |
| UI-069 | Danger zone: "Delete my OrbitPay AI data". Requires typed confirmation ("DELETE") and a fresh re-authentication step: request a `purpose = ACCOUNT_DELETE` challenge, sign the challenge message in Freighter (SEP-53), receive a one-time `reauthToken`, then submit deletion with that token. Shows what is deleted and what may be retained (audit/security records up to 1 year; on-chain data cannot be deleted; backup retention follows approved UA-002, with no specific retention period shown until verified under OD-008). |
| UI-070 | Every toggle shows a save confirmation or error; no silent failure. |

## 11. Help & Support (`/support`)

Requirement refs: PRD-092 – PRD-102.

| ID | Requirement |
|---|---|
| UI-071 | Search bar over help articles and FAQ. |
| UI-072 | Guides grouped as Beginner and Advanced with progress-free simple lists. |
| UI-073 | Ticket list (status, subject, last update) and "New ticket" form (category, subject, message). |
| UI-074 | Ticket detail with conversation thread and status timeline (Open → In progress → Waiting for user → Resolved → Closed). |
| UI-075 | Service status panel showing API, Stellar network (Testnet/Mainnet) and AI provider status as reported. |
| UI-076 | Feedback and bug report form with optional page path; no secret fields. |
| UI-077 | AI help assistant panel; "Talk to a person" escalates and creates or links a ticket. |
| UI-078 | Persistent support notice: "Support will never ask for your private key, recovery phrase or wallet password." |

## 12. Cross-Cutting UI Requirements

| ID | Requirement |
|---|---|
| UI-079 | Toasts for asynchronous results; errors stay until dismissed or resolved. |
| UI-080 | Confirmation dialogs for destructive or security-relevant actions (delete data, change limits, disconnect, revoke sessions). |
| UI-081 | Wallet-session expiry while using the app shows a modal to re-authenticate without losing unsaved AI drafts where possible. |
| UI-082 | Skeletons are used for loading cards/tables. |
| UI-083 | All icons have accessible names or are `aria-hidden` with adjacent text. |
| UI-084 | Touch targets ≥ 44 × 44 px on mobile. |
| UI-085 | Copy actions announce success through an `aria-live="polite"` region. |
| UI-086 | Currency and amount formatting uses tabular numerals; large numbers do not break layout. |
| UI-087 | Language strings are externalised in a locale catalogue, initially `en`. |
| UI-088 | Wallet account or network change detection: subscribe to Freighter wallet changes where the official API supports it (current docs list `WatchWalletChanges`); always re-read address and network before signing. Account change ends the session and returns to Landing; network change blocks payment preparation. |

## 13. Screen Inventory for Playwright Tests (TEST-UI-*)

1. Landing desktop + mobile, light + dark, reduced motion.
2. Connect wallet success / absent / locked / wrong-network.
3. Dashboard with real Testnet data and with API failure.
4. AI conversation with payment card and clarification.
5. Send Payment happy path to Testnet verification (real hash recorded).
6. Send Payment rejected in Freighter (test double for rejection is allowed at wallet boundary only; broadcast path uses real Testnet).
7. Transaction history filters, pagination, CSV export, details.
8. Wallet contacts management, disconnect.
9. Security limits form validation and audit entry.
10. Settings theme, privacy, delete data flow.
11. Support ticket creation and status.
12. Accessibility smoke: keyboard traversal of the primary flow and axe checks for serious violations.
13. Disconnect with server success and with server failure (honest notice, retry); wallet account change and network change behavior (TEST-UI-05).
