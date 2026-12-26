-- A first start under the notice is consent too. The revision names its text.
DROP TRIGGER funnel_subscription ON funnels.event;
CREATE TRIGGER funnel_subscription AFTER INSERT ON funnels.event
 FOR EACH ROW WHEN (NEW.action='subscribe' OR (NEW.action='entry' AND NEW.preference_revision IS NOT NULL))
 EXECUTE FUNCTION funnels.record_subscription();
