-- Only the importer sets this marker. A local write takes ownership, even
-- when the visible value is unchanged. Logical backups keep the marker.
CREATE FUNCTION learning_clear_transfer_stamp() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.transfer_stamp := NULL;
  RETURN NEW;
END $$;
ALTER TABLE learning_positions ADD COLUMN transfer_stamp uuid;
CREATE TRIGGER clear_transfer_stamp BEFORE UPDATE ON learning_positions
  FOR EACH ROW WHEN (OLD.transfer_stamp IS NOT NULL)
  EXECUTE FUNCTION learning_clear_transfer_stamp();
ALTER TABLE learning_bookmarks ADD COLUMN transfer_stamp uuid;
CREATE TRIGGER clear_transfer_stamp BEFORE UPDATE ON learning_bookmarks
  FOR EACH ROW WHEN (OLD.transfer_stamp IS NOT NULL)
  EXECUTE FUNCTION learning_clear_transfer_stamp();
ALTER TABLE learning_lessons ADD COLUMN transfer_stamp uuid;
CREATE TRIGGER clear_transfer_stamp BEFORE UPDATE ON learning_lessons
  FOR EACH ROW WHEN (OLD.transfer_stamp IS NOT NULL)
  EXECUTE FUNCTION learning_clear_transfer_stamp();
