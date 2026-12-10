ALTER TABLE `lineups` ADD `start_rotation` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
-- ADR 0020: 5-1 and 6-2 serve order is now S, OH1, MB1, OPP, OH2, MB2 (it was …, MB2, …, MB1).
-- Standard lineups and templates swap the two middle keys so everyone stays in the zone they had.
UPDATE `lineup_slots` SET `slot_key` = '__MB' WHERE `slot_key` = 'MB1' AND `lineup_id` IN (SELECT `id` FROM `lineups` WHERE `system` = 'standard');--> statement-breakpoint
UPDATE `lineup_slots` SET `slot_key` = 'MB1' WHERE `slot_key` = 'MB2' AND `lineup_id` IN (SELECT `id` FROM `lineups` WHERE `system` = 'standard');--> statement-breakpoint
UPDATE `lineup_slots` SET `slot_key` = 'MB2' WHERE `slot_key` = '__MB';--> statement-breakpoint
-- Single-middle lineups lose FLEX: the libero now rotates in the second middle's spot. Whoever was in
-- FLEX takes the libero spot when it's empty; otherwise they go to the bench.
UPDATE `lineup_slots` SET `slot_key` = 'L' WHERE `slot_key` = 'FLEX' AND `lineup_id` NOT IN (SELECT `lineup_id` FROM `lineup_slots` WHERE `slot_key` = 'L');--> statement-breakpoint
DELETE FROM `lineup_slots` WHERE `slot_key` = 'FLEX';
