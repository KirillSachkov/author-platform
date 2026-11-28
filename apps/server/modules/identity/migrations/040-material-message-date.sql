ALTER TABLE identity.telegram_receipt ADD COLUMN message_at timestamptz;

CREATE OR REPLACE FUNCTION identity.record_material() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE facts jsonb;
BEGIN
 facts := jsonb_build_object('contact',NEW.material_contact,'update',NEW.update_id::text);
 IF TG_OP='INSERT' THEN
   PERFORM activity.append('bot.entered',NEW.material_contact::text || '/' || NEW.update_id,
     facts,COALESCE(NEW.message_at,NEW.received));
 ELSIF NEW.outcome IS NOT NULL THEN
   PERFORM activity.append('delivery.' || NEW.outcome,NEW.material_contact::text || '/' || NEW.update_id,
     facts || jsonb_build_object('entryUpdate',NEW.update_id::text,'kind','material'));
 END IF;
 RETURN NEW;
END $$;
