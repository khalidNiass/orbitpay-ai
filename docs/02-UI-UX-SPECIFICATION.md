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

1. **Header** — OrbitPay AI logo on the left; theme switch and "Connect Wallet" button on the right. No section navigation links and no mobile section menu. "Connect Wallet" opens the existing explanatory preview dialog (connection is planned for Phase 5; it does not detect Freighter, request a public key or ask for a signature).
2. **Hero** — eyebrow "INTELLIGENT PAYMENTS ON STELLAR"; H1 "Payments on Stellar, intelligently simplified."; description: "OrbitPay AI is building a smarter way for individuals and businesses to manage Stellar payments. Describe what you need, review the details and stay in control of every approval."; primary CTA "Explore OrbitPay AI" (opens the working preview destination `/dashboard`); secondary CTA "See how it works" (anchor to `#journey`); status "Early product preview · Stellar Testnet". A premium dashboard illustration clearly labelled illustrative. It never shows fabricated wallet balances, connected-wallet states or completed transactions. Motion is static under reduced motion.
3. **How it works (`#journey`)** — eyebrow "How it works"; heading "From payment instructions to verified transactions."; four steps: Describe ("Explain who you want to pay and how much."), Review ("Check the recipient, asset, amount, fees and limits."), Approve ("Review and approve through your connected Stellar wallet."), Verify ("Confirm the transaction against a validated Stellar ledger."). One concise early-preview disclosure states that these steps describe the intended product workflow and that wallet connection, AI payment preparation, transaction signing and Stellar ledger verification are not available in this preview. The journey stage preview is labelled "Intended workflow preview" and is not an operational feature.
4. **Benefits (`#benefits`)** — heading "Designed around the way you pay."; three benefits: Simpler payment instructions ("Turn natural-language requests into structured payment details."), You stay in control ("Review every detail before authorizing a transaction."), Built for individuals and businesses ("One focused experience for managing Stellar payments.").
5. **Security (`#security`)** — heading "Your wallet. Your decisions."; description: "OrbitPay AI is designed around user-controlled payments. Your wallet remains yours, and payment approval stays with you."; three points: Non-custodial design, Wallet-controlled transaction approval, No private-key or recovery-phrase collection; disclosure: "Security features are subject to implementation and verification. No independent security audit is claimed." Do not claim completed security capabilities that are not implemented.
6. **Final CTA (`#final-cta`)** — heading "A smarter payment experience starts here."; description: "Explore the OrbitPay AI preview and discover a more intuitive approach to Stellar payments."; primary CTA "Explore OrbitPay AI" (`/dashboard`); secondary CTA "Back to top" (`#top`).
7. **Footer** — OrbitPay AI logo and short description; product links How it works, Benefits, Security; Help and Support link; "Early product preview · Stellar Testnet". Unfinished Privacy and Terms links are not shown until those pages exist.

**Accuracy rules for the landing page:** Do not imply that real wallet connections or payments currently work. Do not fabricate balances, transaction records, wallet states or payment confirmations. Do not imply that an independent security audit has happened. Keep the early-preview status visible without repeating lengthy disclaimers in every section. Every CTA must perform an action that works in the current Phase 2 implementation.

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

### 4.1 Phase 6 Dashboard implementation (2026-12-18)

Implemented subset of PRD-011 – PRD-022 using the existing authenticated wallet/session state and live Testnet Horizon balances. No backend dashboard or transaction endpoint exists yet.

| Area | Implemented behavior |
|---|---|
| Header and status | `Overview` heading with connection badge, sign-in badge and `Stellar Testnet` badge. |
| Balance overview | Navy XLM hero card with live balance, `Live balance` pill, refresh action, updated time and `Native XLM · Stellar Testnet` note. Loading shows a skeleton and status text; errors show `Balance unavailable` and an error card with retry. Never shows zero or invented values. |
| Account status | Connected account card with wallet provider, network, Testnet verification, sign-in status, public address with copy action and collapsed `Session details`. |
| Assets | Compact XLM and USDC cards. XLM shows the live balance. USDC shows `Not configured` / `USDC issuer not approved` while OD-005 is open, or invalid issuer / missing trustline states. No invented issuer or balance. |
| Quick actions | Send Payment links to `/send` (placeholder), Transactions to `/transactions`, Manage Wallet to `/wallet`; Receive is marked `Coming later`. No payment submission or signing. |
| Recent activity | Genuine empty state: `No recent activity` / `Transaction history is not connected yet.` No transaction model or endpoint exists, so no rows are fabricated. |
| Auth and session states | Disconnected connect card; wrong-network block; connected-but-unauthenticated sign-in gate with the existing auth panel; expired/revoked session returns to sign-in required; seven-day expiry timer clears the session; account switch clears the dashboard and shows the existing notice. |
| Responsive and accessibility | Desktop two-column overview, stacked tablet/mobile, no horizontal overflow at 320/768/1440, axe serious/critical violations zero. Screenshots: `dashboard-desktop-light.png`, `dashboard-desktop-dark.png`, `dashboard-mobile-light.png`, `dashboard-mobile-dark.png`. |
| Deferred | Backend dashboard summary endpoint, transaction/activity model and endpoint, receive address/QR, fiat estimate, AI prompt panel and full route protection. |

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

**Phase 9 Stage 3 implementation note (2026-12-19):** `/assistant` now implements UI-019 – UI-029 and the Settings `Save AI conversations` control from UI-067, with one approved limitation. UI-022 `Review payment` navigates to `/send`; prefilled handoff and `draftToken` are not implemented yet. Payment draft cards stay read-only and never sign, authorize or call payment endpoints. Conversation rename remains optional and is not implemented. Saving off disables the conversation list in the UI as UI-026 requires; existing conversations stay stored and return when saving is enabled again.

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

### 6.2 Phase 7 Send Payment implementation (2026-12-18)

| Area | Implemented behaviour |
|---|---|
| Access and loading | Shows checking, disconnected wallet connect gate, wrong-network block, unauthenticated sign-in gate, session-expired notice, and loading/error/disabled payment-options states. Requires an authenticated verified Testnet wallet. |
| Details form | Recipient address with inline validation (valid Stellar public key, not the source wallet); allowlisted asset select (XLM and, only when explicitly configured, USDC); amount input with positive/7-decimal validation; inline server error messages for invalid recipient/asset/amount, insufficient balance, limits, fee failure and disabled payments; available balance and refresh; testnet-only and non-custodial notes. Contacts, memo and fiat estimates are not shown in this increment. |
| Review | Dedicated review card shows recipient, asset, amount, network, review expiry, network fee, `OrbitPay AI service fee: 0.0000000 XLM`, total debit preview, server warnings (for example default spending limits applied), spending limits, and explicit `Confirm and sign in Freighter` button. Nothing is signed before confirmation. |
| Signing and broadcast | `Confirm and sign in Freighter` opens Freighter via the official SDK `signTransaction`; during signing/submission controls are disabled with a double-click guard. Network/passphrase and signer address are checked before and after signing. Rejection or signing failure shows an inline error and calls `/reject` when appropriate; nothing is broadcast. Broadcast failure shows a pending/retry-safe state and still uses the backend verification status. |
| Pending and result | Success is shown only after backend validation on a validated ledger. Pending state shows the transaction hash, automatic polling and a manual `Check status` action. Success shows hash, copy action, validated ledger, explorer link to `https://stellar.expert/explorer/testnet/tx/<hash>`, and `Send another payment` / `Back to overview`. Failure, expired, verification-required, unknown and rejected states show distinct guidance without claiming success. |
| Popups and accessibility | Inline alerts are dismissible; success/warning/error events use the existing accessible popup system. Responsive layouts at 320/768/1440 have no horizontal overflow and pass axe serious/critical checks. Screenshots: `send-success-desktop-light.png`, `send-review-desktop-light.png`, `send-form-mobile-light.png`. |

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

### 7.1 Phase 8 Transaction History increment (implemented 2026-12-19)

The `/transactions` placeholder is replaced by an authenticated, responsive Stellar Testnet history page. Implemented: heading and description, Testnet badge, summary counts (total, sent, received, on-ledger plus pending/unverified/failed badges when present), search by hash/address/memo, All/Sent/Received direction filter, configured asset filter (XLM and allowlisted USDC only), from/to date filters, URL query sync, refresh action, 20-per-page pagination, loading skeletons, empty-history vs filtered-empty states, retryable error state, detail dialog with full hash, ledger, timestamp, fee, memo, sender/recipient, source, verification state, copy controls and Stellar Expert Testnet transaction link (new tab, `noopener noreferrer`), keyboard access and reduced-motion-safe styles. Pending, unverified and failed transactions are never labelled successful; external Horizon activity is labelled External and is not shown as OrbitPay AI verified. CSV export (UI-045) and the separate sync trigger remain deferred. The page uses the existing navy/blue/white design tokens and matches the Dashboard and Send Payment gates and responsive behaviour.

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

### 8.1 Phase 4.1 Wallet Page Redesign (implemented 2026-12-18)

The `/wallet` page is redesigned as a premium fintech screen using the approved Deep Space Navy and Electric Blue palette, rounded cards, subtle borders and restrained shadows. Existing Freighter connection, Testnet verification, live XLM balance, disconnect, loading/error/disconnected states, USDC issuer gating and routes are preserved.

| Area | Implemented behaviour |
|---|---|
| Page header | H1 `My Wallet`, short management description, connection-status badge and a `Stellar Testnet` network badge. |
| Main balance | Navy hero card with the live XLM amount (never hardcoded), `Stellar Lumens (XLM)` label, `Live balance` indicator, `Refresh balances` action, loading status and last-updated time. |
| Connected account | `Freighter / Varial` provider identification, `Stellar Testnet` network, complete public address with wrap on narrow screens, connection badge, `Copy address`, `View on Stellar Explorer` (Testnet account link, new tab, `noopener noreferrer`) and `Disconnect`. The wrong-network state replaces the explorer action with `Check network`, blocks balances and shows a warning. |
| Wallet actions | Consistent icon and button styling for copy, explorer and disconnect actions; disconnect remains available in the account card. |
| Assets | `Assets` heading with two `.wallet-balance-card` cards. XLM shows the live balance and `Live` badge. USDC shows `Not configured` and `USDC issuer not approved` while OD-005 is open; invalid issuer and missing trustline states are also explicit. No invented issuer or balance. |
| Network and security | Phase 4.1 added two explanatory cards. Phase 5.1 removes them from the wallet page to keep it focused on connection, Testnet verification, address, sign-in status and disconnect; the wallet safety line remains in the connect dialog only. |
| States | Disconnected, checking, connecting, unavailable, rejected, error, config error, wrong network, balance loading and balance errors use clear card/alert states with existing copy and retry actions. |
| Responsive | No horizontal overflow at 320, 375, 768 and desktop widths. Sidebar and mobile navigation are unchanged. Wallet screenshots: `wallet-desktop-light.png`, `wallet-desktop-dark.png`, `wallet-mobile-light.png`, `wallet-mobile-dark.png` in `apps/web/e2e/screenshots/`. |

### 8.2 Phase 5 Wallet Authentication UI (implemented 2026-12-18)

| Area | Implemented behavior |
|---|---|
| Connection versus authentication | The wallet page and connect dialog keep the Phase 4.1 layout and show separate connection and sign-in indicators. Phase 5.1 simplifies this to the essential values: connection status, Stellar Testnet verification (`Verified`), public address with copy action, `Signed in` / `Not signed in`, and a clear `Disconnect` action. A connected wallet without a session shows `Sign-in required` and `Not signed in`; a verified session shows `Signed in` with session expiry hidden in a collapsed `Session details` section. Verbose success, session-security and repeated wallet-safety paragraphs are removed. |
| Sign-in progress and failures | While restoring or signing, a compact status row shows a spinner and concise text. Rejected signatures, expired challenges, invalid signatures, rate limits, network failures, service errors and wrong-network responses show concise titles with a `Try sign-in again` or `Sign in with wallet` action. |
| Session restore | On page refresh the client calls the refresh endpoint with credentials; a valid session restores without a new signature, and an invalid/revoked session returns to sign-in required. A restored session for a different wallet is revoked and reported. |
| Disconnect and revocation | Disconnect clears local state, calls server logout, and disconnects Freighter. If server logout fails, the UI shows `Server session could not be confirmed as ended` with `Retry sign-out`. |
| Account and network changes | The client watches wallet changes. An account change clears the session, revokes it on the server, shows `Wallet account changed`, and lets the user connect the new account. A network change revokes the session, shows `Testnet required` for non-Testnet wallets, and requires sign-in again after returning to Testnet. |
| Safety | No screen asks for a private key, recovery phrase or wallet password. The single safety line remains in the connect dialog; repeated non-custodial and session-security paragraphs were removed from the wallet page in Phase 5.1. |

### 8.3 Phase 5.1 Notification Popups (implemented 2026-12-18)

| Area | Implemented behavior |
|---|---|
| Presentation | A global fixed popup viewport shows compact, rounded toasts with a colored left accent and icon for `success`, `info`, `warning` and `error`. Toasts use the approved Deep Space Navy / Electric Blue / Slate Navy / White palette through existing light and dark tokens. They do not block the page and do not remain as inline page text. |
| Dismissal and timing | Every popup has a clear close control (`Dismiss notification`). Clicking it dismisses immediately. All variants auto-dismiss after a short variant duration (success 4 s, info 5 s, warning 6 s, error 7 s); hover and focus pause the timer. Motion is subtle and disabled under reduced motion. On mobile the viewport spans the available width with safe margins. |
| Deduplication and events | `addToast` accepts a stable event key. The same key is ignored while visible and after dismissal, so duplicates are suppressed and dismissed notifications do not reappear for the same event. New independent events use new keys and may create new popups. Session restoration and page renders never create notifications; only actual actions or wallet change events do. |
| Semantics and keyboard | Error and warning popups use `role="alert"`; success and info popups use `role="status"` with `aria-atomic`. The viewport is a labelled `Notifications` region. Close controls are native buttons operable with Enter or Space; Escape dismisses the focused popup. Focus is not stolen on show; when a focused popup is dismissed, focus moves to the next popup close control or returns to the previously focused page element. |
| Event coverage | Wallet connect success, connection rejected/unavailable/error, sign-in success and sign-in failures, wallet account or network changes, disconnect success and disconnect/logout failures create appropriate notifications. Plain page reload/session restoration shows no popup. |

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
| UI-079 | Dismissible popup notifications for asynchronous results and wallet events, with success/info/warning/error variants, duplicate suppression and no repeat after dismissal. Inline error states stay until resolved; popups auto-dismiss and can be closed at once. |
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
