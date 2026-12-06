CREATE TABLE `push_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`crew_id` text NOT NULL,
	`person_id` text NOT NULL,
	`event_id` text,
	`kind` text NOT NULL,
	`dedupe_key` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	`sent_at` integer,
	`attempts` integer DEFAULT 0 NOT NULL,
	`claimed_at` integer,
	FOREIGN KEY (`crew_id`) REFERENCES `crews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `push_deliveries_dedupe_key_unique` ON `push_deliveries` (`dedupe_key`);--> statement-breakpoint
CREATE INDEX `push_deliveries_pending_idx` ON `push_deliveries` (`sent_at`,`created_at`);--> statement-breakpoint
CREATE TABLE `push_subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`crew_id` text NOT NULL,
	`person_id` text NOT NULL,
	`endpoint` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`via` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_sent_at` integer,
	FOREIGN KEY (`crew_id`) REFERENCES `crews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `push_subscriptions_endpoint_unique` ON `push_subscriptions` (`endpoint`);--> statement-breakpoint
CREATE INDEX `push_subscriptions_person_idx` ON `push_subscriptions` (`person_id`);--> statement-breakpoint
ALTER TABLE `charge_shares` ADD `claimed_at` integer;--> statement-breakpoint
ALTER TABLE `crews` ADD `rsvp_link_token` text;--> statement-breakpoint
ALTER TABLE `crews` ADD `push_off` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `crews_rsvp_link_token_unique` ON `crews` (`rsvp_link_token`);--> statement-breakpoint
ALTER TABLE `events` ADD `hide_from_crew_link` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `events` ADD `album_url` text;--> statement-breakpoint
ALTER TABLE `events` ADD `album_label` text;--> statement-breakpoint
ALTER TABLE `series` ADD `hide_from_crew_link` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `series` ADD `album_url` text;--> statement-breakpoint
ALTER TABLE `series` ADD `album_label` text;