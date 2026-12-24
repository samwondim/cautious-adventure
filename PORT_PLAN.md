# Origin Restaurant: porting plan (PHP to Next.js)

> **Status: port closed on 2026-12-24 by the owner's decision.** All phases (1 to 9a) are built and pushed. The first run on the server is still to be done with `DEPLOY.md`. Two things found or left for afterwards: the server stack uses PostgreSQL 14, which stopped receiving fixes on 2026-11-12 and should move to 18 before real use, and `/api/legacy` can go once the old system is no longer needed as a way back. The next stage, a multi-tenant ERP, is designed in a separate document: https://claude.ai/artifact/MzSnDApXP2Jz72PmMjJf38

This plan is built only from what we have:

- the frontend (`origin.zip`: 9 HTML pages, 10 JS files, assets)
- the data snapshot (`snapshot_manual_2026-12-18_110032.json`: 7 tables)
- the receipt photos (`private_receipts.zip`: 379 JPEGs)

There is no PHP source and no access to the live database. Every backend behaviour below is reconstructed from the JavaScript, the UI copy, and the data.

Companion documents:

- [origin-port-audit.md](origin-port-audit.md): the 31 endpoints, their contracts, and the risk list. Items are referred to below as **A#** (audit section 3).
- [origin-schema-inferred.sql](origin-schema-inferred.sql): the legacy schema as inferred from the snapshot.

---

## 1. Goals and non-goals

**Goals**

1. A Next.js application that does everything the current system does: cashier, waitress, kitchen screen (KDS), staff admin, reports, backups, and the public menu.
2. All historical data from the snapshot carried over, with totals that match the source to the cent.
3. The server enforces every rule the current frontend only hides (A4 to A11).
4. The bugs found in the audit are fixed (A14 to A20).

**Non-goals for the first release**

- Customer self-ordering from the public menu. The data has no customer orders (`source` is always `manual`), and the frontend has no ordering UI. This can be added later.
- OCR on receipt photos. Every receipt row has `ocr_status = 'off'`. The columns are carried over, but no OCR is built.
- A visual redesign. Pages keep their current look until they are converted to React.

---

## 2. Constraints that shape the plan

| Constraint | Consequence |
|---|---|
| No PHP source | Business rules come from client code, error codes, and UI copy. Where those are silent, this plan picks a default and lists it in section 12. |
| No live DB, snapshot taken 2026-12-18 11:00 +03:00 | Orders made after that time are not in the snapshot. **Decided:** go live from this snapshot and accept the gap. |
| No staff table, PINs, or roles in the export | Staff are rebuilt from IDs and names (section 5.3). Everyone needs a new PIN before first login. |
| No `uploads/menu/` folder | The 8 menu items that have `image` set have lost their photos. They must be re-uploaded or set to no photo. |
| Snapshot holds `master_reset_pin_hash` and `scan_key` | Treat the JSON as a secret. Rotate `scan_key` at go-live. |
| Camera features (`getUserMedia`, QR scan) | The app must be served over HTTPS, including on the local network. |
| `LICENSE.txt` forbids derivative works without written permission | **Decided:** the user is the owner and has the right to port and deploy. |

---

## 3. Target architecture

**Stack**

- **Next.js** (App Router, TypeScript, Node runtime only, no Edge runtime).
- **PostgreSQL** through `postgres` (postgres.js), with **Drizzle ORM** and `drizzle-kit` migrations (section 25). Until phase 9a it was SQLite, and the sections written before then describe it that way.
- **zod** to validate every request body.
- **bcryptjs** for PINs. The legacy hash uses the `$2y$` prefix, which is the same algorithm as `$2b$`. Normalise the prefix before comparing.
- **Sessions:** a server-side `sessions` table plus an HTTP-only, SameSite=Strict cookie. Server-side sessions are needed so that deactivating a staff member logs them out "within seconds", as `admin.html` promises.
- **Files:** `storage/receipts/` and `storage/menu/` outside `public/`, served only through authenticated route handlers. This replaces the `.htaccess` deny rule in the receipts folder.
- **Realtime:** polling first, at the same intervals as today, so the legacy pages keep working. Then server-sent events (SSE) replace polling (phase 7).
- **Tests:** Vitest for unit, contract and import tests; Playwright for end-to-end runs against the legacy pages.

**Keeping the legacy frontend working during the port**

The legacy pages call relative URLs such as `api/get_orders.php` and expect specific JSON. The new app serves those pages unchanged from `public/`, minus `net.js`. A rewrite maps the legacy URLs onto new route handlers:

```js
// next.config.ts (the first rule is confirmed working in phase 2)
rewrites: async () => [
  { source: '/api/:name.php',         destination: '/api/legacy/:name' },
  { source: '/report.html',           destination: '/reports/daily' },
  { source: '/kds_report.html',       destination: '/reports/kitchen' },
  { source: '/receipts_report.html',  destination: '/reports/receipts' },
  { source: '/admin.html',            destination: '/admin' },
  { source: '/backup.html',           destination: '/admin/backups' },
  { source: '/backup_download.php',   destination: '/api/legacy/backup_download' },
]
```

This makes the backend replaceable before any page is rewritten. Each page can then move to React without changing its URL.

**Directory layout**

```
erp/
  app/
    api/legacy/[name]/route.ts     # dispatches to handlers in src/server/legacy/*
    api/v1/...                     # new typed API used by React pages (phase 8)
    (staff)/cashier/page.tsx       # React versions, phase 8
    (staff)/kds/page.tsx
    reports/{daily,kitchen,receipts}/page.tsx   # server components, phase 6
    admin/page.tsx, admin/backups/page.tsx
    menu/page.tsx                  # public menu (replaces index.html)
  public/                          # legacy HTML/JS/assets, served as-is until replaced
  src/
    db/schema.ts, db/client.ts, db/migrations/
    server/auth/                   # sessions, PIN check, lockout, roles, CSRF
    server/legacy/                 # one module per legacy endpoint
    server/domain/                 # orders, payments, receipts, kds, menu, staff, reports
    server/files/                  # receipt and menu image storage
  scripts/
    import-snapshot.ts             # snapshot JSON -> PostgreSQL
    verify-import.ts               # counts and totals check
  storage/{receipts,menu,backups}/ # outside public, git-ignored
  tests/{unit,contract,e2e}/
```

Route handlers stay thin. The rules (price lookup, totals, reject window, scoping) live in `src/server/domain/`, so the legacy API and the new `/api/v1` API share one implementation.

---

## 4. Data model

The new schema keeps the legacy table and column names wherever it can, so the import and the legacy JSON shapes map one-to-one. The changes are:

| Change | Why |
|---|---|
| Money columns become integer **cents** (`price_cents`, `grand_total_cents`, …) | The legacy data stores money as text decimals. Integers avoid rounding drift in reports and splits. |
| Datetimes stored as **UTC ISO-8601** text | Legacy times are naive Addis local time (UTC+3, no DST). API responses include the offset (A19). |
| New **`staff`** table: `id, name (unique), pin_hash, role, color, active, last_login_at, last_active_at, created_at, deleted_at` | It is missing from the export but referenced everywhere. Soft delete keeps names on past orders, as the admin UI promises. |
| New **`sessions`** table | Server-side sessions with revocation. |
| New **`login_log`** table: `id, at, event (login, logout, failed), staff_id, username, device, ip, note` | Feeds the admin login monitor. Wrong PINs are never stored, as the UI promises. |
| New **`login_attempts`** table (or in-memory limiter) | Lockout per username and per IP (A9). |
| New **`backups`** table: `id, kind (snapshot or autolog), file, created_at, size` | Feeds the backup page. |
| New **`order_events`** table: `id, order_id, order_item_id, kind (item_removed, qty_reduced, order_rejected), qty, value_cents, reason, staff_id, at` | Feeds the "Removed Items" and "Rejected / Cancelled" report sections, and records who cancelled an order. Legacy `cancelled_by_id` was never filled. |
| `orders.cancelled_by_id`, `cancelled_at` actually written | Same reason. |
| `settings` keeps key/value, plus typed accessors in code | Legacy keys are kept. The hard-coded business rules move here (section 9). |
| `requests` gets `created_at`, `cleared_at` | The table is empty, and these columns are needed if customer requests are ever added. |
| `kds_log` stays **without foreign keys** | It is a history log, and legacy rows point to deleted orders (6 rows) and items (83 rows). |
| Real foreign keys elsewhere: `order_items.order_id`, `order_items.menu_item_id` (nullable), `payment_receipts.order_id`, `orders.waiter_id`, `orders.completed_by_id`, `payment_receipts.captured_by_id` | Integrity the legacy database did not enforce. |
| Indexes on `orders(status, created_at)`, `orders(waiter_id, status)`, `order_items(order_id)`, `order_items(kds_status)`, `kds_log(ready_at)`, `payment_receipts(order_id)` | Polling and report queries. |

`table_no` stays free text. The data mixes table numbers with delivery companies (`Klik`, `KLIK`, `Lomi`, `LOMI`, `Beu`) and other labels (`Out`, `Takeaway`, `6 floor`). The import keeps the values as they are. Normalising them (for example merging `KLIK` and `Klik`) is a separate, optional step (section 12).

---

## 5. Data import

### 5.1 Pipeline

`scripts/import-snapshot.ts <snapshot.json> <receipts-dir>`:

1. Create a fresh database from the Drizzle migrations.
2. Create `staff` rows (5.3).
3. Load `menu_items`, then `orders`, `order_items`, `kds_log`, `payment_receipts`, `settings` and `requests`, all in one transaction, keeping the original IDs.
4. Convert values as it goes: decimal text becomes cents; local datetimes become UTC; `0` and `1` become booleans; empty strings become null where the column means "missing".
5. Copy the receipt files into `storage/receipts/`, checking that each `image_path` exists (all 379 matched in the audit).
6. Set `image` to null for the 8 menu items whose photos are missing, and log their names.
7. Mark the 9 orders still `pending` in the snapshot for review. They were open at export time.
8. Run `verify-import.ts` (5.2). The import fails if any check fails.

The script is idempotent: it always builds a new database file and never changes an existing one.

### 5.2 Verification (acceptance criteria for the import)

| Check | Expected (from the audit) |
|---|---|
| Row counts | orders 13,100; order_items 33,624; menu_items 40; kds_log 14,657; payment_receipts 379; settings 18; requests 0 |
| Status split | completed 12,916; cancelled 175; pending 9 |
| Sum of `price × quantity` per order | equals `items_total` for every order (0 mismatches today) |
| `items_total + tip` | equals `grand_total` for every order (0 mismatches) |
| Split payments | `amount_1 + amount_2 = grand_total` (0 mismatches) |
| Receipt files | 379 present, 0 missing, 0 extra |
| Per-day totals | match the same totals computed straight from the JSON. These become fixtures for the report and CSV tests. |
| Known anomalies kept and reported | 13 receipts whose `expected_amount` differs from the order total; 83 `kds_log` rows pointing at deleted items |

### 5.3 Rebuilding staff

| Legacy ID | Name | Seen as | Proposed role |
|---|---|---|---|
| 1 | Abel | completed orders | cashier |
| 3 | Leul | completed orders | cashier |
| 4 | Elias | completed orders (8,408) | cashier |
| 6 | Belete | completed orders | cashier |
| 17 | Belete | completed orders, receipts captured | cashier; a different person from ID 6 (decided), renamed `Belete (17)` |
| — | Kitchen | only as a name in `kds_ready_by` (11,109 items), no ID anywhere | new `kitchen` role that can only use the KDS endpoints (legacy roles were admin, cashier, waitress, so this account was probably a cashier); created with a new ID |
| 10 | Netsanet | waiter (8), completed 1 | waitress |
| 11 | Addisu | waiter | waitress |
| 12 | Netsi | waiter | waitress |
| 13 | Abelx | waiter, completed 1, receipt sender | waitress |
| 15 | Bilal | waiter | waitress |

IDs 2, 5, 7, 8, 9, 14 and 16 never appear. They are probably deleted or unused accounts, and are not created. All rebuilt accounts start **inactive with no PIN**. **None of them is admin (decided).** A one-time bootstrap command creates a **new admin account** with its own PIN. That admin then sets PINs for everyone else through the normal admin screen.

`staff.name` is unique in the new schema. IDs 6 and 17 are **two different people named Belete (decided)**. The import keeps both, and names ID 17 `Belete (17)`. The admin can rename it to something staff recognise.

Names in `kds_ready_by` and `ready_by` (for example `test`, `testicle`) are free text and are kept as history. Excluding them from kitchen reports is a decision in section 12.

---

## 6. API: reimplementing the 31 legacy endpoints

Every handler: validates the body with zod; checks the session and role; runs the domain rule in a transaction; returns the legacy JSON shape and legacy error codes. Those codes are what the frontend maps to messages, so they must stay the same. Every POST also needs a CSRF check (6.3).

**Roles:** A = admin, C = cashier, W = waitress, K = any logged-in staff. A new `kitchen` role (5.3) can only call `login`, `logout`, `kds_orders`, `kds_ready` and `kds_recent`.

| Endpoint | Roles | Server rules to add (beyond today's contract) |
|---|---|---|
| `login` | public | Lockout by username and IP (`too_many_attempts`). Bcrypt check. Write `login_log`. Create the session. |
| `logout` | K | Delete the session and log it. |
| `get_menu` | K | — |
| `get_orders` | K | **W sees only `waiter_id = self`** (A7). Compute `age_seconds` on the server. Compute `needs_receipt` from `no_receipt_names`. Include `waitress_manual`. |
| `get_completed` | K | W scoped (A7). Limit to the current day or a cursor, instead of the full list every 5 seconds (A18). |
| `get_requests`, `clear_request` | A, C, W | Waitresses included: the legacy page polls requests for every role and shows the pills to all |
| `get_waiters` | A, C | Active waitresses only. |
| `waitress_manual_toggle` | A, C | Writes setting `waitress_manual_order`. |
| `no_receipt_names` | GET K, POST A, C | Trim the list and cap its length (`list_too_long`). |
| `manual_order` | A, C; W only if `waitress_manual_order = 1` | **Look up price and name from `menu_items` by `menu_item_id`; ignore the client price** (A4). Custom items come only from the configured list (section 9). Reject a table with an open order (`table_in_use`, include `table_no` and `waiter_name`). Require a waiter when any waitress is active (`waiter_required`). W orders get `waiter_id = self`. |
| `update_order` `add_items` | A, C; W if manual on and own order | Same price lookup. Only on pending orders (`order_not_editable`). |
| `update_order` `remove_item` | A anytime; C within the reject window | Write an `order_events` row. Recompute totals. |
| `update_order` `update_qty` | A | Write an `order_events` row. |
| `delete_order` | C within 300 s of `created_at` (server clock); after that A, or C with a valid admin PIN | Admin PIN tries count toward lockout. Set `status = cancelled`, `cancelled_by_id`, `cancelled_at`. Append the auto-log (6.4). |
| `complete_order` | A, C | **Recompute the total on the server**, compare with `sum(payment_amounts)`, reject if off by more than 0.5 Br (A5). At most 2 methods from the configured list. A bank method needs a receipt row unless the user is admin or the order is in `no_receipt_names`. `tip > 0` requires `tip_waiter`. Store `completed_by_*`. Append the auto-log. |
| `receipt_upload` | K (W own orders only) | Check type and size (JPG, PNG, WEBP). Use a random filename in the legacy `rc_YYYYMMDD_HHMMSS_<hex>.jpg` format. |
| `receipt_submit` | W own order | Check a receipt exists for each method. Set `receipt_sent_at` and `receipt_sent_by`. |
| `receipt_image` | K (W own orders only) | Stream the file from storage with `Cache-Control: private`. |
| `export_csv` | A, C | Columns set in section 16 (the daily report's "Completed Orders" table plus one column pair per payment). Phase 6 should reuse the same query for the report. |
| `reset` | A + master reset PIN | Take a snapshot first, inside the same operation, and refuse if it fails. Then delete orders, items, requests and receipts. Write a log entry. |
| `toggle_stock`, `toggle_public`, `kds_menu_settings`, `save_menu_item`, `delete_menu_item` | A, C (confirm) | Validate colour hex, price ≥ 0, and image type and size. `delete_menu_item` soft-deletes, so historical items keep their link. |
| `kds_orders` | K | Pending items not in drink categories, with server-computed `age_seconds` and `wait_seconds`. |
| `kds_ready` | K | Only on pending orders (`order_not_editable`). Write `kds_log`. Return `order_done`. **New batch form `{order_id, ready: false}`** for recall, in a single transaction (A16). The single-item form is kept for compatibility. |
| `kds_recent` | K | Recently finished orders, with `can_undo` only while the order is still pending. |
| `kds_quick_remove` | A | Delete one `kds_log` row and write a log entry. |
| `staff_manage` | A | Existing error codes. Cannot edit or delete self (`cannot_edit_self`). Cannot delete the last admin. PIN must be 4 to 6 digits and unique (`pin_in_use`). Deactivating someone deletes their sessions. |
| `login_log_delete` | A | Supports `ids` or `all` with a view filter. |
| `backup_download` | A | Stream a fresh snapshot in the legacy JSON format (`generated_at` plus `tables`), so the format we imported from stays the backup format. |

### 6.1 Sessions

- Idle timeout: `session_limit_seconds` (300 in the snapshot). Whether that value means idle timeout or something else is not known; this plan treats it as idle timeout (section 12).
- Every API call refreshes `last_active_at`, which the admin "Last active" column reads.
- Expired or revoked sessions return `{ok:false, error:'not_authenticated'}`. The legacy pages already reload on that error.

### 6.2 Lockout

Five failed PINs per username, or twenty per IP, within 15 minutes leads to a 15-minute lockout (`too_many_attempts`). The same counter covers admin PIN tries on `delete_order` and `reset`.

### 6.3 CSRF

All state changes are POSTs from the same origin. The plan is a `SameSite=Strict` session cookie plus an `Origin` header check on every POST. This needs no frontend change, so the legacy pages work as they are. React pages also send a header token.

### 6.4 Auto-log

The backup page promises an auto-log line whenever an order is completed or cancelled. Each `complete_order` and `delete_order` appends one JSON line to `storage/backups/autolog-YYYY-MM.jsonl` after the transaction commits.

---

## 7. Pages

| Legacy page | Phase 3 (legacy page, new API) | Final form |
|---|---|---|
| `cashier.html` | Served from `public/`, `net.js` removed | React `/cashier` (phase 8) |
| `kds.html` | Same | React `/kds` |
| `index.html` (public menu) | Replaced in phase 6 by a server-rendered page reading `menu_items` where `show_public` and `in_stock` are set | `/menu`, with `index.html` rewritten to it |
| `lock.html` (QR gate) | Kept | Validate `key` against a rotated `scan_key` on the server, and set a short-lived table cookie |
| `report.html`, `kds_report.html`, `receipts_report.html` | Rebuilt as server components (phase 6); they were PHP-rendered and have no data in the zip | Same, with the legacy JS filters ported |
| `admin.html`, `backup.html` | Rebuilt as server components (phase 6) | Same |

The report pages are rebuilt from their headings, columns and summary cards (audit section 2). Their numbers are checked against the per-day fixtures from 5.2.

---

## 8. Fixes carried into the port

| Ref | Fix | Where |
|---|---|---|
| A2 | Remove `net.js`; add a test that fails if any served page references it | phase 2 |
| A4, A5 | Server-side prices and totals | `domain/orders`, `domain/payments` |
| A6 | Reject window on the server clock | `domain/orders` |
| A7 | Waitress scoping in every query that returns orders or receipts | `domain/*`, contract tests per role |
| A8 | Role table (section 6) enforced by one guard | `server/auth` |
| A9 | Lockout | `server/auth` |
| A10 | Master reset only with snapshot, PIN, and log | `domain/reset` |
| A11 | QR key checked on the server; rotate `scan_key` | phase 6 |
| A12 | Self-host fonts, Font Awesome, `html5-qrcode` (npm) and the alert sound | phase 3 (legacy pages) |
| A13 | React rendering replaces the `innerHTML` templates | phase 8 |
| A14 | Apostrophe bug: in the legacy page, change the menu buttons to `data-*` attributes and event delegation (small change to `cashier.js`) | phase 3 |
| A15 | Role enum includes `waitress` from the start | schema |
| A16 | Batch recall in `kds_ready` | phase 4, plus a small change to `kds.js` |
| A17 | 8-second timeout in `kds.js` `api()`, so a hung request cannot freeze the screen | phase 3 |
| A18 | SSE instead of polling; capped `get_completed` | done in phase 7 (sections 22.2 and 23) |
| A19 | Times returned with offsets | all handlers |

Phase 3 changes to legacy JS are kept small and listed. Everything larger waits for the React conversion.

---

## 9. Hard-coded business rules moved into settings

| Rule | Where it is today | New home |
|---|---|---|
| Category order: Chaofan, Hotdog & Steak, Drinks, Extras | `cashier.js` | `menu_categories` table with `sort_order` and `sends_to_kitchen` |
| Drinks never go to the kitchen (regex `/drink|beverage/i`) | `cashier.js` | `menu_categories.sends_to_kitchen` |
| Custom items: Foil Paper 40 Br, Take-away Bag 30 Br | `cashier.html` | `custom_items` setting (name, price), validated by `manual_order` |
| Payment methods: Cash, CBE, Telebirr, Hiyaw; bank methods need a receipt | HTML and `isBankMethod` | `payment_methods` setting (name, icon, needs_receipt) |
| Delivery names that skip receipts: Beu, Lomi | setting `no_receipt_names` | unchanged |
| Reject window 300 s | `cashier.js` | `reject_window_seconds` setting, sent to the client |
| Currency "Br", phone numbers, social links | HTML | `business_profile` setting |

The import creates these settings with the current values. Behaviour stays the same on day one.

---

## 10. Phases

Each phase ends with its acceptance check passing. Phases run in order; within a phase, the listed items can run in parallel.

| # | Phase | Delivers | Done when |
|---|---|---|---|
| 0 | Decisions | Answers to section 12 | Every blocking item in section 12 has an answer |
| 1 | Foundation **(done 2026-12-21)** | Next.js app, Drizzle schema and migrations, `import-snapshot`, `verify-import`, settings from section 9 | Import runs from scratch and every check in 5.2 passes. Result: all 15 checks pass, 87 days of totals identical. Run with `npm run db:import -- <snapshot.json> <receipts-folder>` and `npm run db:verify -- <snapshot.json>` |
| 2 | Auth **(done 2026-12-21)** | Staff bootstrap, sessions, lockout, roles, CSRF, login log; `net.js` removed | Contract tests for login, logout, lockout, expiry and deactivation pass. Result: `login` and `logout` live behind the `api/<name>.php` rewrite (checked on a built server); all tests pass; `net.js` is not in the project and a test fails if a served page references it. Create the first admin with `npm run staff:bootstrap -- --name <name>` (below) |
| 3 | Legacy pages online **(done 2026-12-21)** | Rewrites, read endpoints (`get_menu`, `get_orders`, `get_completed`, `get_requests`, `get_waiters`, `kds_orders`, `kds_recent`, `receipt_image`); self-hosted assets; small JS fixes (A14, A17) | Cashier and KDS pages load real data with no console errors; role-scoping tests pass. Result: 9 read endpoints plus `clear_request` behind the rewrite, session writes throttled to once per 30 s, fonts and icons self-hosted (`npm run vendor:assets`), A14 and A17 fixed, placeholder page for the five phase 6 URLs. Checked on a built server against a copy of the real data (`data/dev/origin-dev.db`) as admin, cashier, waitress and kitchen. The alert sound is still hotlinked. Receipt files are read from `STORAGE_DIR` (default `storage`) |
| 4 | Writes **(done 2026-12-21)** | All remaining endpoints in section 6 except `reset` and `backup_download` (phase 5) | Contract test for every endpoint and every legacy error code; the full cashier → kitchen → waitress receipt → complete flow. Result: 19 endpoints added (orders, receipts, menu, settings, kitchen, staff, login log, CSV, `menu_image`), all behind the `api/<name>.php` rewrite; the flow runs as an API test (`tests/contract/full-flow.test.ts`) and as a curl run on a built server against a copy of the real data, not in Playwright, because that needs a browser download nobody has approved. Details in section 16 |
| 5 | Backups **(done 2026-12-21)** | `backup_download`, `reset` with snapshot, auto-log (fill the `onOrderClosed` hook, section 16), the `backups` table | A downloaded backup can be re-imported with `import-snapshot` and passes `verify-import`. Receipt and menu image storage moved into phase 4. Result: export reverses every importer conversion; on the full real snapshot, import, export, re-import passes all 15 checks, 87 days of totals are identical, and orders, items, kitchen log and receipts are row-for-row equal to the legacy file. `backup_download`, `reset`, the auto-log, `npm run backup:snapshot` and `npm run reset:set-pin` are done (section 17) |
| 6 | Server-rendered pages **(done 2026-12-21, browser pass pending)** | Daily, kitchen and receipts reports, admin, backups page, public menu, QR gate and guest buttons, on the section 18.3 design system | Report numbers match the per-day fixtures for at least 10 sample days; CSV matches the daily report. Result: all 87 fixture days match to the cent (81 with split payments, 68 with cancellations), the CSV totals equal the report totals, and every page answers correctly as admin, cashier, waitress, kitchen and with no session on a built server. Details in section 19 |
| 7 | Realtime **(done 2026-12-23, real-device and proxy checks pending)**, run after phase 8 (section 22) | SSE stream of version numbers for orders, requests, menu, staff and settings, with polling kept as fallback | Two cashier tabs and one KDS see a change within 1 second; no polling while SSE is connected. Result: on a built server, two cashier streams and one kitchen stream heard each write after 236 to 252 ms, with and without `Accept-Encoding: gzip` (`scripts/live-check.ts`); in the browser pane two cashier tabs, the kitchen screen and a waitress sign-in made no request for 30 s while live, polled while the server was stopped and went live again after the restart. Details in section 23 |
| 8 | React conversion **(done 2026-12-23, real-device checks pending)** | `/cashier`, `/kds` in React, on `/api/v1`, legacy pages removed | Every line of the parity checklist (section 20) is ported or changed on purpose (section 21), no Playwright. Result: the full flow (cashier manual order, kitchen ready, waitress receipt, cashier split payment with tip) ran against the dev copy through `/api/v1` with curl and through both screens in the browser pane; every role's page access, the `.html` redirects and the API guards were checked on a built server; 1,001 tests pass. Camera, sound and full screen were not tried on a real device. Details in section 21 |
| 9 | Go-live | Deployment on the restaurant machine over HTTPS, fresh import, PINs set, `scan_key` rotated, new QR codes printed | Staff complete a full service day; first backup taken and verified. Schedule `npm run backup:snapshot` nightly (cron) and copy all of `storage/` (backups, receipt and menu photos, which snapshots do not contain) to a second disk; decide snapshot retention (about 43 MB each); set the master reset PIN with `npm run reset:set-pin`. The HTTPS proxy must not buffer `/api/v1/live` and must let it stay open (idle timeout over 15 s, ideally 120 s or more): Caddy streams by default, nginx needs `proxy_buffering off` (or honours the `X-Accel-Buffering: no` the app sends) and a long `proxy_read_timeout`. Use HTTP/2, which removes the browser's 6-connection limit, and set `TRUST_PROXY=true` (section 22.3) |

### Phase 2 notes: bootstrap and auth settings

**Create the first admin** (the imported accounts are all inactive with no PIN):

```
npm run staff:bootstrap -- --name "<name>" [--force]
```

- The PIN is read from stdin, never from the command line: type it at the hidden prompt (asked twice), or pipe it in with `printf '%s' "$PIN" | npm run staff:bootstrap -- --name Owner`. Keep it out of shell history.
- It refuses if the name is taken (any case), if the PIN is not 4 to 6 digits or is used by another active account, or if an active admin already exists. `--force` allows an additional admin.
- The database is `DATABASE_URL` (section 26). Migrations are applied first.

**Environment variables**

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | The PostgreSQL database, for example `postgres://user:password@host:5432/origin`. No default. Opened and migrated on the first request. |
| `TRUST_PROXY=true` | Set when a reverse proxy sits in front. The client IP is then the last `X-Forwarded-For` entry. Without it the app has no client address, so only the per-username lockout applies and `login_log.ip` is empty. |
| `APP_ORIGIN` | Comma-separated extra origins allowed to send POSTs, for example `https://pos.example`. The request's own host is always allowed. The first entry is also the public address written into the table QR codes (phase 6). |

The session cookie is `Secure` when `NODE_ENV=production`, so the app must be served over HTTPS (already a go-live requirement). Error statuses: `not_authenticated` and `invalid_login` 401, `not_allowed` and `bad_origin` 403, `too_many_attempts` 429; the legacy pages read the JSON body whatever the status.

---

## 11. Testing

- **Import tests:** the checks in 5.2, run in CI against a reduced fixture cut from the snapshot (the full snapshot is a secret and stays out of git).
- **Contract tests:** for each of the 31 endpoints, one test per role per main path, plus each legacy error code. These lock the JSON shapes the legacy pages need.
- **Domain unit tests:** price lookup, totals and splits (including the 0.5 Br tolerance), reject window edges (299 s and 301 s), receipt requirement matrix, table-in-use, KDS `order_done`.
- **Report fixtures:** per-day totals computed directly from the snapshot are the expected values for the report and CSV tests.
- **End to end (Playwright):** cashier manual order → kitchen marks ready → waitress uploads receipt → cashier completes with a split payment → report shows it. Run against the legacy pages in phase 4 and against React in phase 8.
- **Security tests:** a waitress cannot read another waitress's order or receipt; a cashier cannot call admin endpoints; client-sent prices are ignored; a POST from another origin is rejected; deactivation ends a live session.

---

## 12. Decisions needed

Blocking (phase 0):

1. ~~License~~ **Decided:** the user is the owner and has the right to port and deploy (2026-12-21).
2. ~~Staff~~ **Decided:** a new admin account is created at bootstrap; Abel and Elias stay cashiers; IDs 6 and 17 are two people. Still to confirm, but not blocking: the other roles in 5.3 and the kitchen-only role for the "Kitchen" account (default: as proposed).
3. ~~Data gap~~ **Decided:** go live from the 2026-12-18 11:00 snapshot. Orders after that are not carried over.

Non-blocking (defaults apply unless changed):

4. Who manages the menu: admin only, or admin and cashier? Default: both, as in the current UI.
5. `session_limit_seconds = 300`: default treats it as a 5-minute idle timeout. A kitchen screen would then need its own longer session (default 12 hours).
6. Test names in kitchen history (`test`, `testicle`): keep as history but exclude from kitchen reports by default.
7. `table_no` normalisation (`KLIK` vs `Klik`, `LOMI` vs `Lomi`): default is to keep raw values and group case-insensitively in reports.
8. The 8 menu items with lost photos: default is no photo until re-uploaded.
9. The 9 orders pending in the snapshot: default is to import as pending and let a cashier close or reject them. Eight are from the morning of the export. **#11012 (table 30, waitress Abelx) was opened 2026-12-05 and never closed**, so it is probably abandoned.
10. Hosting: default is the restaurant's own machine with a local HTTPS certificate. A cloud host would need a database other than SQLite.

---

## 13. Risks

| Risk | Mitigation |
|---|---|
| A rule the PHP enforced that the frontend never shows | Contract tests built from every legacy error code; a supervised first service day; staff feedback loop in week one |
| Report numbers differ from what staff are used to | Fixture checks against the snapshot; the CSV keeps the legacy columns |
| Staff locked out at go-live | PINs set in a session before the first shift; admin bootstrap command documented |
| Data lost after the snapshot date | Accepted (decision 3). Tell staff and the owner before go-live that history ends 2026-12-18 11:00 |
| SQLite file corruption or disk loss | Nightly snapshot to a second disk plus auto-log; restore tested in phase 5 |
| Camera features fail without HTTPS | HTTPS is a go-live requirement, tested on the actual tablets |

---

## 14. Phase 3 plan: legacy pages on the new API

**Goal:** the existing cashier and kitchen pages run unchanged, as far as possible, against the new backend and the imported data. This proves the API contracts against the real frontend before phase 4 adds the write endpoints.

**Done when:**
- an admin, a cashier, a waitress and the kitchen account can each log in;
- each sees the imported pending orders correctly scoped (the 9 pending orders, for example #13197 on table 9 for Netsi);
- the pages load with no console errors while logged in;
- every new endpoint has role and scoping contract tests.

### 14.1 What is served from `public/`

| Legacy file | Phase 3 | Why |
|---|---|---|
| `cashier.html` / `cashier.js`, `kds.html` / `kds.js`, `assets/` | Served | Their backends arrive in phases 3 and 4 |
| `net.js` | **Not copied**; its `<script>` tag is removed from every page | It is the auth bypass (A2). The phase 2 guard test starts biting once `public/` exists |
| `report.html`, `kds_report.html`, `receipts_report.html`, `admin.html`, `backup.html` | Not served; a "coming in phase 6" page answers at those URLs | They were PHP-rendered shells with no data. They are rebuilt in phase 6 |
| `index.html`, `lock.html` (public menu, QR gate) | Not served yet | Rebuilt in phase 6 with the server-side QR check (A11) |

The legacy files come from `origin.zip`, which is the only copy. They are copied in and committed once, unmodified, as a "vendor drop" commit. The fixes below go in separate commits so the diffs show exactly what changed.

### 14.2 Read endpoints

All of these use `requireStaff` and the legacy JSON shapes from the audit (section 2). Money leaves the server as Birr numbers (`cents / 100`), because the legacy JS does arithmetic on `price`. Times leave as UTC ISO strings, which `new Date()` reads correctly.

| Endpoint | Roles | Server rules |
|---|---|---|
| `get_menu` | A, C, W | Items not soft-deleted, in category order. `image` null for now (photos lost) |
| `get_orders` | A, C, W | Pending orders with items, `receipts[{id, method}]`, `needs_receipt` (from `no_receipt_names` and the payment-method settings), `age_seconds` from the server clock, `waitress_manual`. **Waitress: `waiter_id = self` only** |
| `get_completed` | A, C, W | Today's completed orders (Addis day) only, not the full history. Waitress scoped |
| `get_requests` | A, C, W | Requests not yet cleared. Waitresses included after the browser check found the page polling it for every role (403 every 5 s) |
| `get_waiters` | A, C | Active waitresses `{id, name}` |
| `kds_orders` | A, C, kitchen | Pending orders with at least one kitchen item; items with `kds_status` pending or ready, `kds_color`, `wait_seconds` from `kds_sent_at` |
| `kds_recent` | A, C, kitchen | Orders whose kitchen items all became ready in the last 2 hours, with `ready_at`, `ago_seconds`, and `can_undo` (true while the order is still pending) |
| `receipt_image` | A, C, W | Looks the file up by receipt `id` in the database (never by a path from the request), streams it from `storage/receipts` with `Cache-Control: private`. Waitress only for her own orders |

**`needs_receipt` rule (inferred from the data, built in `src/server/domain/receipt-rules.ts`).** The PHP is missing, so the matching rule was fitted to the 440 completed orders paid by CBE, Telebirr or Hiyaw since receipt capture began on 2026-12-15 (379 have a receipt photo, 61 do not). A table name is exempt when, compared case-insensitively, it starts with a name in `no_receipt_names` and that name is not followed by another letter. So `Lomi`, `LOMI 8824`, `Beu 8111` and `BEU2740` are exempt; `LOMII 8613`, `Iomi8340` and `KLIK` are not. Result: 51 orders exempt, none with a receipt; none of the 379 receipts is on an exempt order. Exact matching would wrongly require a receipt on 50 delivery orders, and a plain prefix match would exempt `LOMII 8613`, which has a receipt. Also, when no method in `payment_methods` has `needs_receipt`, no order needs one. Eleven bank orders the rule says need a receipt have none in the data (for example 8 completed by one cashier); the rule does not explain them, and phase 4 `complete_order` decides who may skip a receipt.

`clear_request` is a write but trivial. It moves into phase 3 so the request pills work end to end.

### 14.3 Changes to the legacy pages (small, listed, separate commits)

1. Remove the `net.js` script tag (A2).
2. **Self-host third-party assets (A12):**
   - fonts (Oswald, Playfair Display, Roboto Condensed) and Font Awesome 6.4 from npm packages, copied into `public/vendor/`;
   - `html5-qrcode` from npm (used in phase 6);
   - the background texture from `transparenttextures.com`;
   - the alert sound from `assets.mixkit.co`: needs your OK to download it once, or I replace it with a short tone generated in the browser (no file).
3. **A14, apostrophe bug:** the menu buttons in `cashier.js` use `data-*` attributes and one delegated click handler instead of inline `onclick` with the item name in a string.
4. **A17, kitchen freeze:** an 8-second `AbortController` timeout in `kds.js` `api()`.
5. Links to the report, admin and backup pages open the phase 6 placeholder.

Anything bigger waits for the React rebuild.

### 14.4 Backend changes found in the phase 2 review

- **Throttle session writes.** `authenticate` writes `sessions.last_seen_at` and `staff.last_active_at` on every request. A cashier screen polls about 5 endpoints every 4 to 6 seconds, so that is roughly 2 writes per second per screen. Write at most once every 30 seconds (a tenth of the idle limit when that is shorter). That makes the idle timeout up to that interval less precise, which is acceptable. **Done in phase 3**, with tests in `tests/contract/sessions.test.ts`.
- **Deployment note for phase 9:** per-IP lockout and `login_log.ip` need `TRUST_PROXY=true` behind the HTTPS reverse proxy. HTTPS is required anyway for the camera.
- **Known limit, accepted:** username lockout lets anyone who knows a username lock that person out for 15 minutes. The admin can see it in the login log.

### 14.5 Tests

- Contract tests per endpoint and role, including waitress scoping, kitchen limits, `receipt_image` refusing another waitress's receipt, and a JSON-shape test listing every field the legacy JS reads.
- A smoke test against a copy of the real imported database (never `data/origin.db` itself).
- Browser check of both pages. **Playwright needs a browser download (about 150 MB).** If you don't want that, the check runs manually in the built-in browser pane and Playwright arrives with phase 4.

### 14.6 Order of work

1. Vendor drop commit (legacy files unmodified).
2. Read endpoints, `clear_request` and session-write throttling, with tests.
3. Page fixes (14.3), one commit each.
4. Run both pages logged in as each role on a copy of the real data; fix contract gaps found.

---

## 15. shadcn/ui: where it fits

**Decided (2026-12-21): option C, hybrid.** Phases 3 and 4 keep the legacy pages. shadcn/ui and Tailwind are the design system from phase 6, and cashier and kitchen move to them in phase 8.

shadcn/ui works with Next.js 16, React 19 and Tailwind v4. It can only style pages rendered by React, so it cannot be applied to the legacy HTML pages in phase 3.

| Option | What changes | For | Against |
|---|---|---|---|
| **A. Plan as written** | shadcn/ui only in phase 8, when cashier and kitchen move to React | Fastest route to a working system on real data. The real frontend validates the API. No staff retraining at first | Legacy pages restyled twice. shadcn arrives late |
| **B. Skip legacy pages** | Build cashier and kitchen in React with shadcn/ui now, instead of phases 3 and 8 | No throwaway work on legacy pages. Typed API from the start | `cashier.js` is about 1,100 lines of behaviour (alerts, reject timer, split payments, camera receipts, waitress mode) to rebuild before anything works end to end. A visual redesign means retraining. We lose the check against the real frontend |
| **C. Hybrid (recommended)** | Phases 3 and 4 as planned. shadcn/ui and Tailwind become the design system from phase 6, for the pages that must be rebuilt anyway (reports, admin, backups, public menu), then cashier and kitchen in phase 8 | shadcn/ui arrives at the first pages that need building, with no duplicated work. Cashier and kitchen stay familiar until the end | Two visual styles side by side during phases 6 to 8 |

Under C, the shadcn theme starts from the legacy palette so the new pages still feel like Origin:

| Legacy | Value | Role |
|---|---|---|
| `--brand-tan` | #c5b395 | primary accent |
| `--danger` | #d9534f | destructive |
| `--ready-green` | #2ecc71 | success / ready |
| `--dark-card` | #111 | card background (dark) |

Fonts: Oswald for headings. The pages have both a dark and a light theme, as today.

---

## 16. Phase 4 notes: write endpoints

Everything in section 6 except `reset` and `backup_download`. Each write runs in one transaction, recomputes totals from the stored item rows, and keeps the legacy error codes. Code: `src/server/domain/*-writes.ts` and `cart.ts` (rules), `src/server/legacy/*` (thin handlers, zod bodies), `legacy/support.ts` (shared parsing and refusal helper). A rule refusal is a `DomainError` thrown inside the transaction, which rolls it back.

### Legacy `payment_methods` text

Read from `data/dev/origin-dev.db`: one method is just its name (`Cash`, `Telebirr`). A split is `<method>: <amount> Br + <method>: <amount> Br`, with a thousands comma and no decimals for whole Birr, for example `CBE: 1,000 Br + Cash: 40 Br` or `Cash: 50 Br + CBE: 460 Br`. The first method is the one in `payment_method_1`. Amount 2 is stored as total minus amount 1, so `amount_1 + amount_2 = grand_total` always holds, as in every legacy row.

### New error codes (not in the legacy JS maps)

The legacy pages show an unknown code as raw text. Add friendly messages to `USER_FRIENDLY_ERRORS` when the React pages arrive (phase 8).

| Code | Endpoint | When |
|---|---|---|
| `invalid_request` | all | The body failed validation (wrong type, missing field, unknown action) |
| `invalid_item` | `manual_order`, `update_order add_items` | Unknown, deleted or out-of-stock menu item; custom name not in `custom_items`; quantity not an integer 1 to 99 (also after merging duplicates) |
| `table_required` | `manual_order` | Table name empty or over 50 characters |
| `invalid_quantity` | `update_order update_qty` | New quantity below 1 or not lower than the current one |
| `invalid_payment_method` | `complete_order` | Not 1 or 2 different methods from the `payment_methods` setting |
| `invalid_amount` | `complete_order` | Amounts do not match the methods in count, or an amount or the tip is negative or not a number |
| `payment_mismatch` | `complete_order` | Split amounts differ from the server total by more than 0.5 Br |
| `not_a_kitchen_item` | `kds_ready` | The item has `kds_status = 'none'` |
| `invalid_role` | `staff_manage add` | Role is not admin, cashier, waitress or kitchen |
| `pin_required` | `staff_manage set_active` | Activating an account that has no PIN (the imported accounts) |
| `not_found` | menu endpoints, `staff_manage`, `kds_quick_remove`, `menu_image` | Unknown or deleted id |
| `bad_dates`, `range_too_long` | `export_csv` | Missing, malformed or reversed dates; more than 366 days |

`too_many_attempts` from `delete_order` carries `retry_after_seconds` and a `Retry-After` header, like `login`.

### Decisions beyond the plan

- **Receipt rule.** A cashier needs a `payment_receipts` row for every chosen method whose setting has `needs_receipt`, unless the table is exempt (the section 14.2 rule) or the caller is an admin. `receipt_submit` is for waitresses only.
- **Retakes.** A new photo for the same order and method is stored first, then the old row is deleted and the new one inserted (new id), then the old file is removed. If anything fails, the new file is removed and the old photo stays.
- **Add items** always inserts new rows, so a dish that is already cooked keeps its own kitchen state.
- **Empty order.** `complete_order` refuses an order with no items (`empty_cart`); the cashier page already hides such orders, and a 0 Br sale would pollute the reports.
- **Quantity events.** `qty_reduced` stores the reduction (old minus new) in `quantity` and its value in `value_cents`.
- **Kitchen flag.** A new menu item gets `kds_enabled` from its category (`sends_to_kitchen`). An item whose category row is missing is not vetoed by it.
- **Staff names.** Names are unique ignoring case. Deleting an account renames it to `<name> [deleted <id>]`, so the name can be used again (past orders keep their own copy). Resetting a PIN does not log the person out.
- **Login monitor.** `login_log_delete` with `view: 'failed'` deletes `failed` events only and `'all'` deletes every row. (Phase 4 made `'login'` delete `login` events only; phase 6 changed it to `login` and `logout`, the same rows the "Logins & logouts" view shows, see section 19.)
- **Last admin.** A logged-in admin is always an active admin, so `cannot_delete_admin` is only reachable through the domain function (tested there); the guard stays as defence in depth. `cannot_edit_self` covers deactivating and deleting yourself. There is no role-change action, so there is no demotion to guard.
- **Admin-PIN lockout** is keyed per cashier (`adminpin:<id>`, 5 tries in 15 minutes), so one cashier's wrong guesses never lock another.
- **`menu_image`** is public, found only through the database row, cached for a year (the `v` parameter is the file name and changes with each photo). Photos live in `<storageDir>/menu/`.
- **Phase 5 hook.** `onOrderClosed` in `src/server/domain/order-hooks.ts` is called after `complete_order` and `delete_order` commit. It is empty; an error it throws is logged and never fails the request.
- **`kds.js`.** `recallOrder` now sends one `{order_id, ready:false}` request (A16).

### Not verified

- No browser run of the legacy pages against the new endpoints (no browser download was approved); the checks were API tests and curl on a built server.
- Camera upload from a real tablet over HTTPS stays a go-live check.

---

## 17. Phase 5 notes: backups

Code: `src/server/domain/backup-format.ts` (export), `backup.ts` (snapshot files, list), `autolog.ts`, `reset.ts`, handlers `legacy/backup_download.ts` and `legacy/reset.ts`, commands `scripts/backup-snapshot.ts` and `scripts/set-master-pin.ts`.

### Backup format: legacy JSON plus a SQLite copy beside it (decided)

Every snapshot (download, reset, nightly command) writes two files into `<storageDir>/backups/`, named `snapshot_<manual|reset|scheduled>_YYYY-MM-DD_HHMMSS` in Addis time:

| File | Content | Where it goes |
|---|---|---|
| `.json` | The legacy format: `generated_at` (`2026-12-18T11:00:32+03:00`) and the 7 tables with legacy column names, 4-space indent, raw UTF-8, rows in id order. Money is a decimal string, times are Addis local, flags 0/1. Every importer conversion is reversed, so `import-snapshot` reads it unchanged | Downloaded by the admin; one `backups` row of kind `snapshot` |
| `.db` | A full SQLite copy made with `VACUUM INTO`: staff, PIN hashes, sessions, login log, `order_events`, categories, both secret settings | Stays in `storage/backups`, mode 0600, never served |

Why a copy and not a `tables_ext` key: the JSON then stays exactly the format the PHP system wrote and the importer reads, so a downloaded file is safe to hand around (no hashes, no tokens). A `tables_ext` key would need the importer to ignore or restore staff and sessions, and any file carrying PIN hashes could not be downloaded. The copy is an exact restore (stop the app, put the file in place of `data/origin.db`). The JSON is read from the copy, so the pair always describes the same instant.

What the JSON leaves out or changes, on purpose (all of it is in the `.db`):

- Settings `master_reset_pin_hash` and `scan_key` are never in the JSON. All other settings are, including the new ones (`custom_items`, `payment_methods`, `reject_window_seconds`, `business_profile`).
- Staff, sessions, login log and attempts, `order_events`, categories, `orders.cancelled_at`.
- `orders.cancelled_by_id` is exported as null. The legacy column was never filled, and the importer can only rebuild staff from IDs that come with a name.
- A `waiter_id` or `completed_by_id` with no name beside it is exported as null, for the same reason.
- Soft-deleted menu items are not exported, and `order_items.menu_item_id` pointing at one is exported as null (what the legacy system did on delete), so a deleted dish does not return to the menu.
- Menu photos: the importer always clears `image` (the snapshot has no files). After a JSON restore, re-upload photos; the files are still in `storage/menu`.
- The legacy `requests` table had no rows, so its columns are unknown. Backups write `id, type, table_no, created_at, cleared_at`, and the importer now accepts those.

### Restore procedure

Restore from the full copy (preferred; nothing is lost): stop the app, keep the broken `data/origin.db` aside, copy `storage/backups/snapshot_*.db` to `data/origin.db`, start the app. Receipt photos in `storage/receipts` are not part of any snapshot; they live on disk and are copied separately (the second-disk copy of `storage/`).

Restore from a JSON (a downloaded file, or when only the JSON survived):

1. `npm run db:import -- <snapshot.json> <receipts-folder> --out data/origin.db --storage storage --allow-renamed-staff` into a path that does not exist (the importer refuses to overwrite). The receipts folder is a copy of `storage/receipts`, plus any `receipts-reset-*` folder in `storage/backups` if the snapshot is from before a reset. Verification runs before anything is put in place; if a check fails nothing is written.
2. `npm run db:verify -- <snapshot.json> --db data/origin.db --receipts storage/receipts`.
3. Staff come back inactive with no PIN, as at import: run `npm run staff:bootstrap -- --name <name>`, then set PINs in the admin screen. Run `npm run reset:set-pin`, because the JSON never carries the master reset PIN. The `scan_key` is gone too, which suits a rotation.
4. Lost in a JSON restore: staff accounts and PINs, the removed-items and rejected-order history, who cancelled an order, menu photo links.

`--allow-renamed-staff` is needed when an account was renamed after it completed orders (one ID under two names); the most recent name wins. Without the flag the import stops and says which ID.

Tested: `tests/integration/backup-roundtrip.test.ts` (fixture), `tests/integration/backup-realdata.test.ts` (the full snapshot, when on the machine), and `tests/contract/backup-download.test.ts` (download, then import and verify).

### `backup_download` (admin)

`GET backup_download.php?action=now`. The rewrite `/backup_download.php` to `/api/legacy/backup_download` was missing and is added (the legacy link is outside `api/`). The snapshot is written and recorded first, then streamed from disk with `Content-Disposition: attachment`, so what is downloaded is what is kept. Files are written to a temporary name, flushed, then renamed. If the file cannot be stored the request fails with `snapshot_failed` rather than serving an unrecorded copy.

### `reset` (admin plus master PIN)

Body `{pin}`, compared with the bcrypt `master_reset_pin_hash` setting (not any account PIN). In order: check the PIN, take the snapshot, one transaction that deletes `order_events`, `order_items`, `payment_receipts`, `requests`, `orders`, then move the receipt photos to `storage/backups/receipts-reset-<same stamp as the snapshot>/`, then write one line to `storage/backups/reset-log.jsonl` (who, when, snapshot file, counts, folder). A log failure after the wipe is logged to the console and does not fail the reset.

- **Log:** a dedicated `reset-log.jsonl`, not the auto-log, because the auto-log is one line per order and a reset has no order.
- **Kept:** `kds_log` (kitchen timing history; it has no link to orders, and the legacy page promises to delete "orders, order history, and table requests", which this reads as orders, items and requests), menu, settings, staff, sessions and login log. The snapshot holds the wiped rows either way. Say so if the owner wants the kitchen log wiped too.
- **Lockout:** key `resetpin:<admin id>`, 5 wrong tries in 15 minutes, per admin. A right PIN clears the earlier wrong tries.
- **Photos:** only files that a receipt row names are moved; any other file stays. A photo that cannot be moved stays in place and is counted in `receipts_not_moved`.
- The legacy page reads only `ok`; the response also carries `snapshot`, `deleted`, `receipts_moved`, `receipts_not_moved` and `receipts_folder`.

### New error codes

| Code | Endpoint | HTTP | When |
|---|---|---|---|
| `snapshot_failed` | `reset`, `backup_download` | 500 | The snapshot could not be written or recorded (disk full, folder not writable). Nothing was changed |
| `reset_not_configured` | `reset` | 409 | No `master_reset_pin_hash` setting. Set one with `npm run reset:set-pin` |

Both carry a `message` with a plain-language text. `reset` also reuses `admin_pin_required`, `wrong_admin_pin` and `too_many_attempts` (with `retry_after_seconds`), which the cashier page already words. `cashier.js` has no text for the two new codes (the main session owns that file), so the cashier page shows the raw code until it reads `message`; both are listed in `OTHER_PAGES_ONLY` in `tests/unit/legacy-pages.test.ts`.

### Auto-log

`onOrderClosed` appends one line to `storage/backups/autolog-YYYY-MM.jsonl` (Addis month of the event) after each `complete_order` and `delete_order`. A line: `{v:1, at, event:'completed'|'cancelled', by:{id,name}, order, items:[...], receipts:[...]}`, where the three are rows in the legacy snapshot format, so a line holds the order, its items, its payment fields and its receipt records. One `appendFileSync` per line in append mode (a single write call). One `backups` row of kind `autolog` per month file, created on the first line, with `size_bytes` updated after each append. Any failure is logged and swallowed inside the hook, as well as by the callers.

### Listing and commands

- `listBackups(app)` in `domain/backup.ts` returns the `backups` rows newest first, with `exists`, `dbCopy` and, for auto-logs, the current size. The legacy page had no list endpoint (its list was server-rendered), so there is none. The phase 6 page also needs a download route for stored files (not built; it must take only the row id and open the file named in the row).
- `npm run backup:snapshot [-- --db <file>] [--storage <dir>]` writes a `scheduled` snapshot, exit code 0 or 1. Nightly cron example: `0 3 * * * cd /srv/origin && npm run -s backup:snapshot`.
- `npm run reset:set-pin` sets the master reset PIN (hidden prompt, or stdin).

### Not done

- No retention: snapshots and auto-log files pile up (about 43 MB per snapshot at today's size: 35 MB of JSON plus the 8.5 MB copy). Prune by hand or add a retention rule with the cron step.
- Snapshots do not include receipt photos or menu photos; copy `storage/` to the second disk.
- A correct admin PIN on `delete_order` now clears the cashier's earlier wrong tries (`clearAttempts`), the same as `reset` does for the master PIN.

---

## 18. Phase 6 plan: server-rendered pages with shadcn/ui

Planned 2026-12-21; every decision is answered (18.7).


### 18.1 What phase 6 must deliver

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

Out of scope: cashier and kitchen screens (phase 8), live updates (phase 7), customer self-ordering (section 1).

### 18.2 Architecture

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
- `/menu` is open to anyone; the scan only labels the table and enables the guest buttons (section 18.7).

**Theme and components.** Tailwind v4 with the `@tailwindcss/turbopack` loader (the Next 16 way); shadcn/ui components copied into `src/components/ui/` and restyled to the design system in section 18.3: button, card, input, label, select, table, badge, tabs, dialog, alert-dialog, dropdown-menu, popover, sheet (the sidebar drawer on tablets), sonner (toasts), separator, skeleton, tooltip, toggle-group. No TanStack Table and no form library: the tables are small and native forms with Server Actions are enough. Icons: `lucide-react` on new pages; Font Awesome stays on the legacy pages.

### 18.3 Design system

Source: the Omniversity Admin guidelines (2026-12-21), adapted to Origin. We take their **structure, density, states, feedback and accessibility rules**. We keep **Origin's fonts and colours**: the guidelines' Space Grotesk, IBM Plex Mono and blue accent are not used.

#### 18.3.1 Principles we adopt

1. **One goal per page.** The page header names it and at most one primary button does it. Examples: the daily report's goal is "how did this day go", and its primary action is **Download CSV**; on Staff and access it is **Add staff**. Anything else is an outline button or sits in a row menu.
2. **A fixed spine** (changed by the owner on 2026-12-24: the sidebar is collapsible and opens on hover, section 27). A left sidebar holds navigation, the signed-in person and the theme switch, so pages never repeat them. Groups: **Reports** (Daily, Kitchen, Receipts), **People** (Staff and access), **System** (Backups, QR codes), and at the bottom **Open cashier** and **Open kitchen screen**. It shows only what the role may open: a cashier sees Daily and Open cashier. From 900px up it is pinned open (232px) or collapsed to a 64px icon rail that opens over the page on hover or keyboard focus; one button switches, the choice is kept in a cookie, and with no choice saved it is open from 1280px and a rail below. Below 900px it is a drawer (shadcn sheet), since the restaurant uses tablets.
3. **Dense but calm.** Small type, quiet colour, 48px table rows (the guidelines' 52px trimmed slightly for tablets in landscape), 16px gutters, 1280px max content width. Brand tan appears only where something is interactive or selected, so the data stands out.
4. **Show, then let them act.** Lists come with search and filters. Figures sit in metric cards. Quick choices (row actions, filters) open in a popover; anything consequential (add staff, reset PIN, rotate the QR key, delete) opens in a dialog that must be finished or cancelled.
5. **Fast, honest feedback.** Reversible edits change the screen at once (`useOptimistic` with the Server Action) and roll back with an explanation if refused. Actions with real consequences show a busy button and wait for the server's verdict (section 18.3.5). A toast confirms; the screen never says "An error occurred".

#### 18.3.2 Typography (the fonts already in the codebase)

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

#### 18.3.3 Colour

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

#### 18.3.4 Layout and surfaces

- Spacing steps: 4, 8, 10, 14, 16, 18, 22, 34 (guidelines). Main area: 34px top padding and 22px sides; 22px below the page header.
- Cards: radius 12, 18px padding. In dark mode they use a `line-2` outline with no shadow; in light mode a white fill with a hairline and a soft shadow. Controls radius 8, badges radius 6, counts radius pill.
- **Page header:** breadcrumbs, the title, a one-line scope in muted text ("21 Dec 2026, Addis time · 143 orders"), and the actions on the right.
- **Metric cards:** four per row, at most eight per page; extra totals go in a single Totals card. Each figure carries context: the daily report shows the change against the previous period of the same length ("+12% vs previous day"). In light mode only the arrow takes the up/down colour.
- **Tables:** sticky header, 48px rows, `line-2` separators, hover fill, figures right-aligned in tabular type. Columns that are only nice to have drop out on narrow cards (a container query on the card, not the viewport). Every empty table says what is filtered and how to clear it. A row menu sits behind an ellipsis button.
- **Filters** (payment method, bank, view) are a toggle group that writes to the URL query, so a filtered view can be bookmarked and the back button works. Tabs do the same (the login monitor's three views).

#### 18.3.5 States, feedback and motion

- **Hover:** a `hover` fill or a stronger border. **Focus:** always a solid 2px `accent` ring with a 2px offset. **Selected:** `hover` fill, weight 600, and an accent bar or underline. **Disabled:** 45% opacity. **Pending (optimistic):** 50% opacity; a rolled-back row flashes `err-bg`.
- **Optimistic** (reversible, high-confidence): staff colour, rename, login-log row delete (with a 6-second Undo that simply does not send the delete until the toast closes).
- **Busy button, then toast** (consequences someone must see): add staff, reset PIN, activate or deactivate (logs the person out), delete staff, kitchen quick-remove, delete a whole log view, rotate the QR key, download backup.
- **Toasts** (sonner): bottom-right, at most three, 4 s (6 s with Undo), pause on hover, errors announced with `role="alert"`. No toast for what the screen already shows.
- **Skeletons** in `loading.tsx`, shaped like the real cards, only for loads over about 300 ms.
- **Motion:** 100–200 ms ease-out for feedback (press scale .97, popover scale-in, toast slide-up, removed row fade). Nothing animates on data refresh. `prefers-reduced-motion` cuts all of it.

#### 18.3.6 Writing

- Address staff as "you", short and specific: "Couldn't deactivate Abel. You can't deactivate your own account." Never "An error occurred" or "Submit".
- Buttons are a verb plus an object: "Add staff", "Reset PIN", "Download CSV", "Rotate QR key".
- No emoji, no exclamation marks.
- Restaurant nouns, matching the cashier screen: orders, tables, waitresses, cashiers, kitchen, receipts, tips.
- Amounts are "1,250 Br"; times are Addis local, 24-hour ("14:05"), as on the cashier screen. Ranges read "1–25 of 496".

#### 18.3.7 Not adopted

- (Command palette: removed from this list. The owner changed the decision on 2026-12-24 and asked for a global search on Cmd+K and Ctrl+K, section 27.)
- **Sparklines and chart cards:** no legacy page had charts. Change-vs-previous text gives the context without them; charts can come later if you ask.
- **Bulk row selection:** no Origin list needs bulk actions except the login log, which already has "delete this view".
- **The public menu** keeps Origin's own look (dark, tan, Oswald, photos). It takes only the foundations: type scale, contrast, focus, reduced motion and the writing rules. The admin layout and density rules are for staff pages.

#### 18.3.8 How it is enforced

- The tokens live in one file (`app/theme.css`) as CSS variables mapped into Tailwind v4's `@theme`, so shadcn components and pages use names (`bg-card`, `text-muted`, `ring-accent`), never raw hex values.
- A small set of Origin wrappers carries the rules once: `PageHeader`, `MetricCard`, `StatusBadge`, `DataTable` (sticky header, empty state, container-query columns), `FilterGroup` (URL-backed), `ConfirmDialog`.
- A unit test checks the WCAG contrast of every text/background token pair in both themes (at least 4.5:1, or 3:1 for the focus ring and large text), so a later colour change can't quietly break readability.
- The browser pass at the end of phase 6 checks both themes, keyboard-only use (focus always visible) and tablet width.

### 18.4 Report logic to pin down

These definitions are inferred and are checked against the per-day fixtures (`data/fixtures/daily-totals.json`) before the pages are built:

- **Day:** an Addis calendar day of `completed_at` for completed orders; of `cancelled_at` for rejected orders; of `at` for `order_events`.
- **Items total / tips / grand total:** sums over completed orders (grand = items + tip, already verified for all 13,100 orders).
- **By payment method:** split payments count each method's own amount; the method filter's sum uses that amount, not the order total.
- **Removed items:** `order_events` of kind `item_removed` and `qty_reduced` in range, with value.
- **Kitchen vs sales:** per menu item, quantity in `kds_log` (ready in range) vs quantity sold on completed orders in range, for kitchen items only. Imported history has kitchen rows for deleted orders and items (6 and 83 rows): shown, flagged, not hidden.
- **Cook time:** `prep_seconds` average and maximum, ignoring null.
- **Receipts:** bank payments (methods with `needs_receipt`) on completed orders, using the phase 3 `needs_receipt` rule for "without a photo"; amounts from the payment split.

### 18.5 Work order

1. **Foundation** (one commit each): Tailwind v4 + shadcn init with the Origin design system (section 18.3: tokens, the contrast test, the Origin wrappers); fonts; theme cookie; `getPageStaff`; `/login`; `(staff)` and `(public)` layouts with the shared header (name, role, links between pages, theme toggle). Rewrites move from `/coming-soon` to the new routes; `/coming-soon` stays for anything not built yet.
2. **Daily report** domain + page + CSV button. Fixture check: 10 or more sample days match to the cent, including a day with split payments and a day with cancellations.
3. **Kitchen report** with quick-remove (admin).
4. **Receipts report** with thumbnails through `receipt_image`.
5. **Staff and access** with all `staff_manage` actions and login monitor.
6. **Backups page** on top of phase 5's `listBackups` and download, plus an admin-only route that streams a stored backup file (looked up by its `backups` row, never by a path from the request), and the disk use of `storage/` (receipt photos are kept forever, 18.7).
7. **Public menu, QR gate, guest buttons, QR sheet.**
8. `PORT_PLAN.md` update, then a browser pass of every page in both themes, as admin, cashier, waitress (refused) and kitchen (redirected), on the data copy, desktop and tablet widths.

Each step ships with its tests and passes `tsc`, `eslint`, `vitest` and `next build` on its own.

### 18.6 Tests

- **Domain:** each report function on seeded data (split payments, tips, cancellations, removed items, deleted menu items, empty ranges, range limits, Addis midnight edges).
- **Fixtures:** report totals equal `daily-totals.json` for 10+ days. Runs only when the local real-data copy exists (it is gitignored), skipped with a visible note otherwise.
- **Access:** every page and action as each role, with no session, and with an expired session.
- **Actions:** every Server Action's role check, validation and legacy error codes; destructive actions need confirmation in the UI.
- **QR gate and guest buttons:** right key, wrong key, missing table, foreign URL in the QR, cookie expiry, key rotation invalidates old cookies; buttons refused without a table cookie, one open request per table and type, cooldown, per-IP limit.
- **Pages:** `next build` plus a server-rendered HTML smoke test for each route (status, key figures present). No browser automation (section 18.7).

### 18.7 Decisions

Answered 2026-12-21:

1. **Installs: yes.** `tailwindcss`, `@tailwindcss/turbopack`, `tw-animate-css`, `radix-ui`, `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`, `sonner`, `html5-qrcode`, and shadcn component source from ui.shadcn.com.
2. **Menu access: open to anyone.** `/menu` needs no scan. Scanning a table QR only sets the table label (and unlocks the guest buttons below). `/scan` stays for guests whose camera app cannot open the QR link.
3. **Guest buttons: add both.** "Call waiter" and "Ask for the bill" appear on `/menu` only with a valid `origin_table` cookie. They insert a `requests` row (`type` "Call Waiter" or "The Bill", the table label), which the cashier screen already shows as pills. Abuse limits: at most one open request per table and type (a repeat tap answers "already sent"), a 60-second cooldown per table, and a per-IP limit through the existing lockout counter. The cookie is signed, so a table label cannot be forged without the scan key. Rotating the scan key ends every table session.
4. **Receipt photos: keep forever.** No purge job; the "delete themselves" line is dropped from the receipts page. The `receipts_last_purge` setting is left unused. Disk use is shown on the backups page.

5. **No Playwright.** Pages are tested on the server (domain, access, actions, rendered HTML), plus a manual browser pass of every page as each role in both themes.

---

## 19. Phase 6 notes

Built 2026-12-21 in the order of 18.5. Everything in section 18 was done; what follows is what the plan left open, what the data forced, and what to know before the browser pass.

### 19.1 What was built

| Route | Who | Notes |
|---|---|---|
| `/login`, `/` | public, then by role | `/login` and the legacy `login` endpoint share `signIn` (lockout, login log, session). `/` sends admin to `/admin`, cashier and waitress to `cashier.html`, kitchen to `kds.html`. |
| `/reports/daily` | admin, cashier | Domain in `src/server/domain/reports/daily.ts`. |
| `/reports/kitchen` | admin | Quick remove through a Server Action. |
| `/reports/receipts` | admin | Thumbnails through `receipt_image`. |
| `/admin`, `/admin/staff` | admin | Every `staff_manage` action, the login monitor with its three views, row delete with Undo, delete-view. |
| `/admin/backups`, `/api/admin/backups/<row id>` | admin | The route finds the file only through its `backups` row, refuses names that are not plain names the app wrote, and serves only `.json` and `.jsonl` (never the SQLite copy). |
| `/admin/qr` | admin | Printable sheet, edit the table list, rotate the key. |
| `/menu`, `/scan`, `/t` | public | Menu open to everyone; `/t` sets the signed `origin_table` cookie. |

Legacy URLs: `report.html`, `kds_report.html`, `receipts_report.html`, `admin.html` (to `/admin/staff`), `backup.html`, `index.html` (to `/menu`) and `lock.html` (to `/scan`) are rewrites that keep the query string. `/coming-soon` is gone.

### 19.2 Report definitions: what the fixtures decided

The 18.4 definitions needed **no change**: all 87 days of `data/fixtures/daily-totals.json` (orders, items total, tips, grand total, and each payment method) match the daily report to the cent, and the CSV export gives the same totals for the same range. The fixture holds no cancellation figures, so these two definitions are not fixture-checked:

- **Rejected and cancelled orders** use the day of `cancelled_at`, or of `created_at` when there is none. All 175 imported cancelled orders have no `cancelled_at`.
- **Removed items** come from `order_events`, which the import leaves empty, so the section is empty until the new system records events.

Also decided:

- **Kitchen items** are order lines whose `kds_status` is not `none`. The kitchen-versus-sales check compares them per menu item with `kds_log.quantity`; `kds_log` rows of cancelled orders are flagged "Cancelled order" in addition to the two flags in 18.4.
- **Receipt amounts** are `payment_receipts.expected_amount_cents`, which equals the order's payment-split amount for that method on every one of the 379 imported receipts. "Total by bank" comes from the payment split. A bank payment from before the first photo was taken is not listed as "No photo" (nobody could photograph it); the page says so.
- Long lists are paged (100 completed orders, 50 kitchen orders, 50 receipts); cards and totals always cover the whole range.

### 19.3 Decisions beyond section 18

- **Not allowed is a page, not a 403.** `forbidden()` needs `authInterrupts` (18.2), so a wrong role gets the "Not allowed" page with status 200. No session, and the kitchen account, get real 307 redirects.
- **No `loading.tsx`.** With one, Next sends the shell first, so a redirect turned into a 200 with a meta refresh. The pages answer in under 150 ms for a whole year, under the 300 ms of 18.3.5.
- **Filters are links.** The payment method, bank, "only differences" and the login-monitor views are server-rendered links that write to the URL; the receipt search is a GET form. No filter ships JavaScript. For that reason the shadcn `toggle-group`, `tabs`, `skeleton` and `separator` components were not kept.
- **Login monitor.** The "Logins & logouts" view shows `login` and `logout` rows, and `login_log_delete` with `view: 'login'` now deletes both (section 16 said logins only). Deleting a view deletes exactly what it shows, including rows past the latest 200.
- **Tokens.** Tailwind names are `bg-page`, `bg-card`, `bg-hover`, `border-line`, `text-fg`, `text-muted`, `text-accent`, a global 2px accent outline for focus, `bg-ok-bg` and so on, all from `app/theme.css`. Two light-mode values moved from 18.3.3 to pass the contrast test: `warn` is `#8f602d` and the dark `hover` fill is `#161616`. `muted-2` is tested at 3:1 (non-essential meta only); everything else at 4.5:1.
- **The public menu is always dark**, whatever theme staff chose (18.3.7). It does not carry the legacy "Developed by" credit.
- **QR codes.** One package beyond the approved list: `qrcode-generator` (MIT, no dependencies), because nothing else in the project can make a QR code. A drawn code was decoded back to its exact link with Apple's Vision framework. The link host is the first `APP_ORIGIN` entry when set, otherwise the address the admin is using (`x-forwarded-host` behind a proxy with `TRUST_PROXY=true`). **Set `APP_ORIGIN` before printing at go-live.** The list of tables is the `qr_tables` setting (labels of 1 to 30 letters, digits, spaces and `. _ # -`); until it is saved, tables 1 to 16.
- **Table cookie.** `origin_table` is `Lax` (a guest arrives from a camera app on another site, and a `Strict` cookie would not survive that redirect), HttpOnly, 4 hours, value `base64url(json) . HMAC-SHA256(scan_key, payload)`. A wrong key counts against the address (20 in 15 minutes); a right key never does.
- **Guest requests.** One open request per table and type, a 60 second cooldown per table (not per type), and 10 requests per address in 15 minutes through `beginAttempt`. Without `TRUST_PROXY` there is no address, so only the two per-table limits apply.
- **Backup download button** fetches the legacy `backup_download` endpoint and saves the blob, so it can show a busy state and a toast; the stored file is what is downloaded.
- **Theme.** Cookie `origin_theme`; the legacy `originReportTheme` localStorage value is moved into it once by a tiny head script rendered only while the cookie is absent.
- **shadcn CLI.** It added two packages that are not on the approved list (`cn`, a wrong package for the helper it imports, and `next-themes`); both were removed, and the helper is `src/lib/utils.ts`. The components were restyled by hand to the tokens; none keeps shadcn's default colours.

### 19.4 New error codes

Messages for all of these are in `src/lib/error-messages.ts` (a test checks that every code the server can send has one, or is listed as cashier-screen only):

| Code | Where | Meaning |
|---|---|---|
| `request_already_open` | guest request | The table already has an open request of that type. |
| `request_cooldown` | guest request | The table asked less than 60 seconds ago (`retry_after_seconds`). |
| `too_many_requests` | guest request | The address used its 10 requests in 15 minutes. |
| `no_table` | guest request | No valid table cookie (missing, forged, expired, or from before a key rotation). |
| `invalid_table` | QR table list | A table name is not allowed, or the list is empty or over 100. |

The page messages also cover `pin_format`, `pin_in_use`, `cannot_edit_self`, `name_in_use` and the other staff codes, in the "you" voice of 18.3.6.

### 19.5 Checks run

- 871 tests pass (vitest, server side only). New: 62 contrast checks, the 87-day fixture, report domain tests, access tests for every page and action as each role, no session and an expired session, the QR gate and guest-button tests of 18.6, and a rendered-HTML test per route.
- A built server (`next start` on port 3100 against `data/dev/origin-dev.db`) was fetched with curl as admin, cashier, waitress, kitchen and with no session for every page and legacy URL.
- `npm audit` reports 4 moderate findings in `esbuild` through `drizzle-kit` (a dev tool); they were there before phase 6.
- **Review and browser pass (2026-12-21).** Every page was opened on the data copy at 1024 px and phone width, in both themes, as admin, cashier, waitress and with no session. Server Actions were used over HTTP: sign in on `/login`, sign out, add and delete staff, rotate the QR key, the guest buttons. Fixes from it:
  - `whoami` (any role, kitchen included): the cashier and kitchen screens now resume an existing session, so a cashier sent from `/login` to `cashier.html` no longer signs in twice, and the kitchen screen shows the person's name.
  - Amounts no longer wrap in right-aligned columns; empty cells use one muted mark read as "none"; the white logo is shown dark in light mode; a guest's repeat request is answered in a neutral tone.
  - The QR sheet defaults to tables 1 to 27 (each has 166 to 683 orders in the history), not 1 to 16.
- Still not verified: a scan of a printed code with a phone camera (the browser pane has no camera) and keyboard-only use of every dialog beyond Escape and focus return.
- Known and accepted: receipt thumbnails download the full photo (about 190 KB each, so about 9 MB for a page of 50), fine on the local network; imported staff have no colour until one is picked; free-text tip names split one person across spellings ("Nestanet", "Netsanet", "N").
- A stale `.next/types` makes `tsc` fail after a route is deleted until `next build` has run again.

---

## 20. Phase 8 plan: the cashier and kitchen screens in React

Written 2026-12-23 from a line-by-line read of `public/cashier.html` (435 lines), `cashier.js` (1,144), `kds.html` (142) and `kds.js` (282). The legacy pages stay in `public/` until step 5 of the work order, so every item below can be checked against them. Role tags: **A** admin, **C** cashier, **W** waitress, **K** kitchen, **all** every role that may open the page.

The checklist is the acceptance list for phase 8: each line is ported, or changed on purpose (marked **CHANGE** with the reason). Section 21 records the final status of every line.

### 20.1 Who may open what

| Page | Allowed | Everyone else |
|---|---|---|
| `/cashier` | A, C, W | no session: `/login?next=/cashier`; K: redirect to `/kds`; |
| `/kds` | A, C, K | no session: `/login?next=/kds`; W: the "Not allowed" page (the legacy page showed its sign-in form to a waitress) |

The kitchen role may open only `/kds` (and `/login`, logout, and the public pages). The API keeps its own allow-list (`kds_orders`, `kds_ready`, `kds_recent`, `whoami`).

### 20.2 Parity checklist: both screens

| # | Behaviour (legacy) | Port |
|---|---|---|
| G1 | Sign-in overlay on the page (username, PIN, error texts: too many attempts, incorrect username or PIN, enter both, connection error); resumes an existing session through `whoami` | **CHANGE.** The page needs a session: no session redirects to `/login?next=`, which has the same texts and the same lockout. `whoami` is no longer needed by the screens |
| G2 | `not_authenticated` from any call: alert "Your session expired - please log in again." then reload (cashier); the kitchen screen shows its sign-in form | An error toast with the same sentence, then a navigation to `/login?next=` |
| G3 | Logout button (icon), then reload | Logout button (Server Action `logoutAction`), lands on `/login` |
| G4 | "Activate notifications / sound" button: user gesture unlocks audio; the button turns green ("NOTIFICATIONS ACTIVE" / "SOUND ON"); `ringing` pulse for 1.5 s when an alert plays | Same button and states. **CHANGE:** the sound is a chime made with the Web Audio API (no hotlink to assets.mixkit.co) |
| G5 | Alert never plays before the button was pressed | Same |
| G6 | Names shown: signed-in name and role tag in the header ("Super Admin", "Cashier", "Waitress - my orders") | Same |
| G7 | Same polling intervals | Same intervals through one hook, `usePolled(key, fetcher, intervalMs)`. Polling goes on while the tab is hidden, as on the legacy page, and refetches at once when it is shown again; the hook is the one place phase 7 swaps for SSE |
| G8 | All `alert()`, `confirm()`, `prompt()` | **CHANGE.** Design-system dialogs (`ConfirmDialog`, `FormDialog`) and sonner toasts (18.3.5). Every `confirm` stays a confirmation, with the same facts in the text |
| G9 | Error code to message table (`USER_FRIENDLY_ERRORS` plus `friendlyError`, with the special `table_in_use` sentence that names the table and the waitress); unknown code shows the code; HTTP error shows "Server error (status N)"; network error: "Network error - could not reach the server. Check your connection and try again." | One table in `src/lib/error-messages.ts` (the cashier-only codes move in). Unknown codes show the generic server message, never the raw code (**CHANGE**, 18.3.6). A test checks that every server code has a message |
| G10 | Theme: dark only | Dark by default (theme.css); the theme toggle of the shell is offered in the top bar and respected |
| G11 | Legacy look: tan/Oswald headings, big buttons, tablet and phone use | 18.3 design system; 48px rows; touch targets at least 44px on these screens; works at 360px (waitress phones) and on a TV |

### 20.3 Parity checklist: `/kds` (kitchen screen)

| # | Behaviour (legacy `kds.js`) | Port |
|---|---|---|
| K1 | Poll `kds_orders` every 3000 ms; skipped while a ready tap is in flight (`inFlight > 0`) | Same, `usePolled` with a `paused` flag while a save is in flight |
| K2 | 8 s timeout on every request (A17); a timeout is `network_error` | Same, in the one API client |
| K3 | Tickets sorted by order id ascending, in an auto-fill grid (min 330 px); empty state "NO OPEN ORDERS" | Same |
| K4 | Header: "KITCHEN DISPLAY", "LIVE - name", count pill "N open" (finished-flash tickets not counted) | Same |
| K5 | Ticket: "TABLE x", elapsed timer m:ss from `age_seconds` plus time since the fetch, "sent HH:MM" (device local, 24 h) and waitress name; top border yellow, orange from 10 min, red from 20 min (`LATE_MIN`, `VERY_LATE_MIN`) | Same. **CHANGE:** the "sent" time is Addis time (18.3.6), not the device zone; both are the same on the restaurant's devices |
| K6 | Timers tick every 1000 ms without redrawing the grid | Same (a `useNow` tick; only text nodes change) |
| K7 | New ticket (id not seen, not a flash): pulse the ticket for 2.6 s, sound alert; not on the first load | Same; the pulse respects `prefers-reduced-motion` |
| K8 | One box per kitchen item: quantity ("2x"), name, "Waiting m:ss" (item `wait_seconds` plus time since fetch, shown only while not ready), background = menu item colour (`kds_color`, default `#4a4a4a`), text black or white by luminance (`textOn`, threshold 150) | Same, with a pure `textOn` and tests |
| K9 | READY button per item; ready item turns green, name struck through, button reads "READY - tap to undo" and toggles back | Same (`order_item_id`, `ready: true/false`) |
| K10 | Button disabled while saving; tapping blocks the poll overwrite | Same |
| K11 | When the response says `order_done`: the ticket stays 3500 ms with the "COMPLETED - Cashier has been notified" overlay, all items ready, buttons disabled; then it goes | Same (`FLASH_MS`) |
| K12 | Save error messages: `order_not_editable` "That order was already closed by the cashier."; `not_a_kitchen_item`; `not_allowed` "This account cannot mark items ready."; `too_many_attempts`; otherwise "Could not save - check the connection and tap again."; then refetch | Same sentences as toasts; refetch |
| K13 | Do not redraw when nothing changed (`lastRenderKey`) | React reconciliation; the ticket list is keyed by order id |
| K14 | RECENT button opens a right drawer "LAST 10 SERVED" (the server returns up to 30 within 2 h; the title says 10) | Same drawer (sheet). **CHANGE:** the title says "Recently served" because it lists up to 30 |
| K15 | Recent list polls `kds_recent` every 5000 ms while open; stops on close | Same |
| K16 | Recent card: table, "just now" / "N min ago" / "N h M min ago" plus the ready time, waitress, items "2x name"; `can_undo`: "BRING BACK TO SCREEN", else "PAID & CLOSED BY CASHIER" | Same |
| K17 | Bring back: confirm "Bring TABLE x back to the kitchen screen?"; one request `{order_id, ready:false}` (A16); on failure "Could not bring the whole order back - check and try again."; close the drawer; refetch | Same, with a confirm dialog |
| K18 | Fullscreen button (toggle); `requestFullscreen` with `navigationUI: hide`; keyboard lock of Escape where supported | Same |
| K19 | In fullscreen a red round exit button (top right); Esc exits on purpose | Same |
| K20 | If fullscreen ends without the user asking (swipe or drag), an orange "BACK TO FULL SCREEN" button shows for 15 s | Same (pure state machine, tested) |
| K21 | Toast bottom centre, 4 s | sonner toast |
| K22 | The page is for admin, cashier and kitchen; a waitress is sent to the sign-in form | **CHANGE:** the "Not allowed" page (G1) |
| K23 | "KITCHEN SCREEN" button of the cashier page opens `kds.html` in a new tab | Link to `/kds`, new tab, same roles (hidden for W) |

### 20.4 Parity checklist: `/cashier`

**Header and toolbar**

| # | Behaviour (legacy `cashier.js` / `cashier.html`) | Port |
|---|---|---|
| C1 | Title "ORIGIN COMMAND CENTER", "SYSTEM LIVE - name (SUPER ADMIN / CASHIER / WAITRESS - MY ORDERS)" | Same, in the 18.3 type scale |
| C2 | Request pills under the header, from `get_requests` every 5000 ms: "CALL WAITER - TABLE 7" (blue) or "THE BILL - TABLE 7" (green), a tick button clears (`clear_request`, then refetch); shown to every role | Same. The pill label now names the type in words (a "Bill" pill is not only a colour) |
| C3 | Toolbar buttons by role. A only: MENU MANAGER, WAITRESS ORDERS toggle, DOWNLOAD CSV, PAYMENT RECEIPTS, KITCHEN REPORT, STAFF & ACCESS, NO-RECEIPT NAMES, BACKUP, MASTER RESET. A, C (hidden from W): KITCHEN SCREEN, the two date fields, DAILY REPORTS. Everyone: MANUAL ORDER (W only when waitress orders are ON) | Same visibility. Note the legacy page hides "admin only" buttons from cashiers and waitresses alike, and the server still allows cashiers on the menu endpoints; the UI keeps the legacy visibility |
| C4 | Report links open in a new tab: `report.html?start&end`, `receipts_report.html`, `kds_report.html`, `admin.html`, `backup.html` | Links to `/reports/daily?start&end`, `/reports/receipts`, `/reports/kitchen`, `/admin/staff`, `/admin/backups`, new tab |
| C5 | Date fields default to today (device date); the range is swapped when start is after end; one empty field copies the other | Same (pure `reportRange`, tested). Default is the Addis day |
| C6 | DOWNLOAD CSV: refuses with the `bad_dates` / `range_too_long` text before leaving the page (366 days), then navigates to `export_csv` | Same, a normal download link to the v1 CSV route after the same check |
| C7 | WAITRESS ORDERS: OFF/ON toggle (`waitress_manual_toggle`, `enabled`), label and state taken from every `get_orders` poll (`waitress_manual`); error: "Could not change the setting: ..." | Same; the toggle is a switch button with `aria-pressed` |
| C8 | NO-RECEIPT NAMES: loads the current list, prompt "Orders whose table name is one of these never ask for a payment receipt (delivery companies like Beu, Lomi). Write the names separated by commas:", saves, toast "Saved: names" (or "(empty list - every order needs a receipt)"), refetch orders; `list_too_long` error | Same in a form dialog |
| C9 | MASTER RESET (A): prompt for the admin PIN, then a confirm "DANGER: ... deletes ALL orders, order history and table requests. The server saves a full backup snapshot right before ... download today's CSV first. Proceed?", then `reset`; success: alert "System wiped. Reloading..." and reload; errors `wrong_admin_pin`, `too_many_attempts`, `snapshot_failed`, `reset_not_configured` | **CHANGE:** one destructive dialog with the same warning and a PIN field (two stacked prompts are replaced by one step that still needs the PIN and an explicit "Wipe all orders" press). Same endpoint, same texts |

**Orders grid (poll `get_orders` every 4000 ms)**

| # | Behaviour | Port |
|---|---|---|
| C10 | Only orders with at least one item are drawn; empty text "No Active Orders" (W: "No orders assigned to you right now") | Same |
| C11 | Card: "TABLE x", waitress tag (not for W), "MANUAL" tag for `source = manual`, "Sent at: HH:MM", kitchen banner, receipt banner, item list, "TOTAL: n Br", buttons | Same. Totals come from the server item prices (A4/A5); the card total is shown from the same numbers and never sent back |
| C12 | Card edge: yellow; purple for manual orders; green with a ring when the kitchen finished; blue ring when a receipt was sent (not for W) | Same, as status borders plus the banner words (never colour alone) |
| C13 | Kitchen banner: "IN THE KITCHEN - n/m ready" or "KITCHEN FINISHED - you can press Complete" (kitchen items = `kds_status` pending or ready); per-item dot: cooking / ready | Same, dot plus a text label for assistive tech |
| C14 | Receipt banner: "No payment receipt needed for this order" when `needs_receipt` is false; "RECEIPT SENT - waiting for the cashier" (W) / "RECEIPT RECEIVED from name (CBE + Telebirr)" when `receipt_sent_at` | Same |
| C15 | Item row: quantity, name, line total; A: minus (reduce by 1) on every item; A, or C inside the reject window: x (remove item); W never | Same; the x disappears the moment the window closes (client clock from `age_seconds` + fetch time; the server decides) |
| C16 | Reduce item (A): quantity 1 goes to remove; otherwise confirm "Reduce quantity from N to N-1? This will be recorded in the reports." then `update_qty` | Same |
| C17 | Remove item: confirm "Remove this item? This will be recorded in the reports." then `remove_item`; failure "Could not remove item: ..." | Same |
| C18 | REJECT ORDER button (not for W): A "Reject Order"; C "Reject Order (m:ss)" counting down the reject window (300 s, from the server clock via `age_seconds`; the window is now a setting sent to the client); after it "Reject locked - needs Super Admin PIN" | Same, ticking once a second without redrawing the grid |
| C19 | Reject: C after the window opens the PIN dialog; otherwise confirm "Reject and remove this order?" then `delete_order`; `admin_pin_required` opens the PIN dialog; refetch | Same |
| C20 | Super Admin PIN dialog: "This order is older than 5 minutes. Ask a Super Admin to type their PIN to reject it.", Enter submits, empty: "Enter the Super Admin PIN.", wrong: "Wrong Super Admin PIN." and the field clears; lockout text | Same; "5 minutes" is read from the setting |
| C21 | ADD ITEM button on every card (W only when waitress orders are ON): opens the add-item modal with a menu browser, cart, "TOTAL TO ADD", the two custom lines, the note that Foil Paper and Take-away Bag are not on the digital menu; empty cart: "Add at least one item first."; sends `add_items`; `order_not_editable` etc. | Same. Custom lines come from the `custom_items` setting through `config` |
| C22 | COMPLETE button (A, C) opens the payment modal; W gets "Send Receipt" / "Change Receipt" (only when the order needs a receipt) | Same |
| C23 | Unknown order id when opening the modal: alert "That order is no longer available - it may have just been completed or removed." | Toast, same words |

**Alerts and queues**

| # | Behaviour | Port |
|---|---|---|
| C24 | Sound when a new pending order id appears (not on the first poll), for every role | Same |
| C25 | Sound when an order becomes kitchen-finished (all kitchen items ready), not on the first poll | Same |
| C26 | Sound when the waitress sends a receipt (`receipt_sent_at` changed for an order), not for W | Same |
| C27 | Sound when a completed order with a waitress name appears in `get_completed` (every 5000 ms), not for W, not on the first poll | Same |
| C28 | Receipt popup queue: an order whose receipt was just sent is queued; the payment modal for it opens as soon as no other modal is open (checked after each poll and 400 ms after each modal closes); orders without receipts are skipped | Same as a pure queue module with tests |
| C29 | Waiters list (`get_waiters`, A and C only) every 30000 ms | Same |
| C30 | Menu poll (`get_menu`) every 6000 ms | Same |

**Manual order (modal)**

| # | Behaviour | Port |
|---|---|---|
| C31 | MANUAL ORDER opens a wide modal: table field (focus and select, attention pulse and hint "Start by writing the table number" while empty), waitress chips (hidden for W; "No waitress accounts yet ..." text when none; attention state while none chosen), menu browser by category, custom-item buttons, cart pinned right | Same layout; two columns from 900 px, stacked below |
| C32 | Menu browser: only in-stock items, categories in the configured order (unknown ones last, then by name), each tile shows name, price, and "add" or "Nx added"; tile adds one; apostrophes in names are safe (A14) | Same; the category order comes from `menu_categories.sort_order` through `config` instead of a hard-coded list |
| C33 | Cart lines: "2x name", line price, minus (one less, removes at 0), x (remove line); "No items added yet."; "TOTAL: n Br" | Same. Pure cart module with tests (merging by `menu:<id>` / `custom:<name>`) |
| C34 | Submit: empty table: "Enter a table number or name." and focus; empty cart: "Add at least one item."; waitresses exist and none chosen (not for W): "Choose the waitress who took this order."; button shows "SUBMITTING..." and is disabled; success clears the cart, the waitress and the table, closes, refetches; failure "Could not submit order: ..." (incl. the `table_in_use` sentence) | Same |
| C35 | `waiter_id` is sent as 0 for W (the server uses the session) | Same |
| C36 | The cart is kept if the modal is closed and opened again (cart is a page variable) | Same |

**Payment modal**

| # | Behaviour | Port |
|---|---|---|
| C37 | Header "Complete Order" or, for W, "Send Receipt To Cashier"; the order box (table, waitress tag not for W, lines, total, "Receipt sent by X at HH:MM" for A and C) | Same |
| C38 | Payment methods as big picture buttons (Cash, Telebirr, CBE, Hiyaw, with their images), up to 2, "Select up to 2 payment methods"; a third is refused: "You can select up to 2 payment methods." | Same; the list and which methods are bank methods come from the `payment_methods` setting (not hard-coded). The four images stay in `public/assets/payment` |
| C39 | W sees only the bank methods; tip box, totals and split box are hidden for W | Same |
| C40 | Opening the modal pre-selects the bank methods that already have a receipt and shows their uploaded photo (via `receipt_image`) | Same |
| C41 | Choosing a bank method (when a receipt is required: not for A, not for exempt tables) opens the camera at once; deselecting a method drops its photo | Same |
| C42 | Receipt chips per bank method: "Uploading X receipt...", "X receipt uploaded" with thumbnail (tap to zoom full screen) and Retake, "X: photo of the receipt required" (A: "receipt photo optional") with Take photo; exempt table: "No payment receipt needed for <table>" | Same |
| C43 | Camera: live video (back camera preferred, 1920 ideal), frame overlay, hint "Ask the client to open the payment receipt on their phone, then fit it inside the frame.", TAKE PHOTO, then Retake / Use this photo; no gallery or file option; the photo is scaled to 1280 px, JPEG 0.65; errors: no `getUserMedia` ("... Open the system in Chrome or Safari over https ..."), permission denied text; closing stops the stream | Same, getUserMedia. The brief assumed `<input capture>`; the legacy page does not use it, so the live camera is kept (the photo must be taken now) |
| C44 | Upload: `receipt_upload` multipart (`order_id`, `method`, `image`); retake replaces; ignore the result if the modal changed meanwhile; errors "Receipt photo not saved: ..." | Same |
| C45 | Split: with two methods, two amount fields "Paid with X (Br)"; first defaults to the total, second 0; editing one sets the other to total minus it (clamped 0..total, 2 decimals); hint "The two amounts must add up to the total below." | Same, pure payment module in cents with tests. **CHANGE:** inputs are whole cents internally; the field accepts decimals |
| C46 | Tip amount (text, decimal) and "Tip Given To (Waiter Name)"; summary lines Items Total, Tip, Total to Collect, which also re-clamp the split | Same |
| C47 | Waiter-name chips: names from localStorage `originWaiterNames` (max 8, newest first, case-insensitive de-duplication, removable with the small x), `originLastWaiter` remembered; the field is pre-filled with the order's waitress (A, C) or the signed-in waitress; typing highlights the matching chip; a name is remembered only after a successful completion | Same keys and rules (pure module over a storage interface, tested) |
| C48 | Confirm checks, in order: stale modal ("This order popup went stale ... tap Complete again."); no method ("Select at least one payment method."; W: "Choose how the client paid ..."); receipt still uploading; missing photo for a bank method when required ("Take a photo of the X receipt first ..."); W path; tip without a name ("You entered a tip - please write the waiter's name who received it.", field turns red and gets focus); split sum off by more than 0.5 Br ("The two payment amounts must add up to the total (n Br).") | Same texts and order |
| C49 | W path: needs a bank method with a photo; `receipt_submit` with the bank methods; toast "Receipt sent to the cashier"; button "SENDING..." | Same |
| C50 | A/C path: `complete_order` with methods, amounts, tip, `tip_note` (the raw tip text), `tip_waiter`; button "SAVING..."; success remembers the waiter name, closes, clears receipts, refetches; failure "Could not complete order: ..."; unexpected exception: "Something went wrong completing this order ..." | Same. The server recomputes the total and compares the split (A5); the client total is only shown |
| C51 | Closing the modal clears receipt state and the camera | Same |

**Menu manager (A)**

| # | Behaviour | Port |
|---|---|---|
| C52 | Modal with the add/edit form: photo picker with preview (jpeg, png, webp, gif), name, price, category (free text with the four suggestions), "Show on the public menu" tick, description, ADD TO DIGITAL MENU / SAVE CHANGES; the edit banner "Editing: name" with Cancel | Same; suggestions come from the categories in `config` |
| C53 | Validation: "Required fields missing" (name, category, price); negative price "Price cannot be negative (use 0 for a free item)."; `save_menu_item` multipart; the button is disabled while saving; photo error texts (too large "max 8 MB", wrong type, upload failed, ...) | Same |
| C54 | Item list (newest first): thumbnail or "NO PHOTO - tap edit to add", name, category and price, edit and delete icons | Same, 48px rows |
| C55 | Toggles: IN STOCK / OUT OF STOCK (`toggle_stock`), ON PUBLIC MENU / MANUAL ORDER ONLY (`toggle_public`), SENT TO KITCHEN / NOT SENT (`kds_menu_settings enabled`), kitchen colour picker (`kds_menu_settings color`); drink categories (`/drink|beverage/i`) show "NOT SENT TO KITCHEN (DRINK)" with no toggle or colour; each toggle refetches the menu | Same. The drink rule is read from `menu_categories.sends_to_kitchen` when the category exists, else the legacy regex |
| C56 | Delete: confirm "Delete this item permanently from the menu?", then `delete_menu_item` (soft delete); the edit form resets if that item was being edited | Same |

**Everything else**

| # | Behaviour | Port |
|---|---|---|
| C57 | Receipt zoom overlay (tap to close) | Same (dialog) |
| C58 | Waitress phones: single column layout, buttons full width | Same |
| C59 | Escape or the x closes a modal; closing the manual-order modal keeps its cart | Same |
| C60 | Photos shown in the menu manager and the menu browser come from `menu_image` URLs in `get_menu` | Same |

### 20.5 Data layer

`/api/v1` is a set of thin route handlers behind one catch-all route (`app/api/v1/[...path]/route.ts`), implemented in `src/server/v1/`. Every handler:

- calls `requireStaff(call, roles)` with the **same roles** as the legacy endpoint it mirrors, and the same domain function (`listPendingOrders`, `placeManualOrder`, `completeOrder`, `setKitchenReady` ...), so no rule is written twice;
- validates its body or query with zod;
- gets the Origin check, session refresh, lockout and kitchen allow-list from the same code as the legacy dispatcher (`isSameOrigin`, `authenticate`, `KITCHEN_ENDPOINTS`, `beginAttempt` inside `rejectOrder` and `masterReset`);
- speaks cents (`price_cents`, `total_cents`, `amounts_cents`, `tip_cents`) and ISO times with offsets; the legacy endpoints keep their Birr numbers until phase 9 removes them.

| Method and path | Roles | Domain call |
|---|---|---|
| `GET config` | A C W | `paymentMethods`, `customItems`, `rejectWindowSeconds` (the menu categories ride on `GET menu`) |
| `GET orders`, `GET completed`, `GET menu`, `GET requests`, `GET waiters` | as legacy | `listPendingOrders`, `listCompletedToday`, `listMenu`, `listOpenRequests`, `listWaiters` |
| `GET kds/orders`, `GET kds/recent` | A C K | `listKitchenOrders`, `listRecentlyReady` |
| `POST orders` (manual), `POST orders/:id/items`, `POST orders/:id/reject`, `POST orders/:id/complete`, `POST orders/:id/receipt-submit`, `POST orders/:id/receipts` (multipart) | as legacy | `placeManualOrder`, `addItemsToOrder`, `rejectOrder`, `completeOrder`, `submitReceipts`, `uploadReceipt` |
| `POST order-items/:id/remove`, `POST order-items/:id/reduce` | as legacy | `removeOrderItem`, `reduceItemQuantity` |
| `POST requests/:id/clear` | A C W | `clearRequest` |
| `POST menu` (multipart), `POST menu/:id/stock`, `.../public`, `.../kitchen`, `.../delete` | A C | `saveMenuItem`, `toggleStock`, `togglePublic`, `setKdsSettings`, `deleteMenuItem` |
| `GET settings/no-receipt-names`, `POST settings/no-receipt-names`, `POST settings/waitress-orders` | as legacy | `readNoReceiptNames`, `saveNoReceiptNames`, `setWaitressManualOrder` |
| `POST kds/items/:id/ready`, `POST kds/orders/:id/recall` | A C K | `setKitchenReady` |
| `POST admin/reset` | A | `masterReset` |
| `GET export/orders.csv`, `GET receipts/:id/image` | as legacy | `exportOrdersCsv`, `openReceiptImage` |

Sign-out is the existing Server Action. The client has one fetch wrapper (`src/lib/api/client.ts`, 8 s timeout, `network_error`, `not_authenticated` handling) and the polling hook (`src/lib/api/use-polled.ts`).

### 20.6 Testability

No jsdom or testing library is installed, so interactive logic lives in pure modules under `src/lib/screens/` with vitest tests: `cart`, `payment`, `waiter-names`, `reject-window`, `kitchen-state`, `receipt-queue`, `alerts` (what changed between two polls), `kds-board` (tickets, flashes, timers, `textOn`, `fmtAgo`), `fullscreen` (the intentional-exit state machine) and `report-range`. Rendered markup is tested the way `tests/pages` does it. API handlers are tested like the legacy contract tests.

### 20.7 Work order

1. This section. 2. Data layer (v1, client, hook, messages). 3. `/kds`, then `/cashier`. 4. Routing (redirects of the `.html` URLs, post-login landing, sidebar, kitchen allow-list). 5. Remove the legacy pages and what only they used; replace the tests that read them; keep `/api/legacy/*` and its tests (removal is a phase 9 cleanup). 6. Section 21.

---

## 21. Phase 8 notes

Built 2026-12-23 in the order of 20.7. Everything in the checklist of section 20 is ported except where this section says it was changed on purpose. No package was added; `public/cashier.html`, `cashier.js`, `kds.html`, `kds.js` and `public/vendor/` are gone.

### 21.1 What was built

| What | Where |
|---|---|
| `/kds` page, ticket, recent drawer, full screen | `app/kds/page.tsx`, `src/components/screens/kds/*` |
| `/cashier` page, order cards, request pills, manual order and add-item dialogs (shared menu browser and cart), payment dialog, receipt camera, Super Admin PIN, no-receipt names, master reset, menu manager | `app/cashier/page.tsx`, `src/components/screens/cashier/*` |
| Shared screen pieces (dialog that scrolls and keeps its state when the page behind it is tapped, sound button, session guard, clock) | `src/components/screens/*.ts(x)` |
| Typed `/api/v1`: one catch-all route, a route table with roles and zod bodies, cents DTOs | `app/api/v1/[...path]/route.ts`, `src/server/v1/{router,routes,read-models}.ts`, `src/lib/api/types.ts` |
| One fetch wrapper (8 s timeout, `network_error`, `bad_response`, session lost reported once) and one polling hook (`usePolled`) over a React-free poller | `src/lib/api/{client,poller,use-polled}.ts` |
| Pure modules with tests: cart, menu groups, payment and split maths, waiter name chips, reject window, kitchen state, alerts and the receipt popup queue, report range, kitchen board (timers, `textOn`, tickets, flashes), full screen state machine, receipt photo constants, the chime | `src/lib/screens/*.ts` |
| Messages for every server code, including the cashier ones | `src/lib/error-messages.ts` (`failureMessage` adds the `table_in_use` sentence that names the table and the waitress) |

### 21.2 Routing

- `/cashier.html` and `/kds.html` answer 308 to `/cashier` and `/kds` (`next.config.ts` `redirects`, which Next applies before static files).
- `roleHome`: admin `/admin`, kitchen `/kds`, cashier and waitress `/cashier`. `/login?next=` follows `/cashier` and `/kds`. The sidebar footer links open the new pages with normal client links.
- `getPageStaff` sends the kitchen account to `/kds` from every page that does not list the `kitchen` role. `/kds` lists it. A waitress opening `/kds` gets the "Not allowed" page; so does anyone on a page their role may not open. No session redirects to `/login?next=`.
- The two pages are `app/cashier` and `app/kds`, not under `(staff)`: the staff layout draws the sidebar, and these are full-screen working screens (phones, a TV). The sidebar and the screens link to each other.

### 21.3 Deliberate changes from the legacy pages

All of these are marked **CHANGE** in section 20 and exist for the reason given there. In one place:

| Change | Why |
|---|---|
| No sign-in form on the screens: no session sends the person to `/login?next=` | One sign-in page with one lockout (G1). The screens needed `whoami` only for the old resume path |
| Lost session: an error toast with "Your session expired. Sign in again.", then the sign-in page | Same message as the legacy alert, without a blocking dialog |
| `alert`, `confirm`, `prompt` replaced by dialogs and toasts; the master reset PIN and the warning are one dialog | Design system (18.3.5); the PIN and an explicit "Wipe all orders" press still guard it |
| Chime synthesised with the Web Audio API | No hotlink to a third party; still unlocked by the activate button |
| A tap outside a dialog does not close it (as before); the payment dialog follows the live order while it is open, and tells the person if the order is gone | The legacy popup kept a snapshot |
| Payment methods, bank methods, custom lines, category order, the drink rule and the reject window come from the settings through `/api/v1` | Section 9 moved them out of the page |
| Unknown error codes show a general sentence, never the raw code | 18.3.6 |
| Kitchen "sent" time is Addis time; the report date fields start on the Addis day | 18.3.6 |
| Kitchen drawer is titled "Recently served" (it holds up to 30 orders from 2 hours) | The legacy title said "Last 10" |
| A waitress's "kitchen finished" banner does not say "press Complete" | She cannot |
| Split fields keep what is typed while typing (a decimal point survives) | The legacy number input rewrote the field on every key |
| The cart and submit button stay at the bottom of the order dialogs on a phone | The legacy page put them below the whole menu |
| Added: "Connection lost" banner on the kitchen screen after a failed poll; "Loading" states before the first answer | A stale kitchen board that looks live is worse than a notice |
| Camera: the live `getUserMedia` camera of the legacy page was kept (no file picker, no gallery); the brief assumed `<input capture>` | The legacy page never used one, and the photo must be taken now |

### 21.4 Decisions beyond the brief

- **`/api/v1` is one dispatcher.** A route is `route({method, path, endpoint, roles, body, run})`. `endpoint` is the legacy name, so the kitchen allow-list (`KITCHEN_ENDPOINTS`) and the role lists are the very ones of the legacy endpoint. Ids in a path are positive integers (anything else is 404). A state change is refused unless the `Origin` matches (`bad_origin`). Domain refusals keep their legacy codes and extra fields. Bodies are zod objects, so a malformed body is `invalid_request`.
- **Cents.** Requests carry `amounts_cents` and `tip_cents`; the server turns them into the Birr numbers `completeOrder` takes (the conversion is exact). A cart line carries a menu item id or a custom name and a quantity, never a price. Responses carry `price_cents` and `total_cents`.
- **`PaymentMethod` has an `icon`** read from the `payment_methods` setting, so the pictures are not tied to names.
- **`/api/legacy/*` and its contract tests stay.** Removing them (and the `api/<name>.php` rewrite) is a phase 9 cleanup, together with the `@fortawesome/fontawesome-free` dev dependency that only `scripts/vendor-assets.ts` used (the script and `public/vendor/` are deleted here; the package is left in `package.json` because removing it means touching the lockfile) and the two unused `public/assets/payment/*.svg` pictures.
- **Tests without jsdom.** Interactive logic is in pure modules; markup is rendered with `renderToStaticMarkup` (cards, tickets, menu browser, pills, both pages for every role). Radix dialogs render in a portal after mount, so their contents are covered through the pure modules and the browser pass, not through markup tests.
- **A source-scan test** checks that the two screens use no `alert`, `confirm` or `prompt`, no `innerHTML`, no URL with a host (no hotlinks) and no emoji or exclamation marks.
- **Dark first.** The root layout renders dark unless the `origin_theme` cookie says otherwise; both screens carry the shell's theme switch in the top bar.

### 21.5 Not verified, and known consequences

- **Camera, sound, full screen and keyboard lock on a real tablet or phone.** The browser pane blocks the camera (the dialog showed its error text, which is the legacy text), has no speakers to judge a chime, and was not used for full screen. Unit tests cover the photo scaling, the chime schedule and the full screen state machine only. Test the camera over HTTPS at go-live (phase 9).
- **Hidden tab and the session (fixed in review).** The first version paused polling while the tab was hidden, so a cashier screen left in the background for longer than `session_limit_seconds` (300 s) was signed out, and alerts waited until the tab was shown. Polling now goes on while hidden, as on the legacy page, and refetches at once when the tab is shown.
- **Receipt popup queue, reject and remove confirmations and the PIN dialog** were checked through the pure modules and the API tests, and not clicked through in the browser pane (the waitress receipt flow was driven through the API with curl). The master reset dialog was not run (it would wipe the dev copy).
- **Dark theme** was not looked at in the pane (it had a light theme cookie); both themes use only tokens from `theme.css`, which the contrast test covers.
- **Two screens at once.** No second-tab check of a receipt arriving at an open cashier screen.
- **Keyboard-only use** of every dialog was not walked through; dialogs are Radix (focus trap, Escape, focus return).

### 21.6 Checks run

- `rm -rf .next`, `npx tsc --noEmit`, `npx eslint .`, `npx next build` clean; `npx vitest run` twice: 1,001 tests in 59 files, no flaky test seen (46 files and 875 tests before phase 8).
- Built server on port 3100 against `data/dev/origin-dev.db` with throw-away accounts for each role (deactivated afterwards): `/cashier` and `/kds` as admin, cashier, waitress, kitchen and no session; `/` by role; the `.html` redirects; the API guards for each role, no session and a foreign origin.
- The full flow through `/api/v1` with curl (cashier manual order for a waitress with a custom line, kitchen marks ready, waitress uploads a photo and sends it, cashier completes CBE plus Cash with a tip), with the order, receipt and kitchen log rows confirmed in the dev copy.
- In the browser pane: manual order, split payment with a tip (row confirmed in the dev copy), menu manager, waitress on a phone width (order, send receipt dialog, camera dialog), kitchen board (ready, COMPLETED flash, recently served, bring back).

### 21.7 Review and browser pass (2026-12-23)

- Each of the ten phase 8 commits type-checks and passes the suite on its own; the `/api/v1` routes allow exactly the roles of the legacy endpoints they mirror.
- In the browser on the dev copy, in the dark theme at 1024 px: `cashier.html` redirects to `/cashier` (and to `/login` without a session); guest request cleared; manual order for table 88 with a waitress and two items; the kitchen screen in a second tab showed only the kitchen item, marked it ready and flashed COMPLETED; the cashier screen showed "Kitchen finished"; completed in cash with a 30 Br tip. The row is right (items 590, tip 30, grand 620, Cash, completed by Abel, tip to Netsi, `tip_note` "30" as the legacy page wrote it). Choosing CBE opens the receipt camera as before (the pane has no camera).
- Landing and access per role on the built server: admin to `/admin`; cashier and waitress to `/cashier`; kitchen to `/kds`, and every other page sends the kitchen account back to `/kds`; waitress gets "Not allowed" on `/kds`, reports and admin; cashier on admin.
- Fixed: polling no longer pauses in a hidden tab (21.5); kitchen waits past an hour read `h:mm:ss`.

---

## 22. Phase 7 plan: live updates

### 22.1 Where phase 7 sits

Phase 7 runs **after** phase 8. Building live updates into `cashier.js` and `kds.js` would be thrown away when phase 8 deletes them. Phase 8 put every repeated read of the cashier and kitchen screens behind one client hook, `usePolled` over `createPoller` (`src/lib/api/`), polling at the legacy intervals, in hidden tabs too. Phase 7 replaces what drives that hook; the components do not change.

Today's intervals, which stay as the fallback:

| Screen | Read | Every |
|---|---|---|
| Cashier | orders | 4 s |
| Cashier | completed today | 5 s |
| Cashier | guest requests | 5 s |
| Cashier | menu | 6 s |
| Cashier | waiters | 30 s |
| Kitchen | kitchen orders | 3 s |
| Kitchen | recent panel (while open) | 5 s |

With about eight devices open, that is roughly 2 requests a second all day, most of them returning what the screen already shows. Changes take up to 4 to 6 seconds to appear.

### 22.2 Design

**The server says what changed, not the data.** The stream sends only topic version numbers. On a new version, the client refetches through the same guarded reads it uses today. Waitress scoping, roles and money formatting stay in one place, and nothing in the stream can leak another person's orders.

**Change counters kept by the database.** A new table `change_counters (topic TEXT PRIMARY KEY, version INTEGER NOT NULL)` is bumped by SQLite triggers (insert, update and delete) on the tables behind each topic:

| Topic | Tables | Who listens |
|---|---|---|
| `orders` | `orders`, `order_items`, `payment_receipts`, `kds_log` | cashier (orders, completed, receipt queue), kitchen |
| `requests` | `requests` | cashier |
| `menu` | `menu_items`, `menu_categories` | cashier, kitchen (colours, enabled items) |
| `staff` | `staff` | cashier (waiters); every stream (re-checks its own session) |
| `settings` | `settings` | cashier (waitress manual orders, no-receipt names) |

Why triggers, not an event emitted from each write function:
- Every writer is caught: the app, `import-snapshot`, `reset`, a restore, a hand-run SQL fix, a second server process. Nothing has to remember to emit.
- No noise: session touches, login log and lockout rows are in no topic, so they wake nobody. (SQLite's `PRAGMA data_version` was considered and rejected because it changes on every write, including the session touch every 30 s per signed-in person.)

**One watcher per server process.** While at least one stream is open, a timer reads `change_counters` every 250 ms (a single-row-per-topic read on the existing connection, microseconds) and notifies the streams whose topics moved. With no streams open, the timer stops.

**One stream per tab:** `GET /api/v1/live?topics=orders,requests,...`, a route handler on the Node runtime returning `text/event-stream`.
- Requires a session. Topics are filtered by role: kitchen gets `orders`, `menu` and `staff`. No session gets `401` before the stream starts.
- First event: `versions` with every subscribed topic's current number. The client refetches any topic whose number differs from the last it saw. This covers reconnects and missed events, so no periodic safety refresh is needed.
- Then a `versions` event on every change, and a comment line every 15 s as a heartbeat (keeps proxies and sleeping Wi-Fi from closing the connection, and lets the client notice a dead link).
- `retry: 3000` plus client-side jitter, so a server restart does not bring every device back in the same instant.
- Headers: `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`, `Connection: keep-alive`. `no-transform` stops Next's built-in gzip from buffering the stream; this must be proven on a built server, not assumed.
- Cleans up on `request.signal` abort: unsubscribes, clears its timers.

**Sessions.**
- **The stream keeps the sign-in alive, as polling does today.** Idle sign-out is 5 minutes (12 hours for kitchen), and today the 4-second polling is what keeps a cashier signed in all shift. Without this, live updates would sign the cashier out every 5 minutes. The screen sends `POST /api/v1/live/ping` about once a minute, and that ping, through the usual guard and the throttled `authenticateToken`, is what refreshes the session. The heartbeat only checks the session and does not refresh it, so a phone that vanishes without closing its connection is still signed out at the idle limit (23.7). Closing the screen still starts the idle clock, exactly as now.
- **Signing out reaches open screens within seconds.** Each heartbeat, and each `staff` change, re-checks the session. If it is gone (sign-out elsewhere, deactivated, deleted, expired), the stream sends `signed_out` and closes, and the page shows its sign-in screen. This keeps the promise on the admin page that deactivating someone logs them out within seconds.

**Limits.** At most 4 open streams per session and 100 per process; extras get `429`, and that tab falls back to polling. This keeps a runaway tab loop from exhausting the server. Browsers allow only 6 HTTP/1.1 connections per site, so one stream per tab, never one per topic.

**Client** (`src/lib/live/`):
- One `EventSource` per tab, held in a provider; the phase 8 hook asks it for its topic.
- While the stream is connected: no polling at all.
- While it is connecting or down: each read polls at its legacy interval, so the screens never go stale and the failure mode is exactly today's behaviour.
- Keeps the stream open when the tab is hidden, so a backgrounded cashier tab still refetches and plays the new-order and guest-request sounds. Today those wait for the browser's throttled timers, up to a minute. If the device sleeps, the stream drops and the `versions` event on reconnect catches up.
- After the tab's own successful write it refetches at once, as now, rather than waiting for the echo.
- A small "Live" / "Reconnecting" indicator in the screen header, in the 18.3 status style. The kitchen screen shows it only when not live, so the TV stays clean.

**A18, "capped `get_completed`".** It already returns only today's completed orders (Addis day). With live updates it is fetched only when `orders` changes, not every 5 s, which was the actual cost. No extra cap is needed; record A18 as done.

### 22.3 Deployment notes (phase 9)

- One `next start` process is expected. Several processes would still be correct, because each watcher reads the shared database, but each would hold its own streams.
- The HTTPS reverse proxy must not buffer `/api/v1/live` and must allow long-lived responses (idle timeout above 15 s, ideally 120 s or more). Caddy streams by default; nginx needs `proxy_buffering off` or the `X-Accel-Buffering` header (sent), and `proxy_read_timeout`.
- HTTP/2 through the proxy removes the 6-connection limit.

### 22.4 Work order (each commit builds and passes on its own)

1. Migration: `change_counters`, its seed rows and the triggers, written as a custom SQL migration. Test that each listed table bumps its topic on insert, update and delete, and that session, login and lockout writes bump nothing. Time `import-snapshot` on the real snapshot before and after; the per-row trigger cost must not slow the import noticeably.
2. `src/server/live/`: the watcher (version read, diff, subscribe and unsubscribe, timer only while subscribed) and the stream builder (event formatting, heartbeat, session re-check, limits). Unit tests use fake timers.
3. `app/api/v1/live/route.ts`: auth, role-filtered topics, headers, abort cleanup. Contract tests: `401`, first `versions` event, an event after a domain write, `signed_out` after deactivation, kitchen cannot subscribe to `requests`, `429` past the limits.
4. Client provider and the change to `usePolled` (the poller becomes the fallback); the Live indicator.
5. A latency check on a built server (`scripts/live-check.ts`, run by hand, not in the suite). It opens two cashier streams and one kitchen stream with real cookies, makes a write through the API, and asserts every stream gets the event within 1 s. It runs once with `Accept-Encoding: gzip` to prove compression does not buffer the stream.
6. Browser pass: two cashier tabs and the kitchen screen side by side. The network panel shows no polling while live. Stopping the server switches the screens to polling with the indicator showing; restarting brings them back to live. Deactivating a waitress signs her phone out within seconds.
7. `PORT_PLAN.md`: phase 7 notes, A18 marked done, phase 7 marked done in section 10, and the proxy settings added to the phase 9 row.

### 22.5 Done when

- Two cashier tabs and one kitchen screen show a change within 1 second (measured by the check in step 5 and seen in the browser).
- No polling requests while the stream is connected; polling resumes within one interval when it drops.
- A signed-in cashier with the screen open stays signed in through a full shift; signing out or deactivating someone closes their open screens within 15 s.
- The full suite, type check, lint and build are clean.

### 22.6 Decisions

All three accepted by the owner on 2026-12-23.

| # | Question | Decision |
|---|---|---|
| D1 | Should an open screen keep the person signed in, as polling does today? | **Yes.** Otherwise cashiers are signed out every 5 minutes. On 2026-12-23 the owner also chose that the page, not the heartbeat, keeps the session alive: a ping about once a minute (23.7). |
| D2 | Should a hidden or backgrounded tab stay live and play alerts? | **Yes.** Today such a tab can lag by up to a minute. |
| D3 | Should there be a slow safety refresh (for example every 60 s) even while live? | **No.** Version numbers on every reconnect already cover missed events, and the phase's done-when says no polling while live. |

No new packages: `EventSource` is built into browsers, and the server side is a Web `ReadableStream`.

---

## 23. Phase 7 notes

Built 2026-12-23 in the order of 22.4. No package was added.

### 23.1 What was built

| What | Where |
|---|---|
| `change_counters` table, seed rows and 27 triggers (custom SQL migration) | `src/db/migrations/0001_change_counters.sql` |
| Watcher (250 ms, only while subscribed), stream builder, limits (4 per session, 100 per process), `GET /api/v1/live` | `src/server/live/{watcher,hub,stream,response}.ts`, one line in `src/server/v1/routes.ts` |
| The tab's connection, its provider and the topic names | `src/lib/live/{connection,provider,topics}.ts(x)` |
| Live mode of the poller and `usePolled` (topics per read; polling is the fallback) | `src/lib/api/{poller,use-polled}.ts` |
| Live / Reconnecting indicator | `src/components/screens/LiveIndicator.tsx` |
| Check on a built server, run by hand | `scripts/live-check.ts` |

Which read listens to what: orders: `orders`, `settings`; completed and recently served: `orders`; kitchen orders: `orders`, `menu`; menu: `menu`; waiters: `staff`; requests: `requests`.

### 23.2 Where it differs from section 22, and why

| Difference | Why |
|---|---|
| The `staff` update trigger ignores `last_active_at` and `last_login_at` | Every signed-in screen refreshes `last_active_at` every 30 s with its session. Counting it would wake every stream, and 22.2 says session writes bump nothing. A column added to `staff` later must be added to the trigger; a test fails if it is not |
| The route is an entry of the `/api/v1` dispatcher, not `app/api/v1/live/route.ts` | Same guard, roles, kitchen allow-list (`live` added to it) and error mapping, with nothing written twice |
| The heartbeat is the comment line and also a `ping` event | `EventSource` does not show comments to the page, so a comment cannot reveal a dead link |
| The screen reconnects by itself (3 s, doubling to 30 s, plus up to 3 s of jitter) instead of relying on `retry` | `EventSource` gives up for good on an error status (401, 429, a proxy's 502) and adds no jitter. `retry: 3000` is still sent |
| On shutdown the server closes its streams and answers new ones `503` with `Connection: close` | Found in the browser pass: `next start` did not exit while screens were connected, because they reconnected over connections they still held. It now exits about 5 s after `SIGTERM` |
| The kitchen screen's permanent "Live" badge (K4) is gone; it shows "Reconnecting" only while the stream is down | 22.2: the TV stays clean |
| The cashier's "System live" (C1) is now the indicator: Live, Connecting (before the first answer) or Reconnecting | It states something true now |

### 23.3 Decisions beyond the plan

- A screen counts as live from the first `versions` event, not from the open connection, so a buffering proxy leaves it polling. A stream silent for 40 s is dropped and reopened.
- While live, a failed read is tried again at its old interval until one works, because no timer would otherwise repeat it.
- A change or a save that arrives during a read starts one more read after it, since the running one may have read old data.
- A change of the account's role closes the stream without `signed_out`; the reconnect gets the new role's topics.
- A tab that is shown again still reads once at once, as before. It is not a periodic refresh (D3).
- A tab refused with `429` polls and tries the stream again with the same backoff.

### 23.4 Checks run

- `rm -rf .next`, `npx tsc --noEmit`, `npx eslint .`, `npx next build` clean; `npx vitest run` twice: 1,048 tests in 65 files, no flaky test seen (1,001 tests in 59 files before phase 7).
- Import of the real snapshot into a scratch database, 8 alternating runs without and with the triggers: median 2.31 s before and 2.24 s after, no measurable difference.
- `scripts/live-check.ts` on a built server with the dev copy: every check passed. `401` without a session, no compression, the kitchen gets no `requests`, `429` on the fifth stream of a session, `signed_out` 252 ms after deactivating a throw-away account and 15.0 s after signing out elsewhere.
- Browser pane, dev copy: see the phase 7 row of section 10. An order placed elsewhere appeared on the cashier, kitchen and waitress screens 260 to 320 ms after the request was sent; deactivating the waitress took her tab to the sign-in page within 4 s. Throw-away accounts were deleted afterwards. The dev copy keeps the orders the checks placed, all rejected.

### 23.5 Not verified, and known consequences

- ~~A device that vanishes stays signed in longer than it did with polling.~~ Fixed after the review: the page ping (23.7) refreshes the session, not the heartbeat.
- No reverse proxy, HTTPS or HTTP/2 was in the way. Phones, the kitchen TV, sleep and Wi-Fi drops, and sounds from a hidden tab (D2) were not tried on real devices.
- A full shift was not run. That the session outlives the idle limit is covered by a test with a fake clock (15 minutes against a 5 minute limit).
- The "Recently served" drawer was not opened in the browser while live.
- Restoring an older database copy also restores older version numbers. Screens refetch on a different number, so only an exact coincidence would leave one stale until the next change; reload the screens after a restore.
- A later migration that rebuilds one of the counted tables drops its triggers. `tests/unit/change-counters.test.ts` fails if that happens.

### 23.6 Review and browser pass (2026-12-23)

- **`next build` opened the real database.** The public menu page called `getAppContext()` before its first request-time call, so `next build` pre-rendered it and opened whatever `DATABASE_PATH` named, by default `data/origin.db`, and migrated it. Every build since phase 6 did this; the phase 7 build added `change_counters` and its triggers to the real database at 14:41. The data is unchanged: `verify-import` on a copy passes all 15 checks and 87 identical days. Fixed in `7bda288`: pages reach the database through `pageAppContext()` (`await connection()` first, as the Next docs advise for synchronous drivers), `getAppContext()` refuses to open a database while `next build` runs, and a test keeps pages off `getAppContext()`. A build with `DATABASE_PATH` pointing at an empty folder now leaves it empty.
- In the browser on the dev copy: a cashier tab and the kitchen screen made no requests in 20 s while live; an order placed through `/api/v1/orders` appeared on the kitchen screen after 305 ms and on the cashier screen after 336 ms; stopping the server showed Reconnecting on both (and the kitchen's out-of-date banner); after a restart both went back to Live on their own.
- The owner was asked (23.5, D1) about a phone that vanishes without closing its connection, which stayed signed in until the server's TCP stack gave up because the heartbeat refreshed the session. The owner chose the page ping: see 23.7.
- Each phase 7 commit type-checks and passes on its own. One test failed once at `78d4cf1` during that check, which ran while other builds and test runs loaded the machine. It passed three reruns of that commit and five runs of the current suite; the failing test's name was not captured. Treat it as a suspected timing-sensitive test: if a suite run fails again, note the test name.

### 23.7 The page ping (2026-12-23, after the review)

- `POST /api/v1/live/ping` (endpoint name `live`, so the kitchen may call it; every role; same-origin check as every POST) answers `{ok: true, idle_seconds}`. The guard in front of it refreshes the session; the route itself does nothing else.
- The stream's heartbeat and its `staff` re-check call `authenticateToken(app, token, { refresh: false })`: they still remove an expired session and send `signed_out`, but no longer count as activity. A heartbeat written into a dead connection succeeds until the server's TCP gives up, so it proves nothing about the screen.
- `src/lib/live/keepalive.ts`, started by `LiveProvider` on the cashier and kitchen screens: the first ping a minute after the screen opens (its first reads have just refreshed the session), then every quarter of the idle limit, at most 60 s and at least 5 s, so a short `session_limit_seconds` still holds. It pings in a hidden tab too (D2), and again on `visibilitychange` and `online` if a ping is due, because timers stall while a device sleeps. A ping that finds the session gone goes through the api client, which reports the lost session once.
- Result: a phone that leaves the Wi-Fi stops pinging and is signed out at the idle limit, as it was with polling. Its stream is closed at the first heartbeat after that. Closing the screen starts the idle clock, as before. The cost is one small POST per screen per minute.
- Tests: `tests/unit/live-keepalive.test.ts` (interval, short limits, failures, wake after sleep, stop); `tests/unit/live-stream.test.ts` (the heartbeat does not refresh; a screen that only gets heartbeats is signed out after 5 minutes; a pinging one stays open for 15); `tests/contract/live.test.ts` (idle limit per role and setting, refresh past the limit, 401, `bad_origin`). 1,064 tests pass; type check, lint and build pass, and the build left `data/origin.db` untouched.
- In the browser against a built server on the dev copy: the cashier screen's only request in its first minute after loading was one `POST live/ping` (200), and curl confirmed `idle_seconds: 300`, 401 without a session and `bad_origin` from another origin.
- Noticed: when a screen opened, every read ran twice, once on mount and once on the stream's first `versions` event, because the client had seen no versions yet. Fixed next: see 23.8.
- Not verified: real phones dropping Wi-Fi, and Chrome's throttling of timers in tabs hidden for a long time (it can delay a timer to once a minute, which still leaves a ping well inside the 5-minute limit).

### 23.8 One read per endpoint when a screen opens (2026-12-23)

- The second read could not simply be dropped: it is what catches a change made between the screen's first read and the stream's first event. So the reads now say which versions they saw.
- Server: a v1 route may declare `topics`. The router then reads those counters before running the route and adds `versions` to the answer, limited to the topics the role may follow. Declared on the seven followed reads: `orders` (orders, settings), `completed`, `kds/orders` (orders, menu), `kds/recent` (orders), `menu`, `requests`, `waiters` (staff). Read before the data, the numbers can only be older than the data, which costs one extra read, never a missed change.
- Client: `src/lib/live/gate.ts`, one per `usePolled` read. An event reads again only when its numbers differ from the ones the last read saw. An event that arrives before the first read is held, and the read reads again only if that event is newer. A read compares with `>` so a busy table cannot loop. An event compares with `!==` so a restored database with lower numbers still refetches. A read without numbers falls back to reading on every event, as before. `connection.subscribe` now hands its listeners the stream's numbers.
- Tests: `tests/unit/live-gate.test.ts`; the connection passes the numbers; `tests/contract/live.test.ts` (each read's topics, newer numbers after a write, kitchen limited to its topics, a read and the stream agree); `tests/unit/live-screens.test.ts` checks that each screen read follows the same topics as its route. 1,075 tests pass; type check, lint and build pass, and the build left `data/origin.db` untouched.
- In the browser against a built server on the dev copy: the cashier screen read each of its five endpoints once and opened the stream, with no second round. Two stock toggles of menu item 29 (left as it was) each caused exactly one menu read, about 180 ms later.


---

## 24. Phase 9 notes: deployment (2026-12-24)

- Target: an Ubuntu 24.04 VPS with Docker, `docker-compose.yml` (app plus nginx), HTTPS from Let's Encrypt, and the code pulled from GitHub. The owner's choices: Compose layout, a domain name, git pull, and the push of `main` to GitHub (it was already up to date).
- Files: `Dockerfile` (Node 22, `next build`, runs as `node`, health check on `/api/v1/config`), `.dockerignore`, `docker-compose.yml`, `deploy/nginx/origin.conf.template` (HTTP redirect, certificate challenge, TLS 1.2 and 1.3, HTTP/2, 10 MB body limit, `/api/v1/live` unbuffered with a 120 s read timeout, `X-Forwarded-For` replaced by nginx), `deploy/server.env.example`, `deploy/backup.sh` (snapshot plus a copy of `storage/` to a second disk), and `DEPLOY.md` (the runbook: setup, certificate, import, accounts and secrets, backups, the checklist before the first service day, updates).
- Data stays out of git: `data/`, `storage/`, `deploy/letsencrypt/`, `deploy/certbot-www/` and `.env` are ignored.
- **Not verified here:** Docker is not installed on this Mac, so the image has not been built and the compose stack, certificate issue and nginx config have not been run. The Next build and all 1,075 tests pass. The first run on the server is the test.
- Open for the owner: the domain name, the certificate email, snapshot retention (each snapshot is about 43 MB), and whether the second disk is a second physical disk or another machine.

---

## 25. Phase 9a: move the database to Postgres (planned 2026-12-24)

**Why.** The owner wants Postgres, and the VPS is a cloud host, which section 1 already names as the case that needs a database other than SQLite. The data stays on the server: a Postgres container in `docker-compose.yml` with its data folder under `/srv/origin`.

**Decisions (owner, 2026-12-24).** Postgres runs as a container on the VPS, not a managed service. The app stays one process.

**Scope.** 164 synchronous call sites in 34 files and 21 transactions become asynchronous. `schema.ts` moves to `pg-core`. Migration `0000` and `0001` are rewritten for Postgres, and the change-counter triggers become PL/pgSQL functions. The `.db` backup copy becomes `pg_dump`. The import, verify, reset and bootstrap scripts, and 51 test files that use an in-memory database, move to a real Postgres.

**Work order.** Each step builds, type-checks and passes its tests on its own.
1. Local Postgres for tests. The Mac already runs PostgreSQL 14.19 (Homebrew, shared with other projects), so it is used as it is. This work uses only two new databases, `origin_test` and `origin_dev`, both owned by the same user; no other database is touched. The Postgres 17 install started by mistake was stopped before it finished. Test helpers give each test file its own schema. The VPS image should be the same major version (`postgres:14`) or a version the tests have been run against.
2. Schema and migrations for Postgres, with the change-counter triggers.
3. Async data layer: every query and transaction awaited, `openDb` and `migrateDb` async.
4. Live watcher reads the counters asynchronously, with the same 250 ms interval and the same version logic.
5. Backups: `pg_dump` in place of `VACUUM INTO`, same file names and `backups` rows; the legacy JSON stays as it is.
6. Import, verify, reset and bootstrap scripts on Postgres. The real-data check must still show 15 passing checks and 87 days identical to the legacy totals.
7. Compose: a `postgres` service, `DATABASE_URL` in `.env`, the app waits for the database to be healthy, and `backup.sh` runs `pg_dump`.
8. Runbook (`DEPLOY.md`) updated for Postgres; the SQLite-specific steps removed.

**Done when.** All tests pass on Postgres; the real-data check passes on a copy of the snapshot; the compose stack starts with Postgres as the only database.

## 26. Phase 9a notes: PostgreSQL (2026-12-24)

**Changed for anyone running the app or a script.** `DATABASE_PATH` and the `--db` and `--out` options are gone. The app, `db:import`, `db:verify`, `staff:bootstrap`, `reset:set-pin` and `backup:snapshot` all take the database from `DATABASE_URL`, and there is no default. `db:import` fills an empty database and refuses one that holds data. A `DATABASE_URL` for the local server over its socket is `postgresql://%2Ftmp/origin_dev`. `pg_dump` must be on the PATH (or named by `PG_DUMP`) and must not be older than the server.

**Tests** need a local PostgreSQL and the database `origin_test` (`TEST_DATABASE_URL` overrides; the name must end in `_test`). Each test app creates its own schema and drops it. The real-data tests import the snapshot into such a schema and skip when the snapshot or the photos are absent.

**Decisions taken while building it**

- **One writer at a time.** SQLite ran one transaction at a time, and the rules relied on it (one open order per table, one completion per order, the lockout counter, the last admin). On PostgreSQL every transaction that reads before it writes goes through `writeTransaction`, which takes an advisory lock. This fits one restaurant; row-level locking per rule would be the next step if it ever did not.
- **Consistent reads.** Reports, the order screens, the CSV export and the snapshot JSON read inside one `repeatable read` transaction.
- **Snapshots.** `pg_dump --snapshot` uses the same database snapshot the JSON is read from. The copy keeps the `.db` name; it is a custom-format dump for `pg_restore`. A master reset holds writers off from the snapshot until the delete has committed, so nothing can be deleted without being in the snapshot.
- **Types.** Every whole number is `bigint` (SQLite integers were 64-bit). Datetimes stay `text` in UTC ISO-8601, so comparisons and the report rules are unchanged. The server database uses the `C` locale, so names sort and lower-case as before.
- **Change counters** are bumped by statement-level triggers, only when a row changed; the `staff` update trigger is row-level because a column list cannot have a transition table.
- **Migrations** were regenerated for PostgreSQL, not converted: no Postgres database existed yet. `drizzle-kit` writes `"public".` in foreign keys; remove it from a new migration, or the per-schema tests fail.
- **Compose.** `DATABASE_URL` is in `.env` and is built there from `POSTGRES_PASSWORD`, so the password is written once. `backup.sh` needs no command of its own: the snapshot it takes runs `pg_dump`.

**Checks run.** Type check, lint, build and the tests on PostgreSQL 14.19. On a copy of the data in `origin_dev`: `db:import` and `db:verify` pass all 15 checks with 87 identical days; `scripts/live-check.ts` passes on a built server; every page and export answers; a full dump restores.

**Not verified.** Docker is not installed on this Mac: the image, the compose stack, the postgres service and the `DEPLOY.md` commands have not been run.

**Review (2026-12-24).** Rerun independently: type check, lint, build, 1,092 tests, `scripts/live-check.ts` (changes heard after about 237 ms) and every staff page on a built server. A type-aware lint found no unawaited promise in server code. Found and fixed: `import/`, where `DEPLOY.md` puts the snapshot (PIN hashes, scan key) and the receipt photos, was ignored by neither git nor the image build, so `docker compose up --build` would have copied it into the image. `tests/unit/deploy-ignores.test.ts` guards this.

## 27. Collapsible sidebar and global search (2026-12-24)

The owner reversed two decisions of section 18.3 on 2026-12-24.

### 27.1 The sidebar

- From 900px up: pinned open (232px, takes room) or collapsed (64px rail). The button at the bottom of the sidebar switches and is kept in the `origin_sidebar` cookie (`open` or `collapsed`), read on the server. With no cookie the width of the window decides (open from 1280px), in CSS, so the server render needs no guess.
- Collapsed, a mouse resting on the rail for 100 ms opens the full sidebar over the page; it closes 200 ms after the pointer leaves. Keyboard focus (`:focus-visible`) opens it at once; Escape, or focus leaving, closes it. Touch and pen never open it. The timing and the rules are in `src/lib/sidebar.ts`.
- Icons stay at the same place in both states and labels only fade, so nothing moves under the pointer. The footer is now one row each for the button, the person, the theme and sign out. The icon tooltips are gone, and with them `components/ui/tooltip.tsx`.
- The drawer below 900px and printing are as before.

### 27.2 The global search

- Cmd+K or Ctrl+K opens and closes it (not with Alt or Shift; a Mac user typing in a field keeps Ctrl+K). The Windows key cannot be used: Windows keeps Win+K for itself. It does not open over another dialog.
- Admin and cashier, on the staff pages and `/cashier`. Buttons in the sidebar, the mobile bar and the cashier header.
- `GET /api/v1/search?q=` (`src/server/domain/search.ts`) answers at most five orders, staff and menu items. The server keeps each group to its roles. Pages are matched in the browser from the role's navigation.
- An open order leads to `/cashier`; a completed or cancelled one to the daily report of its Addis day with `?order=<id>`, which the server turns into the right page and marks the row. A staff member leads to `/admin/staff?staff=<id>`; a menu item to `/cashier?menu=<id>`, the menu manager narrowed to it.

### 27.3 Decisions beyond the brief

- **Menu items are for the Super Admin only.** The cashier screen gives the menu manager to the admin alone (20.4 C3), although the endpoints also accept a cashier, so a cashier's result would lead nowhere.
- An open order with no items, and a completed order with no completion time, are on no screen and are left out of the search.
- A number matches an order number or a whole table label; `#number` means the order number; other text matches the start of a table label. One digit is enough for orders; names need two characters.
- A receipt that arrives while the search is open on `/cashier` waits until it closes, as it does for any dialog.
- Results open in the same tab, also from `/cashier`; Cmd or Ctrl with Enter or a click opens a new one.
- No index was added: the queries read a few small tables, the largest about 13,000 orders, and a "contains" or case-blind match could not use an ordinary index.

### 27.4 Checks run

Type check, lint, the tests (PostgreSQL, `origin_test`) and the build. `EXPLAIN` of the order queries on `origin_dev`.

### 27.5 Review and browser pass (2026-12-24)

Rerun independently: type check, lint, tests and build. On a built server with the data in `origin_dev`, signed in as admin: collapsing, hover (the page does not move), keyboard focus and Escape, the default below 1280px, Cmd+K and Ctrl+K, no palette over an open dialog, the search at 375px and in both themes, and results that open an order (also on the last page of its day), a staff member and a menu item. The order query takes about 5 ms.

**Not verified.** A real touch tablet, Windows and Linux, a screen reader, and the cashier role in a browser (its access is covered by the contract tests). In the `C` locale of the server database, case is ignored for ASCII letters only, so a name written in another alphabet must be typed as it is stored.

**Found and fixed (older than this work).** Below 900px the navigation drawer stayed open over the page after a link in it was tapped, because the layout stays mounted between pages. A link now closes it (`MobileBar.tsx`).
