-- Expand/contract (ADR 0010): this release stops mapping the retired rsvp_mode columns (ADR 0018), but the
-- deployment still serving while this runs selects them, so they stay in the database for now. The next release
-- drops them with a custom migration (npm run db:generate -- --custom --name drop_rsvp_mode):
--   ALTER TABLE `crews` DROP COLUMN `rsvp_mode`;
--   ALTER TABLE `events` DROP COLUMN `rsvp_mode`;
--   ALTER TABLE `series` DROP COLUMN `rsvp_mode`;
SELECT 1;
