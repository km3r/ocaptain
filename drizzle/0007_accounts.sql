CREATE TABLE `crew_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`crew_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_by` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`used_by` text,
	`revoked_at` integer,
	FOREIGN KEY (`crew_id`) REFERENCES `crews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`used_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `crew_invites_token_hash_unique` ON `crew_invites` (`token_hash`);--> statement-breakpoint
CREATE INDEX `crew_invites_crew_idx` ON `crew_invites` (`crew_id`);--> statement-breakpoint
ALTER TABLE `people` ADD `user_id` text REFERENCES user(id) ON DELETE set null;--> statement-breakpoint
CREATE UNIQUE INDEX `people_crew_user_idx` ON `people` (`crew_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `people_user_idx` ON `people` (`user_id`);