CREATE FUNCTION identity.bind_workshop() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
 IF TG_OP<>'INSERT' THEN PERFORM funnels.bind_workshop(OLD.bot,OLD.telegram_id,NULL); END IF;
 IF TG_OP<>'DELETE' THEN PERFORM funnels.bind_workshop(NEW.bot,NEW.telegram_id,NEW.account_id); END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER bind_workshop AFTER INSERT OR UPDATE OR DELETE ON identity.telegram_link
 FOR EACH ROW EXECUTE FUNCTION identity.bind_workshop();
