-- A mini app opened from a message of the bot. Telegram signs who opened it.
-- The opening belongs to the funnel the person entered last, or to none.
CREATE TABLE funnels.app_open (
  bot text NOT NULL,
  contact_id text NOT NULL,
  app text NOT NULL,
  source_tag text REFERENCES funnels.source(tag),
  visits integer NOT NULL DEFAULT 1,
  first_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE NULLS NOT DISTINCT (bot, contact_id, app, source_tag),
  FOREIGN KEY (bot, contact_id) REFERENCES funnels.contact(bot, id)
);

CREATE FUNCTION funnels.record_app_open() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE contact uuid;
BEGIN
 contact := activity.contact_ref(NEW.bot,NEW.contact_id);
 PERFORM activity.append('app.opened',contact::text || NEW.app || coalesce(NEW.source_tag,'') || ':' || NEW.visits,
   jsonb_build_object('contact',contact,'source',NEW.source_tag),NEW.last_at);
 RETURN NEW;
END $$;
CREATE TRIGGER app_opened AFTER INSERT OR UPDATE OF visits ON funnels.app_open
 FOR EACH ROW EXECUTE FUNCTION funnels.record_app_open();
