ALTER TABLE `items` ADD `canonical_title` text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `items_canonical_title_idx` ON `items` (`canonical_title`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `items_group_id_idx` ON `items` (`group_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `rom_files_sha1_idx` ON `rom_files` (`sha1`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `rom_files_crc32_md5_idx` ON `rom_files` (`crc32`, `md5`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `scraped_metadata_external_id_idx` ON `scraped_metadata` (`external_id`);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `scrape_queue` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`item_id` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`conflict_item_id` integer,
	`reason` text,
	`search_query` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`error` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conflict_item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `scrape_queue_status_idx` ON `scrape_queue` (`status`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `scrape_queue_item_id_idx` ON `scrape_queue` (`item_id`);
