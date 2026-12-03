CREATE TABLE `activity` (
	`id` text PRIMARY KEY NOT NULL,
	`crew_id` text NOT NULL,
	`actor_kind` text NOT NULL,
	`actor_user_id` text,
	`actor_person_id` text,
	`client_name` text,
	`command` text NOT NULL,
	`input` text NOT NULL,
	`summary` text NOT NULL,
	`undo` text,
	`undone_at` integer,
	`undone_by_activity_id` text,
	`idempotency_key` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`crew_id`) REFERENCES `crews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `activity_crew_time_idx` ON `activity` (`crew_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `activity_idempotency_idx` ON `activity` (`crew_id`,`idempotency_key`);--> statement-breakpoint
ALTER TABLE `charges` ADD `version` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `events` ADD `version` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `lineups` ADD `version` integer DEFAULT 1 NOT NULL;