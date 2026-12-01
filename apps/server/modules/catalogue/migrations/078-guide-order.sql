-- Readers see collections in the order the author created them.
ALTER TABLE catalogue_club_guides ADD COLUMN position bigserial;
