-- Live updates (PORT_PLAN.md 22.2): one version number per topic, bumped by triggers on the tables behind it.
-- Triggers catch every writer (the app, the importer, a reset, a hand-run fix). Sessions, the login log and the
-- lockout table are in no topic. A later migration that rebuilds one of these tables drops its triggers and must
-- create them again; tests/unit/change-counters.test.ts fails if one is missing.
-- The triggers fire once per statement, and only when the statement changed at least one row.
CREATE TABLE "change_counters" (
	"topic" text PRIMARY KEY NOT NULL,
	"version" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
INSERT INTO "change_counters" ("topic", "version") VALUES ('orders', 0), ('requests', 0), ('menu', 0), ('staff', 0), ('settings', 0);
--> statement-breakpoint
CREATE FUNCTION "bump_change_counter"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	-- `changed_rows` is the transition table of a statement trigger; a row trigger has none and always counts.
	IF TG_LEVEL = 'STATEMENT' THEN
		IF NOT EXISTS (SELECT 1 FROM changed_rows) THEN
			RETURN NULL;
		END IF;
	END IF;
	-- Qualified with the schema of the table that changed, so it does not depend on the caller's search_path.
	EXECUTE format('UPDATE %I.change_counters SET version = version + 1 WHERE topic = $1', TG_TABLE_SCHEMA) USING TG_ARGV[0];
	RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "orders_bump_insert" AFTER INSERT ON "orders"
REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('orders');
--> statement-breakpoint
CREATE TRIGGER "orders_bump_update" AFTER UPDATE ON "orders"
REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('orders');
--> statement-breakpoint
CREATE TRIGGER "orders_bump_delete" AFTER DELETE ON "orders"
REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('orders');
--> statement-breakpoint
CREATE TRIGGER "order_items_bump_insert" AFTER INSERT ON "order_items"
REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('orders');
--> statement-breakpoint
CREATE TRIGGER "order_items_bump_update" AFTER UPDATE ON "order_items"
REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('orders');
--> statement-breakpoint
CREATE TRIGGER "order_items_bump_delete" AFTER DELETE ON "order_items"
REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('orders');
--> statement-breakpoint
CREATE TRIGGER "payment_receipts_bump_insert" AFTER INSERT ON "payment_receipts"
REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('orders');
--> statement-breakpoint
CREATE TRIGGER "payment_receipts_bump_update" AFTER UPDATE ON "payment_receipts"
REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('orders');
--> statement-breakpoint
CREATE TRIGGER "payment_receipts_bump_delete" AFTER DELETE ON "payment_receipts"
REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('orders');
--> statement-breakpoint
CREATE TRIGGER "kds_log_bump_insert" AFTER INSERT ON "kds_log"
REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('orders');
--> statement-breakpoint
CREATE TRIGGER "kds_log_bump_update" AFTER UPDATE ON "kds_log"
REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('orders');
--> statement-breakpoint
CREATE TRIGGER "kds_log_bump_delete" AFTER DELETE ON "kds_log"
REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('orders');
--> statement-breakpoint
CREATE TRIGGER "requests_bump_insert" AFTER INSERT ON "requests"
REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('requests');
--> statement-breakpoint
CREATE TRIGGER "requests_bump_update" AFTER UPDATE ON "requests"
REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('requests');
--> statement-breakpoint
CREATE TRIGGER "requests_bump_delete" AFTER DELETE ON "requests"
REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('requests');
--> statement-breakpoint
CREATE TRIGGER "menu_items_bump_insert" AFTER INSERT ON "menu_items"
REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('menu');
--> statement-breakpoint
CREATE TRIGGER "menu_items_bump_update" AFTER UPDATE ON "menu_items"
REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('menu');
--> statement-breakpoint
CREATE TRIGGER "menu_items_bump_delete" AFTER DELETE ON "menu_items"
REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('menu');
--> statement-breakpoint
CREATE TRIGGER "menu_categories_bump_insert" AFTER INSERT ON "menu_categories"
REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('menu');
--> statement-breakpoint
CREATE TRIGGER "menu_categories_bump_update" AFTER UPDATE ON "menu_categories"
REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('menu');
--> statement-breakpoint
CREATE TRIGGER "menu_categories_bump_delete" AFTER DELETE ON "menu_categories"
REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('menu');
--> statement-breakpoint
CREATE TRIGGER "staff_bump_insert" AFTER INSERT ON "staff"
REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('staff');
--> statement-breakpoint
-- Not `last_active_at` or `last_login_at`: every signed-in screen refreshes them every 30 seconds with its
-- session, which would wake every stream. A column added to `staff` later belongs in this list. A trigger with a
-- column list cannot have a transition table, so this one fires for each row.
CREATE TRIGGER "staff_bump_update" AFTER UPDATE OF "id", "name", "pin_hash", "role", "color", "active", "created_at", "deleted_at" ON "staff"
FOR EACH ROW EXECUTE FUNCTION "bump_change_counter"('staff');
--> statement-breakpoint
CREATE TRIGGER "staff_bump_delete" AFTER DELETE ON "staff"
REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('staff');
--> statement-breakpoint
CREATE TRIGGER "settings_bump_insert" AFTER INSERT ON "settings"
REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('settings');
--> statement-breakpoint
CREATE TRIGGER "settings_bump_update" AFTER UPDATE ON "settings"
REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('settings');
--> statement-breakpoint
CREATE TRIGGER "settings_bump_delete" AFTER DELETE ON "settings"
REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION "bump_change_counter"('settings');
