CREATE TABLE `attention_dismissals` (
	`crew_id` text NOT NULL,
	`event_id` text NOT NULL,
	`kind` text NOT NULL,
	`event_starts_at` integer NOT NULL,
	`dismissed_at` integer NOT NULL,
	PRIMARY KEY(`event_id`, `kind`),
	FOREIGN KEY (`crew_id`) REFERENCES `crews`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `attention_dismissals_crew_idx` ON `attention_dismissals` (`crew_id`);--> statement-breakpoint
CREATE INDEX `attention_dismissals_starts_idx` ON `attention_dismissals` (`event_starts_at`);