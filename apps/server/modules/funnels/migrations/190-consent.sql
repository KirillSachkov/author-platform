ALTER TABLE funnels.contact ADD COLUMN subscribed_at timestamptz,
 ADD COLUMN introduction uuid REFERENCES funnels.participation(id),
 ADD COLUMN introduction_closed boolean NOT NULL DEFAULT false;
-- Prior steps count as an introduction but never as evidence of consent.
UPDATE funnels.contact c SET introduction_closed=true
 WHERE EXISTS (SELECT FROM funnels.participation p JOIN funnels.delivery d ON d.participation_id=p.id
 WHERE p.bot=c.bot AND p.contact_id=c.id AND p.operation_id IS NULL AND d.kind='step'
 AND d.state IN ('sending','delivered','unknown'));
ALTER TABLE funnels.event DROP CONSTRAINT event_action_check,
 ADD CONSTRAINT event_action_check CHECK(action IN ('entry','choose','subscribe','unsubscribe')),
 ADD COLUMN preference_revision integer;
-- The existing activity trigger treats every unknown action as a stop.
DROP TRIGGER funnel_action ON funnels.event;
CREATE TRIGGER funnel_action AFTER INSERT OR UPDATE OF delivery_id ON funnels.event
 FOR EACH ROW WHEN (NEW.action <> 'subscribe') EXECUTE FUNCTION funnels.record_action();
CREATE FUNCTION funnels.record_subscription() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE contact uuid;
BEGIN
 contact := activity.contact_ref(NEW.bot,NEW.contact_id);
 PERFORM activity.append('bot.subscribed',contact::text || '/' || NEW.update_id,
   jsonb_build_object('contact',contact,'update',NEW.update_id::text,'source',NEW.source_tag),NEW.occurred_at);
 RETURN NEW;
END $$;
CREATE TRIGGER funnel_subscription AFTER INSERT ON funnels.event
 FOR EACH ROW WHEN (NEW.action='subscribe') EXECUTE FUNCTION funnels.record_subscription();
