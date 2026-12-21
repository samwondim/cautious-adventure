-- Origin Restaurant: schema reverse-engineered from
--   snapshot_manual_2026-12-18_110032.json (generated 2026-12-18 11:00:32 +03:00)
-- Target dialect: MySQL / MariaDB (inferred from phpMyAdmin references and PHP PDO output).
-- Types are INFERRED from the JSON values, not read from a real schema.
-- Settings values (PIN hash, scan key) are deliberately NOT stored here.

CREATE TABLE staff (                       -- NOT in snapshot; inferred from orders.*_id and admin UI
  id            INT PRIMARY KEY AUTO_INCREMENT,
  name          VARCHAR(100) NOT NULL,     -- displayed as "username"
  pin_hash      VARCHAR(255) NOT NULL,     -- bcrypt ($2y$) assumed
  role          ENUM('admin','cashier','waitress') NOT NULL DEFAULT 'cashier',
  color         CHAR(7),
  active        TINYINT(1) NOT NULL DEFAULT 1,
  last_login_at DATETIME NULL,
  last_active_at DATETIME NULL,
  created_at    DATETIME NOT NULL
);

CREATE TABLE menu_items (
  id            INT PRIMARY KEY AUTO_INCREMENT,
  name          VARCHAR(150) NOT NULL,
  price         DECIMAL(10,2) NOT NULL,
  category      VARCHAR(50) NOT NULL,      -- values seen: Chaofan, Hotdog & Steak, Drinks, Extras, Takeaway, BEU, Lomi
  description   TEXT,
  in_stock      TINYINT(1) NOT NULL DEFAULT 1,
  sort_order    INT NOT NULL DEFAULT 0,
  show_public   TINYINT(1) NOT NULL DEFAULT 1,
  image         VARCHAR(255) NULL,         -- e.g. uploads/menu/item_<hex>.png
  kds_enabled   TINYINT(1) NOT NULL DEFAULT 0,
  kds_color     CHAR(7) NULL,
  kds_takeaway  TINYINT(1) NOT NULL DEFAULT 0,
  created_at    DATETIME NOT NULL
);

CREATE TABLE orders (
  id                 INT PRIMARY KEY AUTO_INCREMENT,
  table_no           VARCHAR(50) NOT NULL,  -- FREE TEXT: '1'..'27', 'Klik', 'KLIK', 'Lomi', 'Beu', 'Out', 'Takeaway', '555', '6 floor'
  status             ENUM('pending','completed','cancelled') NOT NULL,
  source             VARCHAR(20) NOT NULL,  -- only 'manual' in this export (QR/customer path absent)
  payment_methods    VARCHAR(100) NULL,     -- denormalised summary; semantics unknown
  payment_method_1   VARCHAR(20) NULL,      -- Telebirr | CBE | Cash | Hiyaw
  payment_amount_1   DECIMAL(10,2) NULL,
  payment_method_2   VARCHAR(20) NULL,
  payment_amount_2   DECIMAL(10,2) NULL,
  tip                DECIMAL(10,2) NOT NULL DEFAULT 0,
  tip_note           VARCHAR(255) NULL,     -- raw text the cashier typed
  tip_waiter         VARCHAR(100) NULL,     -- free text name; should be a FK to staff
  items_total        DECIMAL(10,2) NOT NULL,
  grand_total        DECIMAL(10,2) NOT NULL,
  created_at         DATETIME NOT NULL,
  completed_at       DATETIME NULL,         -- null for pending and cancelled
  completed_by_id    INT NULL,              -- -> staff.id (no FK declared in export)
  completed_by_name  VARCHAR(100) NULL,     -- denormalised copy
  cancelled_by_id    INT NULL,              -- column exists but is NEVER filled (0 of 175 cancelled)
  waiter_id          INT NULL,              -- -> staff.id (role waitress)
  waiter_name        VARCHAR(100) NULL,     -- denormalised copy
  receipt_sent_at    DATETIME NULL,
  receipt_sent_by    VARCHAR(100) NULL,
  receipts_purged    TINYINT(1) NOT NULL DEFAULT 0,
  owner_added        TINYINT(1) NOT NULL DEFAULT 0
);

CREATE TABLE order_items (
  id            INT PRIMARY KEY AUTO_INCREMENT,
  order_id      INT NOT NULL REFERENCES orders(id),
  menu_item_id  INT NULL REFERENCES menu_items(id),  -- NULL for custom items (Foil Paper, Take-away Bag) - ~5% of rows
  item_name     VARCHAR(150) NOT NULL,     -- copied at order time (menu renames/deletes do not change it)
  price         DECIMAL(10,2) NOT NULL,    -- copied at order time; client-supplied, see audit
  quantity      INT NOT NULL,
  kds_status    ENUM('pending','ready','none') NOT NULL,  -- 'none' = not sent to kitchen
  kds_sent_at   DATETIME NOT NULL,
  kds_ready_at  DATETIME NULL,
  kds_ready_by  VARCHAR(100) NULL
);

CREATE TABLE kds_log (                     -- append-only audit of kitchen timing; NO foreign keys in practice
  id            INT PRIMARY KEY AUTO_INCREMENT,
  order_id      INT NOT NULL,              -- 6 rows point to orders that no longer exist
  order_item_id INT NOT NULL,              -- 83 rows point to order_items that no longer exist
  menu_item_id  INT NOT NULL,
  table_no      VARCHAR(50) NOT NULL,
  item_name     VARCHAR(150) NOT NULL,
  quantity      INT NOT NULL,
  sent_at       DATETIME NOT NULL,
  ready_at      DATETIME NOT NULL,
  prep_seconds  INT NULL,
  ready_by      VARCHAR(100) NOT NULL
);

CREATE TABLE payment_receipts (
  id                    INT PRIMARY KEY AUTO_INCREMENT,
  order_id              INT NOT NULL REFERENCES orders(id),
  method                ENUM('CBE','Telebirr','Hiyaw') NOT NULL,
  image_path            VARCHAR(255) NOT NULL UNIQUE,   -- rc_YYYYMMDD_HHMMSS_<hex>.jpg, stored in private folder
  expected_amount       DECIMAL(10,2) NOT NULL,
  captured_by_id        INT NOT NULL,      -- -> staff.id
  captured_by_name      VARCHAR(100) NOT NULL,
  created_at            DATETIME NOT NULL,
  captured_at           DATETIME NOT NULL,
  confirmed             TINYINT(1) NOT NULL DEFAULT 1,
  confirmed_at          DATETIME NULL,
  -- OCR fields: every row has ocr_status='off', so these are unused in practice
  ocr_status            VARCHAR(20) NOT NULL,
  ocr_edited            TINYINT(1) NOT NULL DEFAULT 0,
  ocr_uncertain         TINYINT(1) NOT NULL DEFAULT 0,
  amount                DECIMAL(10,2) NULL,
  payer_name            VARCHAR(150) NULL,
  receiver_name         VARCHAR(150) NULL,
  reference_no          VARCHAR(100) NULL,
  detected_bank         VARCHAR(50) NULL,
  receipt_time          DATETIME NULL,
  receipt_time_ocr      DATETIME NULL,
  time_status           VARCHAR(20) NULL,
  time_diff_sec         INT NULL,
  time_edited           TINYINT(1) NOT NULL DEFAULT 0,
  time_override         TINYINT(1) NOT NULL DEFAULT 0,
  -- snapshot of the order at the moment it was deleted/kept
  order_deleted         TINYINT(1) NOT NULL DEFAULT 0,
  kept_table_no         VARCHAR(50) NULL,
  kept_waiter_name      VARCHAR(100) NULL,
  kept_completed_by_name VARCHAR(100) NULL,
  kept_completed_at     DATETIME NULL,
  kept_grand_total      DECIMAL(10,2) NULL
);

CREATE TABLE settings (
  setting_key   VARCHAR(100) PRIMARY KEY,
  setting_value TEXT NOT NULL
  -- Keys seen: schema_v2..schema_v11 and auth_schema_v2 (migration markers),
  -- kds_drinks_purged_v1, master_reset_pin_hash (bcrypt), scan_key (QR/table key),
  -- no_receipt_names ("Beu, Lomi"), receipts_last_purge (unix ts),
  -- session_limit_seconds (300), waitress_manual_order (0/1).
);

CREATE TABLE requests (                    -- table exists but has 0 rows; columns UNKNOWN
  id        INT PRIMARY KEY AUTO_INCREMENT,  -- frontend reads: id, type ("The Bill"...), table_no
  type      VARCHAR(50) NOT NULL,
  table_no  VARCHAR(50) NOT NULL,
  created_at DATETIME NULL
);

-- Not in the export but referenced by the app: login_log (admin "Login Monitor"),
-- backup/snapshot metadata (backup page). Their columns cannot be inferred from this file.
