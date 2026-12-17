-- Even after logout an imported account has a local owner.
CREATE TABLE identity.imported_buyer (
  account_id text PRIMARY KEY REFERENCES identity."user"(id) ON DELETE CASCADE,
  used boolean NOT NULL DEFAULT false
);
CREATE FUNCTION identity.mark_import_used() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE identity.imported_buyer SET used=true WHERE account_id=NEW."userId" AND NOT used;
  RETURN NULL;
END $$;
CREATE TRIGGER mark_import_used AFTER INSERT ON identity.session
  FOR EACH ROW EXECUTE FUNCTION identity.mark_import_used();
