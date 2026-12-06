ALTER TABLE `crews` ADD `rsvp_link_token` text;--> statement-breakpoint
CREATE UNIQUE INDEX `crews_rsvp_link_token_unique` ON `crews` (`rsvp_link_token`);--> statement-breakpoint
ALTER TABLE `events` ADD `hide_from_crew_link` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `series` ADD `hide_from_crew_link` integer DEFAULT false NOT NULL;