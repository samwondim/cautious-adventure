# Phase 6 plan: server-rendered pages with shadcn/ui

Status: **planned, all decisions answered 2026-12-21.** This will move into `PORT_PLAN.md` (as section 18) once the phase 5 work, which is editing that file now, is merged. It follows the hybrid choice (section 15, option C).

## 1. What phase 6 must deliver

The legacy report, admin and backup pages are **empty PHP shells**: every number and table row was drawn by PHP, which we do not have. Phase 6 therefore rebuilds the **logic** of seven pages, not just their look. The markup tells us which figures each page showed; the meaning of each figure comes from the data.

| Legacy URL | New route | Who | What it shows (from the legacy markup) |
|---|---|---|---|
| `report.html?start&end` | `/reports/daily` | admin, cashier | Cards: orders, items sold, items total, tips total, grand total, rejected/cancelled, removed items. Payments by method, tips by staff, items served (qty, revenue), completed orders (time, table, items, payment, tip, tip to, waiter, staff, total) with a payment-method filter that shows count and the amount paid by that method. CSV download. |
| `kds_report.html?start&end` | `/reports/kitchen` | admin | Cards: items cooked, different dishes, orders served, average cook time, sold (daily report), difference. Items cooked (qty, avg, slowest). **Kitchen vs sales check** per dish, with an "only differences" filter. Every dish sent out, with admin quick-remove of a `kds_log` row. |
| `receipts_report.html?start&end` | `/reports/receipts` | admin | Cards: receipts, total by bank, no photo. Receipt table with thumbnails and lightbox, bank filter, search (table, waitress, cashier). Bank payments without a receipt photo. |
| `admin.html?view` | `/admin/staff` | admin | Cards: logins (24 h), failed attempts (24 h), staff accounts. Add staff, staff table (rename, PIN reset, colour, activate, delete). Login monitor with three views and row / view delete. |
| `backup.html` | `/admin/backups` | admin | Download full backup now; list of snapshot and auto-log files with type, time, size, download. Phase 5 supplies the data and the download. |
| `index.html` | `/menu` | public | Public menu: categories, items with photo, price, description, photo lightbox, footer with phone numbers and social links. Only `show_public` and `in_stock` items. |
| `lock.html` | `/scan` + `/t` | public | QR gate (A11): the camera reads the table QR; the server checks its key. |

New routes the legacy system did not have: `/login` (for opening a new page directly; same session cookie as the legacy pages) and `/` becoming a role-aware start page (cashier → `cashier.html`, kitchen → `kds.html`, admin → a short hub).

Out of scope: cashier and kitchen screens (phase 8), live updates (phase 7), customer self-ordering (section 2 of the plan).

## 2. Architecture

**Routing.** The legacy `.html` URLs keep working: the five `/coming-soon` rewrites become rewrites to the new routes, carrying `start`, `end` and `view`. Links inside `cashier.js` stay unchanged.

**Auth in pages.** A `getPageStaff(roles)` server helper reads the `origin_session` cookie through `cookies()`, reuses `authenticate` from `src/server/auth/sessions.ts` (refactored to take a token instead of a `Request`), and:
- no session → `redirect('/login?next=…')`;
- wrong role → a "not allowed" page (no experimental `forbidden()`, which needs `authInterrupts`);
- the kitchen account → always sent to `kds.html`.

Every `(staff)` layout and page calls it; data functions take the resulting `Viewer`, so access is checked where data is read, not only in the layout.

**Reads.** Server components call domain functions directly (no HTTP hop). New modules: `src/server/domain/reports/{daily,kitchen,receipts}.ts`, `staff-view.ts`, `login-log.ts`, `public-menu.ts`. Each is a pure function of `(db, range, viewer)` returning plain data, so it is unit-testable without rendering. Date ranges are Addis days, validated with zod (same limits as `export_csv`: at most 366 days, defaults to today in Addis time).

**Writes.** Server Actions in `app/(staff)/**/actions.ts`. Each one re-checks the session and role, validates with zod, and calls the **same domain function** the legacy endpoint uses (`staff-admin.ts`, `kds-writes.ts`, login-log delete). Next's built-in Origin check covers CSRF for actions. Results go back through `useActionState`; errors use the legacy codes mapped to messages in one shared table.

**Rendering.** Pages are dynamic (they read the session). Filters (payment method, bank, search, "only differences") are small client components working on data already on the page, as the legacy JS did; nothing else ships JS. The reports have print styles, so a cashier can print the daily report.

**Public menu and QR gate (A11).**
- `/t?key=…&table=…` (route handler): compares `key` with the `scan_key` setting in constant time; on a match sets a signed, HttpOnly `origin_table` cookie (table label, 4 hours) and redirects to `/menu`; otherwise to `/scan` with a message.
- `/menu` shows the table label from that cookie ("Origin | Table 12"), else "Origin | Standby".
- `/scan` uses `html5-qrcode` from npm (A12), only accepts URLs on this site's own host with `/t`, never navigates elsewhere.
- Admin gets a "rotate scan key" action and a printable QR sheet for all tables on `/admin/qr` (needed for go-live, phase 9).
- `/menu` is open to anyone; the scan only labels the table and enables the guest buttons (section 7).

**Theme and components.** Tailwind v4 with the `@tailwindcss/turbopack` loader (the Next 16 way); shadcn/ui components copied into `src/components/ui/` and restyled to the design system in section 3: button, card, input, label, select, table, badge, tabs, dialog, alert-dialog, dropdown-menu, popover, sheet (the sidebar drawer on tablets), sonner (toasts), separator, skeleton, tooltip, toggle-group. No TanStack Table and no form library: the tables are small and native forms with Server Actions are enough. Icons: `lucide-react` on new pages; Font Awesome stays on the legacy pages.

## 3. Design system

Source: the Omniversity Admin guidelines (2026-12-21), adapted to Origin. We take their **structure, density, states, feedback and accessibility rules**. We keep **Origin's fonts and colours**: the guidelines' Space Grotesk, IBM Plex Mono and blue accent are not used.

### 3.1 Principles we adopt

1. **One goal per page.** The page header names it and at most one primary button does it. Examples: the daily report's goal is "how did this day go", and its primary action is **Download CSV**; on Staff and access it is **Add staff**. Anything else is an outline button or sits in a row menu.
2. **A fixed spine.** A left sidebar holds navigation, the signed-in person and the theme switch, so pages never repeat them. Groups: **Reports** (Daily, Kitchen, Receipts), **People** (Staff and access), **System** (Backups, QR codes), and at the bottom **Open cashier** and **Open kitchen screen**. It shows only what the role may open: a cashier sees Daily and Open cashier. 232px wide, a 64px icon rail below 1280px, and a drawer (shadcn sheet) below 900px, since the restaurant uses tablets.
3. **Dense but calm.** Small type, quiet colour, 48px table rows (the guidelines' 52px trimmed slightly for tablets in landscape), 16px gutters, 1280px max content width. Brand tan appears only where something is interactive or selected, so the data stands out.
4. **Show, then let them act.** Lists come with search and filters. Figures sit in metric cards. Quick choices (row actions, filters) open in a popover; anything consequential (add staff, reset PIN, rotate the QR key, delete) opens in a dialog that must be finished or cancelled.
5. **Fast, honest feedback.** Reversible edits change the screen at once (`useOptimistic` with the Server Action) and roll back with an explanation if refused. Actions with real consequences show a busy button and wait for the server's verdict (section 3.5). A toast confirms; the screen never says "An error occurred".

### 3.2 Typography (the fonts already in the codebase)

The guidelines pair a sans for content with a mono for labels. Origin's equivalent pair is **Oswald** (already self-hosted, weights 500–700) for labels and headings, and the **system sans** the legacy pages use for body text and figures. No new font is loaded.

| Role | Style | Used for |
|---|---|---|
| Page title | Oswald 600, 26px, uppercase, tracking .02em | One per page, matches the sidebar label |
| Section title | Oswald 500, 18px, uppercase, tracking .04em | "Completed orders", "Kitchen vs sales" |
| Card title / kicker | Oswald 500, 11–12px, uppercase, tracking .08em, muted | Metric labels, card headers, sidebar group labels |
| Table header | Oswald 500, 11px, uppercase, tracking .08em, muted | Column headers |
| Button / tab / nav item | Oswald 500, 13px, uppercase, tracking .06em | Matches the legacy buttons' look |
| KPI value | System sans 700, 26px, tabular figures | The number in a metric card |
| Body | System sans 400, 14px/1.55 | Table cells, dialog text, toasts |
| Data | System sans 400, 13px, tabular figures | Times, amounts, counts, IPs; amounts right-aligned |

Rules from the guidelines: labels are uppercase only at label sizes, never below 11px (Oswald is condensed, so we keep one step above the guidelines' 10px floor); names, sentences and toasts are sentence case; every figure uses `font-variant-numeric: tabular-nums` so columns of Birr line up.

### 3.3 Colour

Neutral-first, one interactive hue. Origin's tan replaces the guidelines' blue. Contrast was measured for every pairing; light mode needs darker variants of the legacy colours, which fail on white.

| Token | Dark | Light | Use |
|---|---|---|---|
| `bg` | #0a0a0a | #f5f5f5 | Page ground |
| `bg-2` | #111111 (legacy `--dark-card`) | #ffffff | Cards, sidebar, table body |
| `line` / `line-2` | #262626 / #1c1c1e | rgba(20,20,20,.16) / .08 | Control borders / structural hairlines |
| `text` / `muted` / `muted-2` | #fafafa / #9a9a9a / #6a6a6a | #1a1a1e / #55555c / #7a7a80 | Body / labels / non-essential meta only |
| `accent` | #c5b395 (legacy tan, 9.2:1 on cards) | #7a6440 (5.6:1 on white) | Active nav bar, active tab underline, focus ring, links, selected filter, first chart series |
| `on-accent` | #000 (10.3:1 on tan) | #fff | Text on the one primary button |
| `ok` | #2ecc71 (legacy ready-green, 9.0:1) | dot only; label stays `text` | "Ready", "Active", "Matches" |
| `err` | #d9534f (legacy danger, 4.8:1 on cards) | #b33a36 (5.9:1) | Destructive buttons, errors, "Missing photo" |
| `warn` | #ffc371 | #9a6a34 | "Difference", "Inactive", "Deleted item" |

Status triplets (`ok`/`ok-bg`/`ok-line` and so on) follow the guidelines' values, with `ok` taken from Origin's green. Status is **always a word in a badge** with a coloured dot, never colour or an icon alone. In light mode the badge label stays `text` and only the dot is coloured, because the light status hues miss 4.5:1 on their tinted fills.

### 3.4 Layout and surfaces

- Spacing steps: 4, 8, 10, 14, 16, 18, 22, 34 (guidelines). Main area: 34px top padding and 22px sides; 22px below the page header.
- Cards: radius 12, 18px padding. In dark mode they use a `line-2` outline with no shadow; in light mode a white fill with a hairline and a soft shadow. Controls radius 8, badges radius 6, counts radius pill.
- **Page header:** breadcrumbs, the title, a one-line scope in muted text ("21 Dec 2026, Addis time · 143 orders"), and the actions on the right.
- **Metric cards:** four per row, at most eight per page; extra totals go in a single Totals card. Each figure carries context: the daily report shows the change against the previous period of the same length ("+12% vs previous day"). In light mode only the arrow takes the up/down colour.
- **Tables:** sticky header, 48px rows, `line-2` separators, hover fill, figures right-aligned in tabular type. Columns that are only nice to have drop out on narrow cards (a container query on the card, not the viewport). Every empty table says what is filtered and how to clear it. A row menu sits behind an ellipsis button.
- **Filters** (payment method, bank, view) are a toggle group that writes to the URL query, so a filtered view can be bookmarked and the back button works. Tabs do the same (the login monitor's three views).

### 3.5 States, feedback and motion

- **Hover:** a `hover` fill or a stronger border. **Focus:** always a solid 2px `accent` ring with a 2px offset. **Selected:** `hover` fill, weight 600, and an accent bar or underline. **Disabled:** 45% opacity. **Pending (optimistic):** 50% opacity; a rolled-back row flashes `err-bg`.
- **Optimistic** (reversible, high-confidence): staff colour, rename, login-log row delete (with a 6-second Undo that simply does not send the delete until the toast closes).
- **Busy button, then toast** (consequences someone must see): add staff, reset PIN, activate or deactivate (logs the person out), delete staff, kitchen quick-remove, delete a whole log view, rotate the QR key, download backup.
- **Toasts** (sonner): bottom-right, at most three, 4 s (6 s with Undo), pause on hover, errors announced with `role="alert"`. No toast for what the screen already shows.
- **Skeletons** in `loading.tsx`, shaped like the real cards, only for loads over about 300 ms.
- **Motion:** 100–200 ms ease-out for feedback (press scale .97, popover scale-in, toast slide-up, removed row fade). Nothing animates on data refresh. `prefers-reduced-motion` cuts all of it.

### 3.6 Writing

- Address staff as "you", short and specific: "Couldn't deactivate Abel. You can't deactivate your own account." Never "An error occurred" or "Submit".
- Buttons are a verb plus an object: "Add staff", "Reset PIN", "Download CSV", "Rotate QR key".
- No emoji, no exclamation marks.
- Restaurant nouns, matching the cashier screen: orders, tables, waitresses, cashiers, kitchen, receipts, tips.
- Amounts are "1,250 Br"; times are Addis local, 24-hour ("14:05"), as on the cashier screen. Ranges read "1–25 of 496".

### 3.7 Not adopted

- **Command palette (Ctrl+K):** the admin has seven pages; the sidebar is enough.
- **Sparklines and chart cards:** no legacy page had charts. Change-vs-previous text gives the context without them; charts can come later if you ask.
- **Bulk row selection:** no Origin list needs bulk actions except the login log, which already has "delete this view".
- **The public menu** keeps Origin's own look (dark, tan, Oswald, photos). It takes only the foundations: type scale, contrast, focus, reduced motion and the writing rules. The admin layout and density rules are for staff pages.

### 3.8 How it is enforced

- The tokens live in one file (`app/theme.css`) as CSS variables mapped into Tailwind v4's `@theme`, so shadcn components and pages use names (`bg-card`, `text-muted`, `ring-accent`), never raw hex values.
- A small set of Origin wrappers carries the rules once: `PageHeader`, `MetricCard`, `StatusBadge`, `DataTable` (sticky header, empty state, container-query columns), `FilterGroup` (URL-backed), `ConfirmDialog`.
- A unit test checks the WCAG contrast of every text/background token pair in both themes (at least 4.5:1, or 3:1 for the focus ring and large text), so a later colour change can't quietly break readability.
- The browser pass at the end of phase 6 checks both themes, keyboard-only use (focus always visible) and tablet width.

## 4. Report logic to pin down

These definitions are inferred and are checked against the per-day fixtures (`data/fixtures/daily-totals.json`) before the pages are built:

- **Day:** an Addis calendar day of `completed_at` for completed orders; of `cancelled_at` for rejected orders; of `at` for `order_events`.
- **Items total / tips / grand total:** sums over completed orders (grand = items + tip, already verified for all 13,100 orders).
- **By payment method:** split payments count each method's own amount; the method filter's sum uses that amount, not the order total.
- **Removed items:** `order_events` of kind `item_removed` and `qty_reduced` in range, with value.
- **Kitchen vs sales:** per menu item, quantity in `kds_log` (ready in range) vs quantity sold on completed orders in range, for kitchen items only. Imported history has kitchen rows for deleted orders and items (6 and 83 rows): shown, flagged, not hidden.
- **Cook time:** `prep_seconds` average and maximum, ignoring null.
- **Receipts:** bank payments (methods with `needs_receipt`) on completed orders, using the phase 3 `needs_receipt` rule for "without a photo"; amounts from the payment split.

## 5. Work order

1. **Foundation** (one commit each): Tailwind v4 + shadcn init with the Origin design system (section 3: tokens, the contrast test, the Origin wrappers); fonts; theme cookie; `getPageStaff`; `/login`; `(staff)` and `(public)` layouts with the shared header (name, role, links between pages, theme toggle). Rewrites move from `/coming-soon` to the new routes; `/coming-soon` stays for anything not built yet.
2. **Daily report** domain + page + CSV button. Fixture check: 10 or more sample days match to the cent, including a day with split payments and a day with cancellations.
3. **Kitchen report** with quick-remove (admin).
4. **Receipts report** with thumbnails through `receipt_image`.
5. **Staff and access** with all `staff_manage` actions and login monitor.
6. **Backups page** on top of phase 5's `listBackups` and download.
7. **Public menu, QR gate, guest buttons, QR sheet.**
8. `PORT_PLAN.md` update, then a browser pass of every page in both themes, as admin, cashier, waitress (refused) and kitchen (redirected), on the data copy, desktop and tablet widths.

Each step ships with its tests and passes `tsc`, `eslint`, `vitest` and `next build` on its own.

## 6. Tests

- **Domain:** each report function on seeded data (split payments, tips, cancellations, removed items, deleted menu items, empty ranges, range limits, Addis midnight edges).
- **Fixtures:** report totals equal `daily-totals.json` for 10+ days. Runs only when the local real-data copy exists (it is gitignored), skipped with a visible note otherwise.
- **Access:** every page and action as each role, with no session, and with an expired session.
- **Actions:** every Server Action's role check, validation and legacy error codes; destructive actions need confirmation in the UI.
- **QR gate and guest buttons:** right key, wrong key, missing table, foreign URL in the QR, cookie expiry, key rotation invalidates old cookies; buttons refused without a table cookie, one open request per table and type, cooldown, per-IP limit.
- **Pages:** `next build` plus a server-rendered HTML smoke test for each route (status, key figures present). No browser automation (section 7).

## 7. Decisions

Answered 2026-12-21:

1. **Installs: yes.** `tailwindcss`, `@tailwindcss/turbopack`, `tw-animate-css`, `radix-ui`, `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`, `sonner`, `html5-qrcode`, and shadcn component source from ui.shadcn.com.
2. **Menu access: open to anyone.** `/menu` needs no scan. Scanning a table QR only sets the table label (and unlocks the guest buttons below). `/scan` stays for guests whose camera app cannot open the QR link.
3. **Guest buttons: add both.** "Call waiter" and "Ask for the bill" appear on `/menu` only with a valid `origin_table` cookie. They insert a `requests` row (`type` "Call Waiter" or "The Bill", the table label), which the cashier screen already shows as pills. Abuse limits: at most one open request per table and type (a repeat tap answers "already sent"), a 60-second cooldown per table, and a per-IP limit through the existing lockout counter. The cookie is signed, so a table label cannot be forged without the scan key. Rotating the scan key ends every table session.
4. **Receipt photos: keep forever.** No purge job; the "delete themselves" line is dropped from the receipts page. The `receipts_last_purge` setting is left unused. Disk use is shown on the backups page.

5. **No Playwright.** Pages are tested on the server (domain, access, actions, rendered HTML), plus a manual browser pass of every page as each role in both themes.
