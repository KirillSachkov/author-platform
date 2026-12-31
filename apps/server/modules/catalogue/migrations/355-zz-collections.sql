-- Earlier servers can still read and write strict v1 editions.
ALTER TABLE catalogue_library_editions
  ADD COLUMN presentation jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN component_tags jsonb NOT NULL DEFAULT '{}';
