-- Old readers see only an unpublished resource. Drafts and publications keep
-- their own immutable mapping for the blocks in that particular snapshot.
ALTER TABLE materials_drafts ADD COLUMN component_links jsonb NOT NULL DEFAULT '{}';
ALTER TABLE materials_publications ADD COLUMN component_links jsonb NOT NULL DEFAULT '{}';
