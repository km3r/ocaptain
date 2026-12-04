ALTER TABLE `events` ADD `rsvp_link_token` text;--> statement-breakpoint
CREATE UNIQUE INDEX `events_rsvp_link_idx` ON `events` (`rsvp_link_token`);--> statement-breakpoint
ALTER TABLE `series` ADD `rsvp_link_token` text;--> statement-breakpoint
CREATE UNIQUE INDEX `series_rsvp_link_idx` ON `series` (`rsvp_link_token`);