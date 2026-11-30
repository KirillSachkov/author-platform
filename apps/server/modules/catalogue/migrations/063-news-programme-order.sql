CREATE TRIGGER news_programme_change AFTER INSERT OR UPDATE OF published OR DELETE ON catalogue_programmes
FOR EACH STATEMENT EXECUTE FUNCTION access_news_catalogue_changed();
