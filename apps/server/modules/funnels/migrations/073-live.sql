CREATE TABLE funnels.live_session (
  id uuid PRIMARY KEY, course_id uuid, title text NOT NULL, scheduled_at timestamptz NOT NULL,
  link text NOT NULL, version integer NOT NULL DEFAULT 1,
  announced boolean NOT NULL DEFAULT false, started boolean NOT NULL DEFAULT false,
  materials uuid[] NOT NULL DEFAULT '{}'
);
CREATE INDEX live_schedule ON funnels.live_session(scheduled_at,id);
CREATE TABLE funnels.live_reminder (
  event_id uuid REFERENCES funnels.live_session(id), account_id text, PRIMARY KEY(event_id,account_id)
);
CREATE TABLE funnels.live_preference (
  account_id text, category text CHECK(category IN ('announcements','reminders')), enabled boolean NOT NULL,
  PRIMARY KEY(account_id,category)
);
CREATE TRIGGER live_preference_change AFTER INSERT OR UPDATE OR DELETE ON funnels.live_preference
FOR EACH ROW EXECUTE FUNCTION access_news_account_changed();
ALTER TABLE funnels.delivery
  ADD COLUMN event_id uuid REFERENCES funnels.live_session(id),
  ADD COLUMN event_notice text CHECK(event_notice IN ('announce','start','reminder')),
  DROP CONSTRAINT news_account_requires_announcement,
  ADD CHECK ((event_id IS NULL) = (event_notice IS NULL)),
  ADD CHECK (recipient_account IS NULL OR announcement_id IS NOT NULL OR event_id IS NOT NULL),
  ADD UNIQUE(event_id,event_notice,recipient_account);
