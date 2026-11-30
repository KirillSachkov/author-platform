CREATE FUNCTION materials_news_publication_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM access_order_news_change('material',OLD.id::text,NEW.id::text);
  RETURN NULL;
END $$;
CREATE TRIGGER news_publication_change AFTER INSERT OR UPDATE OR DELETE ON materials_publications
FOR EACH ROW EXECUTE FUNCTION materials_news_publication_changed();
