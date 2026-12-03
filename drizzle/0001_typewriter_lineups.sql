ALTER TABLE `lineups` ADD `system` text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE `series` ADD `allow_typewriter` integer DEFAULT false NOT NULL;