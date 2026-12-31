-- Each start of an intent has its own immutable projection. Older exact selections
-- retain both values on the selection.
ALTER TABLE catalogue_library_requests
  ADD COLUMN choice jsonb,
  ADD COLUMN sha256 text,
  ADD CHECK ((choice IS NULL) = (sha256 IS NULL));
