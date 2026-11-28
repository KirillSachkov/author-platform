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

CREATE FUNCTION identity.record_link() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE contact uuid := activity.contact_ref(NEW.bot,NEW.telegram_id);
BEGIN
 PERFORM activity.append('account.linked', gen_random_uuid()::text, jsonb_build_object('contact',contact,'account',NEW.account_id));
 RETURN NEW;
END $$;
CREATE FUNCTION identity.record_unlink() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM activity.append('account.unlinked',gen_random_uuid()::text,
   jsonb_build_object('contact',activity.contact_ref(OLD.bot,OLD.telegram_id),'account',OLD.account_id));
 RETURN OLD;
END $$;
CREATE TRIGGER unlink_event AFTER DELETE ON identity.telegram_link FOR EACH ROW EXECUTE FUNCTION identity.record_unlink();
CREATE TRIGGER link_event AFTER INSERT ON identity.telegram_link FOR EACH ROW EXECUTE FUNCTION identity.record_link();
-- Existing confirmed links have no reliable historical timestamp. Record the observation now.
SELECT activity.append('account.linked', gen_random_uuid()::text, jsonb_build_object('contact',activity.contact_ref(bot,telegram_id),'account',account_id)) FROM identity.telegram_link;
