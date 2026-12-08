CREATE TABLE `captain_push_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`crew_id` text NOT NULL,
	`user_id` text NOT NULL,
	`event_id` text,
	`kind` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`url` text NOT NULL,
	`created_at` integer NOT NULL,
	`sent_at` integer,
	`attempts` integer DEFAULT 0 NOT NULL,
	`claimed_at` integer,
	FOREIGN KEY (`crew_id`) REFERENCES `crews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `captain_push_deliveries_dedupe_key_unique` ON `captain_push_deliveries` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX `captain_push_deliveries_pending_idx` ON `captain_push_deliveries` (`sent_at`,`created_at`);--> statement-breakpoint
ALTER TABLE `crew_members` ADD `push_off` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `push_subscriptions` ADD `rsvp_link_kind` text;--> statement-breakpoint
ALTER TABLE `push_subscriptions` ADD `rsvp_link_nonce` text;--> statement-breakpoint
CREATE INDEX `push_subscriptions_rsvp_link_idx` ON `push_subscriptions` (`rsvp_link_nonce`);