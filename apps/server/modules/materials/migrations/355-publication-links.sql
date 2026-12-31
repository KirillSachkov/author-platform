-- A rolled-back publisher locks the draft but copies only blocks and version.
-- Capture its matching private map at publication time, before later edits.
CREATE FUNCTION materials_snapshot_component_links() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  links jsonb;
BEGIN
  SELECT component_links INTO links FROM materials_drafts
    WHERE id=NEW.id AND version=NEW.version AND blocks=NEW.blocks;
  IF FOUND THEN
    -- A legacy draft editor can remove a placeholder without pruning the map.
    SELECT coalesce(jsonb_object_agg(ref,links->ref),'{}'::jsonb) INTO NEW.component_links
      FROM (SELECT block->'body'->>'resourceId' AS ref
            FROM jsonb_array_elements(NEW.blocks) AS block
            WHERE block->'body'->>'kind'='resource') AS refs
      WHERE links ? ref;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER snapshot_component_links BEFORE INSERT OR UPDATE OF blocks ON materials_publications
FOR EACH ROW EXECUTE FUNCTION materials_snapshot_component_links();
