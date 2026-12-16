# OrbitPay AI — Design System

| Field | Value |
|---|---|
| Document ID | ORBIT-DOC-03 |
| Version | 1.0.0 |
| Status | Approved documentation baseline (2026-12-16) |
| Related documents | [02-UI-UX-SPECIFICATION.md](./02-UI-UX-SPECIFICATION.md), [04-TECHNOLOGY-STACK.md](./04-TECHNOLOGY-STACK.md) |

## 1. Design Direction

**Premium fintech**: calm, trustworthy, precise. Deep navy surfaces, one clear electric-blue accent, generous spacing, soft rounded shapes and subtle motion. The interface must look confident and quiet, not decorative or "space-themed".

**Avoid:** excessive gradients, stars, planets, rocket illustrations, glow effects, neon, clutter, heavy shadows, animated backgrounds behind text.

## 2. Colour System

### 2.1 Core Palette (approved)

| Token | Name | Value | Primary use |
|---|---|---|---|
| `--color-space-navy` | Deep Space Navy | `#071426` | Dark theme app background; headings in light theme |
| `--color-electric-blue` | Electric Blue | `#2563EB` | Primary action, links, focus, active states |
| `--color-slate-navy` | Slate Navy | `#17263B` | Dark theme surfaces/elevated cards, borders |
| `--color-white` | White | `#FFFFFF` | Light theme surfaces, text on navy |

### 2.2 Semantic Status Colours (additional colours allowed only where necessary)

| Token | Value | Meaning | Text contrast note |
|---|---|---|---|
| `--color-success` | `#15803D` | Verified successful transaction | White text on success ≥ 4.5:1 |
| `--color-success-bg` | `#DCFCE7` | Success surface (light) | Use dark text `#14532D` |
| `--color-warning` | `#B45309` | Warnings (new recipient, near limit) | White text ≥ 4.5:1 |
| `--color-warning-bg` | `#FEF3C7` | Warning surface (light) | Use `#78350F` text |
| `--color-danger` | `#B91C1C` | Errors, failed, blocked action | White text ≥ 4.5:1 |
| `--color-danger-bg` | `#FEE2E2` | Error surface (light) | Use `#7F1D1D` text |
| `--color-info` | `#1D4ED8` | Informational notices, pending | White text ≥ 4.5:1 |
| `--color-info-bg` | `#DBEAFE` | Info surface (light) | Use `#1E3A8A` text |

Status indicators always combine **icon + text + colour**; colour alone is never the only signal.

### 2.3 Theme Semantics

| Role | Light | Dark |
|---|---|---|
| `--bg-canvas` | `#F5F7FB` | `#071426` |
| `--bg-surface` | `#FFFFFF` | `#17263B` |
| `--bg-surface-2` | `#EEF2F7` | `#1F3350` |
| `--text-primary` | `#071426` | `#F8FAFC` |
| `--text-secondary` | `#475569` | `#A8B6CC` |
| `--text-muted` | `#64748B` | `#8A9BB3` |
| `--border-subtle` | `#DCE3ED` | `#2A3F5C` |
| `--border-strong` | `#B8C4D6` | `#3A5375` |
| `--accent` | `#2563EB` | `#3B82F6` |
| `--accent-hover` | `#1D4ED8` | `#60A5FA` |
| `--accent-contrast` | `#FFFFFF` | `#071426` |
| `--focus-ring` | `#2563EB` | `#93C5FD` |

Contrast expectations: body text ≥ 4.5:1 against its background; large text and UI graphics ≥ 3:1. The pairs above are the baseline; verify them with a contrast checker during Phase 2 and record results.

## 3. Typography

| Token | Size / line-height | Weight | Use |
|---|---|---|---|
| `--font-display` | clamp(2.25rem, 5vw, 3.5rem) / 1.1 | 700 | Landing H1 |
| `--font-h1` | 1.875rem / 1.2 | 700 | Page title |
| `--font-h2` | 1.5rem / 1.25 | 600 | Section title |
| `--font-h3` | 1.125rem / 1.35 | 600 | Card title |
| `--font-body` | 1rem / 1.5 | 400 | Body |
| `--font-small` | 0.875rem / 1.45 | 400 | Helper text, table metadata |
| `--font-caption` | 0.75rem / 1.4 | 500 | Labels, badges |
| `--font-mono` | 0.875rem / 1.5 | 400 | Addresses, hashes, amounts in tables |

Font stack: `"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` (self-hosted or system fallback; no external font request is required for MVP). Numbers use `font-variant-numeric: tabular-nums` in tables and balances.

## 4. Spacing, Radius and Elevation

- Spacing scale (px): 4, 8, 12, 16, 20, 24, 32, 40, 48, 64 (`--space-1` … `--space-10`). Base unit 4 px.
- Radius: `--radius-sm: 8px`, `--radius-md: 12px`, `--radius-lg: 16px`, `--radius-pill: 999px`.
- Shadows (subtle): `--shadow-sm: 0 1px 2px rgba(7,20,38,.06)`; `--shadow-md: 0 4px 16px rgba(7,20,38,.08)`. Dark theme uses border and surface contrast instead of heavy shadows.
- Layout: content max-width 1200 px with 24 px gutters (16 px mobile). Sidebar 248 px wide; top header 64 px tall.

## 5. Components

### 5.1 Inventory

| ID | Component | Notes |
|---|---|---|
| DS-001 | Button (`primary`, `secondary`, `ghost`, `danger`, `icon`) | Sizes sm 32px, md 40px, lg 48px; loading state disables and shows spinner |
| DS-002 | Input / AmountInput / AddressInput | Label always visible; helper and error text reserved space; prefix/suffix for asset |
| DS-003 | Select / Combobox | Contacts and asset selection; keyboard navigable |
| DS-004 | Card / StatCard | Title, value, secondary text, optional action |
| DS-005 | Badge / StatusBadge | Semantic variants: success, pending, failed, warning, neutral |
| DS-006 | Alert | Variants info, warning, danger, success; optional action; `role="alert"` for errors |
| DS-007 | Modal / Dialog | Focus trap, Escape closes, restores focus; destructive variant |
| DS-008 | Sidebar / MobileDrawer | Responsive navigation; drawer has overlay and close button |
| DS-009 | TopBar | Network badge, wallet chip, theme toggle, account menu |
| DS-010 | Table / DataTable | Sticky header on desktop, horizontal scroll container with keyboard access, sortable columns optional |
| DS-011 | Pagination | Previous/Next with page info; disabled states |
| DS-012 | Tabs / SegmentedControl | Settings appearance, recipient mode |
| DS-013 | Toast | Success/error/info; `aria-live` region; auto-dismiss for success only |
| DS-014 | Skeleton | Text, card, table row variants |
| DS-015 | EmptyState | Icon, title, description, action |
| DS-016 | ErrorState | Message, retry button, support link |
| DS-017 | CopyButton | Copies value; shows check for 2 s; live region announcement |
| DS-018 | QrCode | Lightweight client-side QR rendering with white quiet zone in both themes |
| DS-019 | PaymentIntentCard | Expandable; fields, warnings, status, "Review payment" |
| DS-020 | ChatBubble | User/assistant variants; markdown-lite rendering via safe renderer |
| DS-021 | ConversationListItem | Title, date, delete action with confirmation |
| DS-022 | StepIndicator | Used in Send Payment (Details → Review → Sign → Result) |
| DS-023 | WarningList | Renders warnings from the payment validation result |
| DS-024 | LimitMeter | Usage vs limit, threshold marker |
| DS-025 | AddressDisplay | Truncated or full address, monospace, copy button, optional explorer link |
| DS-026 | FeeBreakdown | Network fee, service fee (0), total debit |
| DS-027 | ThemeToggle | Light/Dark/System |
| DS-028 | TicketThread | Support conversation and status timeline |

### 5.2 Interaction States (every interactive component)

| State | Visual rule |
|---|---|
| Default | Neutral border, primary accent for primary actions |
| Hover | Slightly darker surface or accent-hover; no layout shift |
| Active/Pressed | 1 px inset effect or darker tone |
| Focus-visible | 2 px `--focus-ring` outline with 2 px offset; never removed without replacement |
| Disabled | 50% opacity, `not-allowed` cursor, `aria-disabled`; include reason in helper text |
| Loading | Spinner or label change ("Preparing…"); prevent double submit |
| Error | Danger border + inline message tied with `aria-describedby` |
| Selected | Accent border + subtle accent background |

### 5.3 Animation Rules

- Durations: micro 120 ms, standard 200 ms, entrance 300 ms max.
- Easing: `cubic-bezier(.2,.8,.2,1)`.
- Allowed: fade, small translate (≤ 8 px), skeleton shimmer (subtle), hero workflow illustration.
- Under `prefers-reduced-motion: reduce`: remove transforms/loops; replace with instant state changes. The hero illustration becomes a static diagram.

## 6. Responsive Breakpoints

| Name | Width | Layout |
|---|---|---|
| `sm` | 320–639 px | Single column; drawer nav; stacked cards; table scrolls inside container |
| `md` | 640–1023 px | Two-column cards where useful; drawer nav |
| `lg` | 1024–1279 px | Sidebar + content |
| `xl` | ≥ 1280 px | Sidebar + wider content (max 1200 px); AI two-pane |

## 7. Accessibility Requirements

| ID | Requirement |
|---|---|
| DS-A11Y-01 | WCAG 2.1 AA target: contrast, keyboard access, focus visible, labels, error identification. |
| DS-A11Y-02 | Landmarks: `header`, `nav`, `main`, `aside` where appropriate. |
| DS-A11Y-03 | Dynamic status changes use `aria-live` polite; errors use `role="alert"`. |
| DS-A11Y-04 | Modals and drawer trap focus and restore it on close. |
| DS-A11Y-05 | Form errors are linked to inputs via `aria-describedby` and marked `aria-invalid`. |
| DS-A11Y-06 | Reduced motion supported globally. |
| DS-A11Y-07 | Touch targets ≥ 44 px on mobile. |
| DS-A11Y-08 | No keyboard trap; skip-to-content link at top of every page. |
| DS-A11Y-09 | Screen-reader text provided for status icons and balance trends. |

## 8. CSS Implementation Rules (Custom CSS, per stack)

- Token files: `tokens.css` (raw values), `themes.css` (`[data-theme="light"]`, `[data-theme="dark"]` overrides), `base.css` (reset, typography), `utilities.css`, and per-component CSS files or CSS Modules. No CSS-in-JS and no utility framework (not part of the approved stack).
- Class naming: BEM-like or component-prefixed (`.btn`, `.btn--primary`, `.card__title`).
- Dark theme is selected by `data-theme` on `<html>`; `system` resolves through `matchMedia('(prefers-color-scheme: dark)')`.
- Motion wrapped in `@media (prefers-reduced-motion: no-preference)`.
- No layout that depends on JavaScript for basic responsiveness.

## 9. Content and Tone

- Plain language, short sentences, active voice.
- Use "wallet address", "public key", "transaction hash", "network fee".
- Never use "secure" as a decorative adjective; state the specific control.
- Never show fake data; use empty/loading states instead.
- Error copy pattern: what happened + what to do next (e.g., "We could not reach Stellar. Check your connection and try again.").
