CREATE TRIGGER news_preference_change AFTER INSERT OR UPDATE OR DELETE ON funnels.news_preference
FOR EACH ROW EXECUTE FUNCTION access_news_account_changed();
