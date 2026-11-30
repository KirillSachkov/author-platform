ALTER TABLE funnels.announcement
  ADD COLUMN material_id uuid,
  ADD COLUMN material_version integer,
  ADD CHECK ((material_id IS NULL) = (material_version IS NULL)),
  ADD CHECK (material_id IS NULL OR (NOT published AND course_id IS NULL)),
  ADD UNIQUE(material_id, material_version);
