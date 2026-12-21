# Origin Restaurant ERP: port audit (PHP to Next.js)

Source: `/Users/prom2/Downloads/origin.zip`, extracted read-only to `/private/tmp/claude-501/s/834384625706/scratchpad/origin` (28 files, about 185 KB).

## 1. What the archive actually contains

- **It is a frontend only.** There is no PHP, no SQL schema, no config and no upload folders. The 31 `api/*.php` endpoints the pages call are missing from the zip. Their request and response shapes below are inferred from how the JavaScript uses them.
- **`net.js` is a mock backend loaded first on every page.** It overrides `window.fetch` and fakes every `api/*.php` call. Details are in section 3, item 2.
- **The license forbids this port without permission.** See section 3, item 3.
- Pages: `cashier.html` (orders, payments, menu manager, waitress flow), `kds.html` (kitchen screen), `admin.html` (staff and login monitor), `report.html`, `kds_report.html`, `receipts_report.html` (reports), `backup.html`, `index.html` (public menu), `lock.html` (table QR gate).

If the PHP repo exists, share it and I will check this list against the real endpoints.

## 2. Missing backend endpoints

All are called from the frontend as `api/<name>.php`. Auth is cookie-session based; `not_authenticated` is the expected error when a session has expired. Responses are JSON with `ok` unless noted.

| # | Endpoint | Method | Called from | Request | Response fields the UI reads | Notes |
|---|---|---|---|---|---|---|
| 1 | `login.php` | POST | cashier.js:150, kds.js:87 | `{username, pin}` | `ok, role (admin/cashier/waitress), name`; errors `invalid_login`, `username_and_pin_required`, `too_many_attempts` | Needs server-side lockout. |
| 2 | `logout.php` | POST | cashier.js:174, kds.js:101 | none | `ok` | |
| 3 | `get_menu.php` | GET | cashier.js:203 | none | `items[{id,name,price,category,description,image,in_stock,show_public,kds_enabled,kds_color}]` | Admin view includes hidden items. Public menu needs a filtered variant. |
| 4 | `get_orders.php` | GET | cashier.js:225 | none | `waitress_manual`, `orders[{id,table_no,created_at,age_seconds,source,waiter_name,needs_receipt,receipt_sent_at,receipt_sent_by,receipts[{id,method}],items[{id,item_name,price,quantity,kds_status}]}]` | Polled every 4 s. Must be scoped to the waitress's own orders for that role. |
| 5 | `get_completed.php` | GET | cashier.js:292 | none | `orders[{id,table_no,waiter_name,...}]` | Polled every 5 s. Needs a cursor or limit. |
| 6 | `get_requests.php` | GET | cashier.js:319 | none | `requests[{id,type,table_no}]` | Types include "The Bill". |
| 7 | `clear_request.php` | POST | cashier.js:328 | `{id}` | `ok` | |
| 8 | `get_waiters.php` | GET | cashier.js:284 | none | `waiters[{id,name}]` | Polled every 30 s. |
| 9 | `waitress_manual_toggle.php` | POST | cashier.js:220 | `{enabled}` | `ok, enabled` | Global switch. |
| 10 | `no_receipt_names.php` | GET / POST | cashier.js:274, 278 | POST `{names: "Beu, Lomi"}` | GET `names` (string); POST `ok, names` | Delivery-company table names that skip receipts. |
| 11 | `manual_order.php` | POST | cashier.js:578 | `{table_no, items[{menu_item_id,name,price,quantity}], waiter_id}` | `ok`; error `table_in_use`, `waiter_invalid`, `empty_cart` | **Client sends prices.** See section 3, item 4. |
| 12 | `update_order.php` | POST | cashier.js:704, 712, 740 | `{action:"update_qty", order_item_id, quantity}` / `{action:"remove_item", order_item_id}` / `{action:"add_items", order_id, items[]}` | `ok`; error `order_not_editable` | Removals must be logged for the "Removed Items" report. |
| 13 | `delete_order.php` | POST | cashier.js:677, 696 | `{order_id, admin_pin?}` | `ok`; errors `admin_pin_required`, `wrong_admin_pin`, `too_many_attempts`, `order_not_found_or_completed` | Enforces the 5-minute reject window. |
| 14 | `complete_order.php` | POST | cashier.js:924 | `{order_id, payment_methods[], payment_amounts[], tip, tip_note, tip_waiter}` | `ok`; errors `receipt_required`, `receipt_photo_missing`, `order_not_editable` | Server must recompute totals. |
| 15 | `receipt_upload.php` | POST multipart | cashier.js:1039 | `order_id, method, image` | `ok, receipt{id}`; errors `image_too_large`, `bad_image_type`, `upload_dir_unwritable` | Photos go to a private folder. |
| 16 | `receipt_submit.php` | POST | cashier.js:889 | `{order_id, methods[]}` | `ok`; errors `receipt_photo_missing`, `waitress_cannot_complete` | Waitress sends the receipt; cashier completes. |
| 17 | `receipt_image.php` | GET | cashier.js:771 (`?id=`) | `id` | image bytes | Must be auth-gated. |
| 18 | `export_csv.php` | GET | cashier.js:1079 (`?start&end`) | dates | CSV download | |
| 19 | `reset.php` | POST | cashier.js:1089 | `{pin}` | `ok` | Master reset. Takes a snapshot first (per UI copy). Admin PIN. |
| 20 | `toggle_stock.php` | POST | cashier.js:472 | `{id}` | `ok` | Server flips the value. |
| 21 | `toggle_public.php` | POST | cashier.js:459 | `{id}` | `ok` | Server flips the value. |
| 22 | `kds_menu_settings.php` | POST | cashier.js:463, 468 | `{id, color}` or `{id, enabled}` | `ok` | Two shapes in one endpoint. |
| 23 | `save_menu_item.php` | POST multipart | cashier.js:430 | `id?, name, price, category, description, show_public, image?` | `ok`; errors `image_required`, `image_too_large` (8 MB), `bad_image_type`, `upload_dir_unwritable`, `missing_fields` | |
| 24 | `delete_menu_item.php` | POST | cashier.js:477 | `{id}` | `ok` | |
| 25 | `kds_orders.php` | GET | kds.js:112, boot | none | `orders[{id,table_no,created_at,age_seconds,waiter_name,items[{id,item_name,quantity,kds_status,kds_color,wait_seconds}]}]` | Also used as the session probe on kitchen load. Polled every 3 s. |
| 26 | `kds_ready.php` | POST | kds.js:198, 263 | `{order_item_id, ready}` | `ok, order_done`; error `order_not_editable` | |
| 27 | `kds_recent.php` | GET | kds.js:235 | none | `orders[{id,table_no,waiter_name,ready_at,ago_seconds,can_undo,items[{item_name,quantity}]}]` | |
| 28 | `kds_quick_remove.php` | POST | kds_report.js:43 | `{log_id}` | `ok`, `error` | |
| 29 | `staff_manage.php` | POST | admin.js:26 | `{action: add/set_color/set_active/rename/reset_pin/delete, id?, name?, pin?, role?, color?, active?}` | `ok`; errors `pin_format`, `pin_in_use`, `name_required`, `name_in_use`, `cannot_edit_self`, `cannot_delete_admin`, `bad_color`, `role_column_locked`, `not_authenticated` | |
| 30 | `login_log_delete.php` | POST | admin.js:3 | `{ids[]}` or `{all:true, view}` | `ok`, `error` | |
| 31 | `backup_download.php` | GET | backup.html:77 (`?action=now`) | none | file download | |

### Page-level routes that rely on server-rendered HTML

These pages are static shells. The data cells, summary values and names are empty. Their markup was produced by PHP, and the zip does not have it.

- `report.html?start&end`: summary (Orders, Items Sold, Items Total, Tips Total, Grand Total, Rejected/Cancelled, Removed Items), tables Tips By Staff, Items Served, Completed Orders, Rejected/Cancelled, Removed Items. Header shows "LOGGED IN - (CASHIER)" with no name.
- `kds_report.html?start&end`: Items Cooked, Every Dish Sent Out, Kitchen vs Sales check. Expects `#cmpTable`, `#cmpFilter` and `span.qr` rows that are not in the static HTML.
- `receipts_report.html?start&end`: receipt photo rows, "Bank Payments Without A Receipt Photo".
- `admin.html?view=all|login|failed`: staff table, login monitor, summary (Logins 24h, Failed 24h, Staff accounts).
- `backup.html`: backup files list, auto-log files, snapshots.
- `index.html` (public menu): `#live-menu` shows "No items found." and no script fetches anything. The table label reads "Origin | Standby".

### Endpoints the UI promises but nothing calls

- **Public menu** for `index.html` (filtered to `show_public=1` and `in_stock=1`).
- **Table session validation** for `lock.html`. The QR link is `?key=…&table=…`. Nothing checks `key`.
- **Customer ordering or request creation.** The public page has no ordering UI, and nothing creates the "The Bill" requests the cashier reads. Confirm whether customer ordering is in scope.
- **Backup listing, snapshots and auto-log.** Only the download link exists. The page copy promises auto-logs on completion or cancel, and snapshots before reset.
- **Session probe and revocation.** `admin.html` says deactivating a cashier logs them out within seconds. The frontend has no check for this beyond `not_authenticated` on the next call.
- **Staff list as JSON.** The staff table is server-rendered only.
- **CSRF token.** All state changes are JSON or multipart POSTs with no token.

## 3. Breaking and risky parts

### A. Blockers

1. **The archive is incomplete.** Without PHP and the DB schema, the port has to reconstruct the schema and business rules from the JavaScript. Tables are implied: staff (with a role enum), menu items, orders, order items, receipts, requests, login logs, settings, backups.
2. **`net.js` is an authentication bypass.** On `api/login.php` it returns `ok:true, role:"admin"` for any username and PIN. Every other call returns `ok:true` with empty arrays. It also rewrites `get_waiters`, `receipt_upload` and `receipt_submit` to fetch `""`, which returns the HTML page, so those calls break. Do not port this file. Check whether any deployed copy includes it, because it grants super admin to anyone.
3. **The license blocks porting without permission.** `LICENSE.txt` says no one may "build derivative works from it" without written permission from the copyright holder (Kidus, built by Lexov). A Next.js rewrite is a derivative work. Confirm rights before writing code.

### B. Trust boundary: the frontend enforces these, but the server must too

4. **Client-supplied prices.** `manual_order`, `update_order add_items` and the menu buttons send `price` from the browser (cashier.js:578, 740, `cartAddMenuItem`). The server must look up prices by `menu_item_id`.
5. **Client-computed payment split.** `complete_order` takes `payment_amounts` and `tip` from the client. The client allows a 0.5 Br mismatch. The server must recompute the total and reject mismatches.
6. **The 5-minute reject window exists only in the client** (cashier.js:`REJECT_WINDOW_SECONDS`). `delete_order` and `update_order` must enforce it on the server, using server time.
7. **Waitress scoping is hidden in the UI only** (`role-waitress` class). `get_orders`, `get_completed`, `receipt_image` and `receipt_submit` must restrict a waitress to her own orders.
8. **Admin-only actions** (`reset.php`, `staff_manage.php`, `kds_quick_remove.php`, delete with admin PIN, `waitress_manual_toggle`) must check the role server-side.
9. **Brute force.** The PIN is 4 to 6 digits. The UI handles `too_many_attempts`, but the server must enforce lockout per user and per IP.
10. **Master reset uses a browser `prompt()` for the admin PIN** (`secureClearOrders`). `reset.php` wipes all orders. Add a second confirmation on the server and an audit log entry.
11. **The table QR gate is forgeable.** `lock.js` only checks that `key` and `table` exist in the URL. Nothing validates `key`.
12. **Third-party resources.** `html5-qrcode` is loaded from unpkg with no integrity hash (lock.html). Two pages hotlink audio from `assets.mixkit.co` (cashier.js, kds.js). Google Fonts and FontAwesome load from CDNs. Bundle these locally in the port. The audio hotlink is also an availability risk.
13. **XSS-prone rendering.** Around 22 `innerHTML` template strings interpolate data (cashier.js, kds.js, lock.js, report.js). `escapeHtml` is duplicated in two files. Inline `onclick` handlers embed data. Port with React rendering and event handlers.

### C. Bugs found by reading

14. **Menu item names with an apostrophe break the add buttons.** In cashier.js:525 the name goes into an inline `onclick` as `'${escapeAttr(i.name)}'`. `escapeAttr` is `escapeHtml` (cashier.js:1098), which turns `'` into `&#39;`. The HTML parser decodes that back to a raw `'` inside the JavaScript string, so "Chef's ..." produces a syntax error. This affects the manual-order and add-item builders. Fix with `data-*` attributes or React handlers.
15. **`staff.role` may lack `waitress` on existing databases.** admin.js:`ERR.role_column_locked` tells the operator to run `ALTER TABLE staff MODIFY role ENUM(...)` by hand in phpMyAdmin. The migration must be part of the port, or creating waitress accounts fails on unmigrated databases.
16. **Recall is not atomic.** kds.js `recallOrder` calls `kds_ready` once per item. A partial failure leaves the order half-restored. Add a batch endpoint in a transaction.
17. **The kitchen screen can freeze.** `fetchOrders` returns early while `inFlight > 0`. `api()` has no timeout, so one hung request stops all updates.
18. **Polling load.** Each cashier terminal polls 5 endpoints (every 4, 5, 6 and 30 s). Each kitchen screen polls every 3 s. `get_completed` returns the full list each time. Plan SSE or a WebSocket channel, or cursor-based endpoints.
19. **Timestamps.** `created_at`, `receipt_sent_at` and `ready_at` are parsed with `.replace(' ', 'T')`, which makes them naive local time. Return ISO-8601 with an explicit offset (Addis Ababa, UTC+3, no DST).
20. **Front-end expectations with no matching markup.** `kds_report.js` expects `#cmpTable`, `#cmpFilter` and `span.qr`. `index.js` expects `.item-img`, `.cat-group` and `details.item-wrapper`. `index.html` produces none of these.
21. **Report and admin pages are empty shells.** Every value cell, the name in the status line and "Showing ." are blank. This is server-rendered content to rebuild.
22. **Placeholder content.** The Instagram link is `href="#"`. The table label reads "Origin | Standby".

### D. Hardcoded business rules to move into data

23. Category order (`Chaofan`, `Hotdog & Steak`, `Drinks`, `Extras`) in cashier.js. Drink detection is a regex on category names (`/drink|beverage/i`).
24. Custom items "Foil Paper" (40 Br) and "Take-away Bag" (30 Br) are hardcoded in cashier.html.
25. Payment methods (Cash, CBE, Telebirr, Hiyaw) are hardcoded in HTML and `isBankMethod`. Receipt rules depend on them.
26. Delivery-company names "Beu" and "Lomi" appear in UI copy.
27. Currency "Br" and phone numbers are hardcoded.
28. Image upload limits differ: menu photos allow GIF and reach 8 MB; receipt photos allow JPG, PNG and WEBP only.

## 4. Suggested port order

1. Get the PHP source and DB schema (or agree to rebuild the schema from section 2).
2. Settle the license question (section 3, item 3).
3. Build the Next.js API routes with the same JSON contract as section 2, so the existing pages can move one at a time.
4. Enforce the trust-boundary rules (section 3, B) on the server before any UI work.
5. Replace polling with SSE or cursors.
6. Rebuild the server-rendered reports and admin pages from data.

## 5. Open questions for you

- Do you have the PHP backend and database schema? Which database is it (MySQL/MariaDB is implied by phpMyAdmin)?
- Do you have written permission from the copyright holder (Kidus / Lexov) for this port?
- Is customer self-ordering from the public menu in scope, or is the public page menu-only?
- Is any copy of this frontend deployed with `net.js` in place?
