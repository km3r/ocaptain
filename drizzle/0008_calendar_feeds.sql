ALTER TABLE `people` ADD `calendar_token` text;--> statement-breakpoint
CREATE UNIQUE INDEX `people_calendar_idx` ON `people` (`calendar_token`);