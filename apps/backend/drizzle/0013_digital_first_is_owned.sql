ALTER TABLE `items` ADD `is_owned` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD `purchase_date` text;
--> statement-breakpoint
UPDATE `items`
SET `is_owned` = 1
WHERE (`purchase_price` IS NOT NULL OR `condition` IS NOT NULL OR (`catalog_id` IS NOT NULL AND trim(`catalog_id`) != ''))
  AND `kind_id` NOT IN (SELECT `id` FROM `kinds` WHERE `slug` = 'wishlist');
--> statement-breakpoint
ALTER TABLE `media_assets` ADD `source` text DEFAULT 'user_photo' NOT NULL;
--> statement-breakpoint
ALTER TABLE `scraped_metadata` ADD `developer` text;
--> statement-breakpoint
ALTER TABLE `scraped_metadata` ADD `publisher` text;
--> statement-breakpoint
ALTER TABLE `scraped_metadata` ADD `release_date` text;
--> statement-breakpoint
ALTER TABLE `scraped_metadata` ADD `players` text;
--> statement-breakpoint
ALTER TABLE `scraped_metadata` ADD `rating` real;
--> statement-breakpoint
ALTER TABLE `scraped_metadata` ADD `media` text;
