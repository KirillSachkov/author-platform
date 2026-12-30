-- Existing programmes have no reliable release date. Keep it unknown.
ALTER TABLE catalogue_programmes ADD COLUMN first_published_at timestamptz;
