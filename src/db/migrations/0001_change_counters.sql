-- Live updates (PORT_PLAN.md 22.2): one version number per topic, bumped by triggers on the tables behind it.
-- Triggers catch every writer (the app, the importer, a reset, a hand-run fix). Sessions, the login log and the
-- lockout table are in no topic. A later migration that rebuilds one of these tables drops its triggers and must
-- create them again; tests/unit/change-counters.test.ts fails if one is missing.
CREATE TABLE `change_counters` (
	`topic` text PRIMARY KEY NOT NULL,
	`version` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
INSERT INTO `change_counters` (`topic`, `version`) VALUES ('orders', 0), ('requests', 0), ('menu', 0), ('staff', 0), ('settings', 0);
--> statement-breakpoint
CREATE TRIGGER `orders_bump_insert` AFTER INSERT ON `orders`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'orders';
END;
--> statement-breakpoint
CREATE TRIGGER `orders_bump_update` AFTER UPDATE ON `orders`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'orders';
END;
--> statement-breakpoint
CREATE TRIGGER `orders_bump_delete` AFTER DELETE ON `orders`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'orders';
END;
--> statement-breakpoint
CREATE TRIGGER `order_items_bump_insert` AFTER INSERT ON `order_items`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'orders';
END;
--> statement-breakpoint
CREATE TRIGGER `order_items_bump_update` AFTER UPDATE ON `order_items`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'orders';
END;
--> statement-breakpoint
CREATE TRIGGER `order_items_bump_delete` AFTER DELETE ON `order_items`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'orders';
END;
--> statement-breakpoint
CREATE TRIGGER `payment_receipts_bump_insert` AFTER INSERT ON `payment_receipts`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'orders';
END;
--> statement-breakpoint
CREATE TRIGGER `payment_receipts_bump_update` AFTER UPDATE ON `payment_receipts`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'orders';
END;
--> statement-breakpoint
CREATE TRIGGER `payment_receipts_bump_delete` AFTER DELETE ON `payment_receipts`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'orders';
END;
--> statement-breakpoint
CREATE TRIGGER `kds_log_bump_insert` AFTER INSERT ON `kds_log`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'orders';
END;
--> statement-breakpoint
CREATE TRIGGER `kds_log_bump_update` AFTER UPDATE ON `kds_log`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'orders';
END;
--> statement-breakpoint
CREATE TRIGGER `kds_log_bump_delete` AFTER DELETE ON `kds_log`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'orders';
END;
--> statement-breakpoint
CREATE TRIGGER `requests_bump_insert` AFTER INSERT ON `requests`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'requests';
END;
--> statement-breakpoint
CREATE TRIGGER `requests_bump_update` AFTER UPDATE ON `requests`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'requests';
END;
--> statement-breakpoint
CREATE TRIGGER `requests_bump_delete` AFTER DELETE ON `requests`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'requests';
END;
--> statement-breakpoint
CREATE TRIGGER `menu_items_bump_insert` AFTER INSERT ON `menu_items`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'menu';
END;
--> statement-breakpoint
CREATE TRIGGER `menu_items_bump_update` AFTER UPDATE ON `menu_items`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'menu';
END;
--> statement-breakpoint
CREATE TRIGGER `menu_items_bump_delete` AFTER DELETE ON `menu_items`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'menu';
END;
--> statement-breakpoint
CREATE TRIGGER `menu_categories_bump_insert` AFTER INSERT ON `menu_categories`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'menu';
END;
--> statement-breakpoint
CREATE TRIGGER `menu_categories_bump_update` AFTER UPDATE ON `menu_categories`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'menu';
END;
--> statement-breakpoint
CREATE TRIGGER `menu_categories_bump_delete` AFTER DELETE ON `menu_categories`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'menu';
END;
--> statement-breakpoint
CREATE TRIGGER `staff_bump_insert` AFTER INSERT ON `staff`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'staff';
END;
--> statement-breakpoint
-- Not `last_active_at` or `last_login_at`: every signed-in screen refreshes them every 30 seconds with its
-- session, which would wake every stream. A column added to `staff` later belongs in this list.
CREATE TRIGGER `staff_bump_update` AFTER UPDATE OF `id`, `name`, `pin_hash`, `role`, `color`, `active`, `created_at`, `deleted_at` ON `staff`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'staff';
END;
--> statement-breakpoint
CREATE TRIGGER `staff_bump_delete` AFTER DELETE ON `staff`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'staff';
END;
--> statement-breakpoint
CREATE TRIGGER `settings_bump_insert` AFTER INSERT ON `settings`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'settings';
END;
--> statement-breakpoint
CREATE TRIGGER `settings_bump_update` AFTER UPDATE ON `settings`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'settings';
END;
--> statement-breakpoint
CREATE TRIGGER `settings_bump_delete` AFTER DELETE ON `settings`
BEGIN
	UPDATE `change_counters` SET `version` = `version` + 1 WHERE `topic` = 'settings';
END;
