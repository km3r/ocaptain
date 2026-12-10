ALTER TABLE `crew_player_invites` ADD `person_id` text REFERENCES people(id) ON DELETE set null;
