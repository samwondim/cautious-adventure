# Phase 6 plan: server-rendered pages with shadcn/ui

Status: **planned, decisions answered 2026-12-21** (Playwright still open). This will move into `PORT_PLAN.md` (as section 18) once the phase 5 work, which is editing that file now, is merged. It follows the hybrid choice (section 15, option C).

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
- `/menu` is open to anyone; the scan only labels the table and enables the guest buttons (section 6).

**Theme.** Tailwind v4 with the `@tailwindcss/turbopack` loader (the Next 16 way), shadcn/ui components copied into `src/components/ui/`, CSS variables seeded from the legacy palette (`--brand-tan` #c5b395 as primary, `--danger` #d9534f as destructive, `--ready-green` #2ecc71 as success, #111 dark card). Oswald for headings through `next/font/local` from the already-installed `@fontsource/oswald`. Dark and light, remembered in a cookie so the server renders the right theme with no flash (the legacy pages used `localStorage` key `originReportTheme`; we read it once and migrate). Icons: `lucide-react` (shadcn default) on new pages; Font Awesome stays for legacy pages.

**shadcn components used:** button, card, input, label, select, table, badge, tabs, dialog, alert-dialog (every destructive action), dropdown-menu (staff row actions), sonner (toasts), separator, skeleton, tooltip, toggle-group (filters), calendar + popover only if the native date input proves poor on the tablets. No TanStack Table, no form library: the tables are small and native forms with Server Actions are enough.

## 3. Report logic to pin down

These definitions are inferred and are checked against the per-day fixtures (`data/fixtures/daily-totals.json`) before the pages are built:

- **Day:** an Addis calendar day of `completed_at` for completed orders; of `cancelled_at` for rejected orders; of `at` for `order_events`.
- **Items total / tips / grand total:** sums over completed orders (grand = items + tip, already verified for all 13,100 orders).
- **By payment method:** split payments count each method's own amount; the method filter's sum uses that amount, not the order total.
- **Removed items:** `order_events` of kind `item_removed` and `qty_reduced` in range, with value.
- **Kitchen vs sales:** per menu item, quantity in `kds_log` (ready in range) vs quantity sold on completed orders in range, for kitchen items only. Imported history has kitchen rows for deleted orders and items (6 and 83 rows): shown, flagged, not hidden.
- **Cook time:** `prep_seconds` average and maximum, ignoring null.
- **Receipts:** bank payments (methods with `needs_receipt`) on completed orders, using the phase 3 `needs_receipt` rule for "without a photo"; amounts from the payment split.

## 4. Work order

1. **Foundation** (one commit each): Tailwind v4 + shadcn init with the Origin theme; fonts; theme cookie; `getPageStaff`; `/login`; `(staff)` and `(public)` layouts with the shared header (name, role, links between pages, theme toggle). Rewrites move from `/coming-soon` to the new routes; `/coming-soon` stays for anything not built yet.
2. **Daily report** domain + page + CSV button. Fixture check: 10 or more sample days match to the cent, including a day with split payments and a day with cancellations.
3. **Kitchen report** with quick-remove (admin).
4. **Receipts report** with thumbnails through `receipt_image`.
5. **Staff and access** with all `staff_manage` actions and login monitor.
6. **Backups page** on top of phase 5's `listBackups` and download.
7. **Public menu, QR gate, guest buttons, QR sheet.**
8. `PORT_PLAN.md` update, then a browser pass of every page in both themes, as admin, cashier, waitress (refused) and kitchen (redirected), on the data copy, desktop and tablet widths.

Each step ships with its tests and passes `tsc`, `eslint`, `vitest` and `next build` on its own.

## 5. Tests

- **Domain:** each report function on seeded data (split payments, tips, cancellations, removed items, deleted menu items, empty ranges, range limits, Addis midnight edges).
- **Fixtures:** report totals equal `daily-totals.json` for 10+ days. Runs only when the local real-data copy exists (it is gitignored), skipped with a visible note otherwise.
- **Access:** every page and action as each role, with no session, and with an expired session.
- **Actions:** every Server Action's role check, validation and legacy error codes; destructive actions need confirmation in the UI.
- **QR gate and guest buttons:** right key, wrong key, missing table, foreign URL in the QR, cookie expiry, key rotation invalidates old cookies; buttons refused without a table cookie, one open request per table and type, cooldown, per-IP limit.
- **Pages:** `next build` plus a server-rendered HTML smoke test for each route (status, key figures present). No browser automation unless Playwright is approved (section 6).

## 6. Decisions

Answered 2026-12-21:

1. **Installs: yes.** `tailwindcss`, `@tailwindcss/turbopack`, `tw-animate-css`, `radix-ui`, `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`, `sonner`, `html5-qrcode`, and shadcn component source from ui.shadcn.com.
2. **Menu access: open to anyone.** `/menu` needs no scan. Scanning a table QR only sets the table label (and unlocks the guest buttons below). `/scan` stays for guests whose camera app cannot open the QR link.
3. **Guest buttons: add both.** "Call waiter" and "Ask for the bill" appear on `/menu` only with a valid `origin_table` cookie. They insert a `requests` row (`type` "Call Waiter" or "The Bill", the table label), which the cashier screen already shows as pills. Abuse limits: at most one open request per table and type (a repeat tap answers "already sent"), a 60-second cooldown per table, and a per-IP limit through the existing lockout counter. The cookie is signed, so a table label cannot be forged without the scan key. Rotating the scan key ends every table session.
4. **Receipt photos: keep forever.** No purge job; the "delete themselves" line is dropped from the receipts page. The `receipts_last_purge` setting is left unused. Disk use is shown on the backups page.

Still open:

5. **Playwright** (about 150 MB browser download) for automated page tests, or server-side tests plus a manual browser pass? Default until decided: no Playwright.
