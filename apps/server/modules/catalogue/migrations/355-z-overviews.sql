-- Keep the strict JSON read by previous servers unchanged. Old resource
-- writers advance version without advancing overview_version. Do not attach
-- a stale description to a card changed during rollback.
ALTER TABLE catalogue_resources
  ADD COLUMN draft_overview jsonb,
  ADD COLUMN published_overview jsonb,
  ADD COLUMN overview_version integer;

ALTER TABLE catalogue_library_editions
  ADD COLUMN component_overviews jsonb NOT NULL DEFAULT '{}';
