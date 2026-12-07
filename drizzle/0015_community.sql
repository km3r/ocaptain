CREATE TABLE `account_push_subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`endpoint` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_sent_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_push_subscriptions_endpoint_unique` ON `account_push_subscriptions` (`endpoint`);--> statement-breakpoint
CREATE INDEX `account_push_subscriptions_user_idx` ON `account_push_subscriptions` (`user_id`);--> statement-breakpoint
CREATE TABLE `crew_player_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`crew_id` text NOT NULL,
	`user_id` text NOT NULL,
	`invited_by` text,
	`event_id` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`answered_at` integer,
	`accepted` integer,
	`revoked_at` integer,
	`notified_at` integer,
	FOREIGN KEY (`crew_id`) REFERENCES `crews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`invited_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `crew_player_invites_crew_user_idx` ON `crew_player_invites` (`crew_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `crew_player_invites_user_idx` ON `crew_player_invites` (`user_id`,`answered_at`);--> statement-breakpoint
CREATE INDEX `crew_player_invites_by_idx` ON `crew_player_invites` (`invited_by`);--> statement-breakpoint
CREATE TABLE `profile_hides` (
	`user_id` text NOT NULL,
	`hidden_user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `hidden_user_id`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`hidden_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `profile_hides_hidden_idx` ON `profile_hides` (`hidden_user_id`);--> statement-breakpoint
CREATE TABLE `profiles` (
	`user_id` text PRIMARY KEY NOT NULL,
	`display_name` text,
	`emoji` text,
	`positions` text DEFAULT '[]' NOT NULL,
	`payment_handle` text,
	`show_payment_handle` integer DEFAULT false NOT NULL,
	`open_to_sub` integer DEFAULT false NOT NULL,
	`sub_note` text,
	`findable` text DEFAULT 'played_with' NOT NULL,
	`invite_notices` integer DEFAULT false NOT NULL,
	`calendar_token` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `profiles_calendar_idx` ON `profiles` (`calendar_token`);--> statement-breakpoint
ALTER TABLE `crews` ADD `played_with_suggestions` integer DEFAULT true NOT NULL;