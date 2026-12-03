CREATE TABLE `charge_shares` (
	`charge_id` text NOT NULL,
	`person_id` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`paid_at` integer,
	`method` text,
	`note` text,
	`marked_by` text,
	`marked_at` integer,
	PRIMARY KEY(`charge_id`, `person_id`),
	FOREIGN KEY (`charge_id`) REFERENCES `charges`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "charge_shares_amount_nonneg" CHECK("charge_shares"."amount_cents" >= 0)
);
--> statement-breakpoint
CREATE INDEX `charge_shares_person_idx` ON `charge_shares` (`person_id`);--> statement-breakpoint
CREATE TABLE `charges` (
	`id` text PRIMARY KEY NOT NULL,
	`crew_id` text NOT NULL,
	`event_id` text,
	`series_id` text,
	`label` text NOT NULL,
	`split_kind` text NOT NULL,
	`split_over` text NOT NULL,
	`total_cents` integer NOT NULL,
	`per_head_cents` integer,
	`collector_person_id` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`finalized_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`crew_id`) REFERENCES `crews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`series_id`) REFERENCES `series`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`collector_person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "charges_owner_xor" CHECK(("charges"."event_id" IS NULL) <> ("charges"."series_id" IS NULL)),
	CONSTRAINT "charges_total_nonneg" CHECK("charges"."total_cents" >= 0)
);
--> statement-breakpoint
CREATE INDEX `charges_crew_idx` ON `charges` (`crew_id`);--> statement-breakpoint
CREATE TABLE `crew_members` (
	`crew_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text DEFAULT 'organizer' NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`crew_id`, `user_id`),
	FOREIGN KEY (`crew_id`) REFERENCES `crews`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `crew_members_user_idx` ON `crew_members` (`user_id`);--> statement-breakpoint
CREATE TABLE `crews` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`timezone` text NOT NULL,
	`currency` text DEFAULT 'USD' NOT NULL,
	`rsvp_mode` text DEFAULT 'organizer' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `events` (
	`id` text PRIMARY KEY NOT NULL,
	`crew_id` text NOT NULL,
	`series_id` text,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`format` text NOT NULL,
	`venue_id` text,
	`court` text,
	`opponent` text,
	`starts_at` integer NOT NULL,
	`ends_at` integer,
	`notes` text,
	`chat_url` text,
	`chat_label` text,
	`capacity` integer,
	`rsvp_deadline` integer,
	`rsvp_mode` text,
	`status` text DEFAULT 'scheduled' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`crew_id`) REFERENCES `crews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`series_id`) REFERENCES `series`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`venue_id`) REFERENCES `venues`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `events_crew_start_idx` ON `events` (`crew_id`,`starts_at`);--> statement-breakpoint
CREATE INDEX `events_series_idx` ON `events` (`series_id`);--> statement-breakpoint
CREATE TABLE `lineup_slots` (
	`lineup_id` text NOT NULL,
	`slot_key` text NOT NULL,
	`person_id` text NOT NULL,
	PRIMARY KEY(`lineup_id`, `slot_key`),
	FOREIGN KEY (`lineup_id`) REFERENCES `lineups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `lineups` (
	`id` text PRIMARY KEY NOT NULL,
	`event_id` text,
	`series_id` text,
	`name` text NOT NULL,
	`is_primary` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`series_id`) REFERENCES `series`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "lineups_owner_xor" CHECK(("lineups"."event_id" IS NULL) <> ("lineups"."series_id" IS NULL))
);
--> statement-breakpoint
CREATE INDEX `lineups_event_idx` ON `lineups` (`event_id`);--> statement-breakpoint
CREATE TABLE `people` (
	`id` text PRIMARY KEY NOT NULL,
	`crew_id` text NOT NULL,
	`name` text NOT NULL,
	`nickname` text,
	`positions` text DEFAULT '[]' NOT NULL,
	`lineup_category` text,
	`phone` text,
	`payment_handle` text,
	`show_payment_handle` integer DEFAULT false NOT NULL,
	`notes` text,
	`player_token` text,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`crew_id`) REFERENCES `crews`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `people_crew_idx` ON `people` (`crew_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `people_token_idx` ON `people` (`player_token`);--> statement-breakpoint
CREATE TABLE `rsvps` (
	`event_id` text NOT NULL,
	`person_id` text NOT NULL,
	`status` text NOT NULL,
	`note` text,
	`set_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`event_id`, `person_id`),
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `rsvps_person_idx` ON `rsvps` (`person_id`);--> statement-breakpoint
CREATE TABLE `series` (
	`id` text PRIMARY KEY NOT NULL,
	`crew_id` text NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`format` text NOT NULL,
	`default_venue_id` text,
	`chat_url` text,
	`chat_label` text,
	`rsvp_mode` text,
	`coed_category` text,
	`coed_min_on_court` integer,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`crew_id`) REFERENCES `crews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`default_venue_id`) REFERENCES `venues`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `series_crew_idx` ON `series` (`crew_id`);--> statement-breakpoint
CREATE TABLE `series_roster` (
	`series_id` text NOT NULL,
	`person_id` text NOT NULL,
	`role` text DEFAULT 'regular' NOT NULL,
	PRIMARY KEY(`series_id`, `person_id`),
	FOREIGN KEY (`series_id`) REFERENCES `series`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `venues` (
	`id` text PRIMARY KEY NOT NULL,
	`crew_id` text NOT NULL,
	`name` text NOT NULL,
	`address` text,
	`map_url` text,
	`notes` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`crew_id`) REFERENCES `crews`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `venues_crew_idx` ON `venues` (`crew_id`);