-- Delivery takes shared locks through provider admission. Writers take the same
-- key before their change can commit; different accounts remain independent.
CREATE FUNCTION access_news_lock_key(scope text, subject text) RETURNS bigint
LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT hashtextextended(jsonb_build_array(scope,subject)::text, 60063)
$$;
CREATE FUNCTION access_order_news_change(scope text, previous text, following text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE first_key bigint := access_news_lock_key(scope,previous);
        last_key bigint := access_news_lock_key(scope,following);
BEGIN
  PERFORM pg_advisory_xact_lock(least(first_key,last_key));
  IF first_key <> last_key THEN
    PERFORM pg_advisory_xact_lock(greatest(first_key,last_key));
  END IF;
END $$;
CREATE FUNCTION access_news_account_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM access_order_news_change('account',OLD.account_id,NEW.account_id);
  RETURN NULL;
END $$;
CREATE FUNCTION access_news_grant_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM access_order_news_change('material',OLD.material_id::text,NEW.material_id::text);
  RETURN NULL;
END $$;
CREATE FUNCTION access_news_catalogue_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(access_news_lock_key('catalogue','published'));
  RETURN NULL;
END $$;
CREATE TRIGGER news_course_grant AFTER INSERT OR UPDATE OR DELETE ON access_course_grants
FOR EACH ROW EXECUTE FUNCTION access_news_account_changed();
CREATE TRIGGER news_purchase_right AFTER INSERT OR UPDATE OR DELETE ON access_purchase_rights
FOR EACH ROW EXECUTE FUNCTION access_news_account_changed();
CREATE TRIGGER news_material_grant AFTER INSERT OR UPDATE OR DELETE ON access_material_grants
FOR EACH ROW EXECUTE FUNCTION access_news_account_changed();
CREATE TRIGGER news_contact_grant AFTER INSERT OR UPDATE OR DELETE ON access_publication_deliveries
FOR EACH ROW EXECUTE FUNCTION access_news_grant_changed();
CREATE TRIGGER news_club_selection AFTER INSERT OR UPDATE OR DELETE ON access_club_selection
FOR EACH STATEMENT EXECUTE FUNCTION access_news_catalogue_changed();
