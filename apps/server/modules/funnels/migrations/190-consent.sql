ALTER TABLE funnels.contact ADD COLUMN subscribed_at timestamptz,
 ADD COLUMN introduction uuid REFERENCES funnels.participation(id);
ALTER TABLE funnels.event DROP CONSTRAINT event_action_check,
 ADD CONSTRAINT event_action_check CHECK(action IN ('entry','choose','subscribe','unsubscribe')),
 ADD COLUMN preference_revision integer;
-- The existing activity trigger treats every unknown action as a stop.
DROP TRIGGER funnel_action ON funnels.event;
CREATE TRIGGER funnel_action AFTER INSERT OR UPDATE OF delivery_id ON funnels.event
 FOR EACH ROW WHEN (NEW.action <> 'subscribe') EXECUTE FUNCTION funnels.record_action();
