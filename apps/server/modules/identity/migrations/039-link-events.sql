ALTER TABLE identity.telegram_receipt ADD COLUMN material_contact uuid;
CREATE FUNCTION identity.record_material() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE facts jsonb;
BEGIN
 facts := jsonb_build_object('contact',NEW.material_contact,'update',NEW.update_id::text);
 IF TG_OP='INSERT' THEN
   PERFORM activity.append('bot.entered',NEW.material_contact::text || '/' || NEW.update_id,facts,NEW.received);
 ELSIF NEW.outcome IS NOT NULL THEN
   PERFORM activity.append('delivery.' || NEW.outcome,NEW.material_contact::text || '/' || NEW.update_id,
     facts || jsonb_build_object('entryUpdate',NEW.update_id::text,'kind','material'));
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER material_event AFTER INSERT OR UPDATE OF outcome ON identity.telegram_receipt
 FOR EACH ROW WHEN (NEW.material_contact IS NOT NULL) EXECUTE FUNCTION identity.record_material();

CREATE FUNCTION identity.record_link_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous_contact uuid; next_contact uuid;
BEGIN
 IF TG_OP='UPDATE' AND (NEW.bot,NEW.telegram_id,NEW.account_id)=(OLD.bot,OLD.telegram_id,OLD.account_id) THEN RETURN NEW; END IF;
 -- Resolve both references before locking the shared journal position.
 IF TG_OP<>'INSERT' THEN previous_contact := activity.contact_ref(OLD.bot,OLD.telegram_id); END IF;
 IF TG_OP<>'DELETE' THEN next_contact := activity.contact_ref(NEW.bot,NEW.telegram_id); END IF;
 IF TG_OP<>'INSERT' THEN
   PERFORM activity.append('account.unlinked',gen_random_uuid()::text,
     jsonb_build_object('contact',previous_contact,'account',OLD.account_id));
 END IF;
 IF TG_OP<>'DELETE' THEN
   PERFORM activity.append('account.linked',gen_random_uuid()::text,
     jsonb_build_object('contact',next_contact,'account',NEW.account_id));
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER link_event AFTER INSERT OR UPDATE OR DELETE ON identity.telegram_link FOR EACH ROW EXECUTE FUNCTION identity.record_link_change();
-- Existing confirmed links have no reliable historical timestamp. Record the observation now.
SELECT activity.append('account.link_observed', gen_random_uuid()::text, jsonb_build_object('contact',activity.contact_ref(bot,telegram_id),'account',account_id)) FROM identity.telegram_link;
