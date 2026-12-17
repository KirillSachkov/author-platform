-- Only the importer sets this marker. A local write takes ownership, even
-- when the visible value is unchanged. Logical backups keep the marker.
CREATE FUNCTION identity.clear_transfer_stamp() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.transfer_stamp := NULL;
  RETURN NEW;
END $$;
ALTER TABLE identity."user" ADD COLUMN transfer_stamp uuid;
CREATE TRIGGER clear_transfer_stamp BEFORE UPDATE ON identity."user"
  FOR EACH ROW WHEN (OLD.transfer_stamp IS NOT NULL)
  EXECUTE FUNCTION identity.clear_transfer_stamp();
ALTER TABLE identity.telegram_link ADD COLUMN transfer_stamp uuid;
CREATE TRIGGER clear_transfer_stamp BEFORE UPDATE ON identity.telegram_link
  FOR EACH ROW WHEN (OLD.transfer_stamp IS NOT NULL)
  EXECUTE FUNCTION identity.clear_transfer_stamp();
