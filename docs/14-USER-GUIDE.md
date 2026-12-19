# OrbitPay AI — User Guide

| Field | Value |
|---|---|
| Document ID | ORBIT-DOC-14 |
| Version | 1.0.0 |
| Status | Approved documentation baseline (2026-12-16) |
| Related documents | [01-PRODUCT-REQUIREMENTS.md](./01-PRODUCT-REQUIREMENTS.md), [02-UI-UX-SPECIFICATION.md](./02-UI-UX-SPECIFICATION.md), [10-STELLAR-INTEGRATION.md](./10-STELLAR-INTEGRATION.md) |

> Note: OrbitPay AI is currently **Stellar Testnet only**. Testnet XLM and USDC have no real monetary value. Do not use Mainnet funds until a Mainnet release is announced with explicit approval.

## 1. What OrbitPay AI Does

OrbitPay AI is a payment assistant for Stellar. You describe a payment in plain words or fill the form yourself. OrbitPay AI checks the details and prepares a payment for you to review. You approve it in your own Freighter wallet extension. Freighter signs the transaction. OrbitPay AI then checks the Stellar network to confirm the real result.

What OrbitPay AI **never** does:
- It never asks for your private key, recovery phrase or wallet password.
- It never signs transactions.
- It never sends a payment without your explicit approval in Freighter.
- It never holds your funds.
- It never reports a payment as successful before it is confirmed on the Stellar network.

## 2. Before You Start

1. Install the Freighter browser extension from the official source and create or import your wallet there.
2. Switch Freighter to **Testnet**.
3. Get Testnet funds from a Stellar Testnet funding source (e.g., Friendbot) for your Testnet address.
4. If you plan to use USDC, add the approved Testnet USDC trustline to your wallet.

OrbitPay AI needs only your **public** wallet address. You will approve a free signature request to prove you own the wallet; this does not move funds.

## 3. Connecting Your Wallet

1. Open the OrbitPay AI app and select **Connect Wallet**.
2. Allow Freighter to share your public address.
3. Freighter asks you to sign a short message. Read it: it states the app name, your address, the network, a one-time code and that it does not move funds.
4. Approve the signature in Freighter.
5. You are now signed in for up to 7 days. If Freighter is locked or on the wrong network, the app tells you what to do.

Disconnecting in the app clears your session on this device immediately and asks the server to end the session. If the server cannot be reached, the app tells you that the server end was not confirmed and keeps a retry option. The session will still expire automatically after at most 7 days. Disconnecting does not change your wallet in Freighter. If you change the account or network inside Freighter, the app ends your session or blocks payments.

## 4. The Dashboard

The Dashboard shows:
- Your wallet address and current network (Testnet).
- Your **XLM** balance as the main balance.
- Your **USDC** balance separately.
- Other assets, if any, in a separate list.
- Actions: Send Payment, Ask AI, Receive Payment, View Transactions, Manage Wallet.
- A quick AI prompt box.
- Your latest five transactions, labelled as **OrbitPay AI** (prepared in the app) or **External** (made directly in your wallet).
- Your receive address and QR code.

Balances are read live from Stellar. If Stellar cannot be reached, the app shows an error instead of a number.

## 5. Receiving Payments

1. Open the Dashboard or Wallet page.
2. Copy your address or show the QR code.
3. Share it with the sender.

Check the **network** before sharing. Testnet addresses and Mainnet addresses use the same format but exist on different networks.

## 6. Sending a Payment

### 6.1 With the AI Assistant
1. Open **AI Assistant**.
2. Type a request, for example: "Send 10 XLM to Alice" or "Send 25 USDC to GABC…".
3. The assistant either prepares a draft card or asks for missing details (for example, which asset, or which contact if the name matches more than one).
4. Open the draft card and select **Review payment**.
5. Continue with the review steps below.

The assistant can read your saved contacts and balances. It cannot change your contacts or settings. Always check the recipient address and amount yourself.

### 6.2 Manually
1. Open **Send Payment**.
2. Choose a saved contact or paste a Stellar address.
3. Choose **XLM** or **USDC**.
4. Enter the amount. A fiat estimate appears only when a reliable rate is available. The estimate is display-only and never changes the amount you send.
5. Optionally add a memo (up to 28 UTF-8 bytes; 28 plain English characters fit; some other characters need more than one byte).
6. Review the Stellar network fee. The OrbitPay AI service fee is shown separately and is **0** in the MVP.
7. Select **Continue to review**.

### 6.3 Review and Approval
1. Check recipient, amount, asset, memo, network fee and any warnings.
2. Warnings may include: new recipient, unusual amount, daily limit nearly reached, insufficient balance, wrong network, or a name/address mismatch.
3. Select **Approve in Freighter**.
4. Freighter shows the transaction. Check it and approve or reject.
5. If you approve, the app sends the signed transaction to Stellar.
6. The app shows **Pending verification** until the Stellar network confirms the result. Only then does it show **Successful** with the transaction hash and a link to the Stellar explorer.

Repeating a payment always needs a new review and a new approval in Freighter.

### 6.4 Payment States
| State | Meaning |
|---|---|
| Prepared | Details checked; waiting for your approval |
| Awaiting approval | Waiting for your Freighter decision |
| Rejected by user | You declined in Freighter; nothing was sent |
| Signed | Approved and signed; being sent |
| Submitted / Pending verification | Sent to Stellar; waiting for confirmation |
| Successful | Confirmed on the Stellar network and checked by OrbitPay AI |
| Failed | Rejected by the network or failed on the ledger |
| Expired | The payment became too old to complete: the unsigned approval window ended, or a signed transaction was not included before its time limit. Start again. |
| Verification required | The result could not be confirmed yet; use "Check status" later. This is not a success. |

## 7. Transaction History

- Shows recent activity of your connected, signed-in Testnet wallet: payments prepared in OrbitPay AI and payments made elsewhere with the same wallet (latest 200 transactions from Horizon).
- Filter by date, asset, direction (All / Sent / Received), or search by transaction hash, address or memo. Filters are kept in the page URL.
- Open a transaction to see its details verified against Horizon, the verification state, copy controls and a Stellar Expert Testnet link.
- Pending, unverified and failed transactions are clearly labelled and are never shown as successful. Preparing or rejecting a payment in OrbitPay AI is not shown as a completed transfer.
- Empty states explain whether the wallet has no Testnet transactions yet or no transactions match the current filters.
- CSV export is not available yet in this increment.

## 8. Wallet Management

- View your active wallet, network and balances.
- Copy your address or show the QR code.
- Manage **saved contacts**: add a name and a valid Stellar address, mark a contact as trusted, edit, or delete. Deleting a contact does not change past transactions.
- Reconnect or disconnect your wallet.

## 9. Security and Spending Limits

- **Maximum per transaction** and **daily spending limit** are required. Limits apply per asset (XLM and USDC).
- Daily usage resets at **00:00 UTC**.
- You can set warnings for new recipients, unusual amounts and suspicious payments, and mark trusted contacts.
- View your session details, sign out of other devices, and review your security activity log.

Important: spending limits apply only to payments prepared in OrbitPay AI. They cannot stop transactions you sign directly in your wallet.

## 10. Settings

- Theme: Light, Dark, or follow your device.
- Language (English first; more languages later).
- Preferred fiat currency for estimates.
- Notifications you want to receive.
- Privacy: turn saving of AI conversations on or off.
- Optional analytics: off unless you turn it on.
- Wallet and session controls.
- Delete your OrbitPay AI data. The app explains what is deleted and what may be kept for security or legal reasons (security and audit records are kept for one year; Stellar blockchain records cannot be deleted).

**Deleting AI conversations:** deleting one conversation or selecting "Clear all" removes it from active application storage promptly. Deleted conversations do not delete payment records or on-chain transactions. Encrypted backup copies may remain until the backup retention period ends. The exact retention period is published only after it is verified (OD-008). This is the approved deletion policy UA-002 in [15-TECHNICAL-DECISIONS.md](./15-TECHNICAL-DECISIONS.md).

## 11. Help and Support

- Search the FAQ and help articles.
- Use the AI help assistant for quick answers, or open a support ticket and follow its status.
- Check the live service status.
- Send feedback or report a bug.

**Support will never ask for your private key, recovery phrase or wallet password.** Never share them with anyone, including anyone claiming to be support.

## 12. Common Problems

| Problem | What to do |
|---|---|
| Freighter not found | Install Freighter from the official source and reload the page. |
| Freighter is locked | Unlock Freighter and try again. |
| Wrong network warning | Switch Freighter to Testnet. The network used by OrbitPay AI is fixed by the OrbitPay AI deployment; you cannot change it inside the app. |
| Transaction shows "Verification required" | Wait a moment and select "Check status". Do not send a second payment. |
| "Insufficient balance" | Check your XLM balance, including the small amount needed for the network fee. |
| Limit exceeded | Reduce the amount, wait until 00:00 UTC for the daily reset, or change your own limit in Security. |
| Recipient cannot receive USDC | The recipient may need a USDC trustline in their wallet. |

## 13. Safety Reminders

- Always verify the recipient address on the review screen and in Freighter.
- Remember that Testnet assets have no real value.
- OrbitPay AI is a payment assistant, not a bank or financial adviser. It does not give investment advice.
- No independent security audit has been performed. Do not assume one has.
