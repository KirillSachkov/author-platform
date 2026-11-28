ALTER TABLE funnels.event ADD COLUMN next_step text;

CREATE FUNCTION funnels.journal_action(event funnels.event) RETURNS void LANGUAGE plpgsql AS $$
DECLARE contact uuid; version uuid; kind text;
BEGIN
 IF event.action='choose' AND (event.delivery_id IS NULL OR EXISTS (
   SELECT FROM funnels.delivery WHERE id=event.delivery_id AND operation_id IS NOT NULL
 )) THEN RETURN; END IF;
 contact := activity.contact_ref(event.bot,event.contact_id);
 SELECT version_id INTO version FROM funnels.source WHERE tag=event.source_tag;
 kind := CASE event.action WHEN 'entry' THEN 'bot.entered' WHEN 'choose' THEN 'bot.chosen' ELSE 'bot.unsubscribed' END;
 PERFORM activity.append(kind, contact::text || '/' || event.update_id,
   jsonb_build_object('contact',contact,'update',event.update_id::text,'source',event.source_tag,'version',version,
     'delivery',event.delivery_id,'step',event.next_step),event.occurred_at);
END $$;
CREATE FUNCTION funnels.record_action() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM funnels.journal_action(NEW);
 RETURN NEW;
END $$;
CREATE TRIGGER funnel_action AFTER INSERT OR UPDATE OF delivery_id ON funnels.event FOR EACH ROW EXECUTE FUNCTION funnels.record_action();

CREATE FUNCTION funnels.journal_delivery(job funnels.delivery) RETURNS void LANGUAGE plpgsql AS $$
DECLARE contact uuid; participant funnels.participation; source text; version uuid;
BEGIN
 IF job.state NOT IN ('delivered','unknown','suppressed','rejected') THEN RETURN; END IF;
 SELECT * INTO participant FROM funnels.participation WHERE id=job.participation_id;
 IF participant.operation_id IS NOT NULL THEN RETURN; END IF;
 IF job.entry_update_id IS NOT NULL THEN
   SELECT e.source_tag,s.version_id INTO source,version FROM funnels.event e LEFT JOIN funnels.source s ON s.tag=e.source_tag
   WHERE e.bot=job.bot AND e.update_id=job.entry_update_id;
 ELSE
   version := participant.version_id;
 END IF;
 contact := activity.contact_ref(job.bot,job.contact_id);
 PERFORM activity.append('delivery.' || job.state, job.id::text, jsonb_build_object('contact',contact,'delivery',job.id,
   'entryUpdate',job.entry_update_id::text,'version',version,'source',source,'step',job.step_id,'kind',job.kind,'offer',job.offer_id,
   'operation',job.operation_id),COALESCE(job.settled_at,clock_timestamp()));
END $$;
CREATE FUNCTION funnels.record_delivery() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM funnels.journal_delivery(NEW);
 RETURN NEW;
END $$;
CREATE TRIGGER funnel_delivery AFTER UPDATE OF state ON funnels.delivery FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state) EXECUTE FUNCTION funnels.record_delivery();

SELECT funnels.journal_action(e) FROM funnels.event e ORDER BY occurred_at,bot,update_id;
SELECT funnels.journal_delivery(d) FROM funnels.delivery d WHERE state IN ('delivered','unknown','suppressed','rejected') ORDER BY settled_at,id;
