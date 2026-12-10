ALTER TABLE `rsvps` ADD `waitlisted_at` integer;--> statement-breakpoint
-- ADR 0022: people already on a waitlist keep the place they had (by their row's last change).
UPDATE `rsvps` SET `waitlisted_at` = `updated_at` WHERE `status` = 'waitlist';
