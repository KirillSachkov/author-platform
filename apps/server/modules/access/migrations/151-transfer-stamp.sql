-- Only the importer sets this marker. A local write takes ownership, even
-- when the visible value is unchanged. Logical backups keep the marker.
CREATE FUNCTION access_clear_transfer_stamp() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.transfer_stamp := NULL;
  RETURN NEW;
END $$;
ALTER TABLE access_purchase_rights ADD COLUMN transfer_stamp uuid;
CREATE TRIGGER clear_transfer_stamp BEFORE UPDATE ON access_purchase_rights
  FOR EACH ROW WHEN (OLD.transfer_stamp IS NOT NULL)
  EXECUTE FUNCTION access_clear_transfer_stamp();
