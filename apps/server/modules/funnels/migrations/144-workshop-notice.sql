ALTER TABLE funnels.workshop ADD COLUMN moved_at timestamptz;
CREATE FUNCTION funnels.mark_workshop_move() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.moved_at := clock_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER workshop_move BEFORE UPDATE OF starts_at,ends_at ON funnels.workshop
 FOR EACH ROW WHEN (NEW.starts_at<>OLD.starts_at OR NEW.ends_at<>OLD.ends_at)
 EXECUTE FUNCTION funnels.mark_workshop_move();

CREATE TABLE funnels.workshop_notice (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 slug text NOT NULL,
 subject text NOT NULL,
 kind text NOT NULL,
 occurrence timestamptz NOT NULL,
 state text NOT NULL DEFAULT 'unknown',
 channel text,
 UNIQUE(slug,subject,kind,occurrence)
);

-- Recompute due work from the current schedule and preferences, including after downtime.
CREATE VIEW funnels.workshop_due AS
 SELECT w.slug, r.subject, n.kind, n.occurrence, r.email_backup
 FROM funnels.workshop w JOIN funnels.workshop_registration r USING(slug)
 CROSS JOIN LATERAL (VALUES
   ('moved',w.moved_at,w.moved_at>r.registered_at AND clock_timestamp()<w.starts_at),
   ('reminder',w.starts_at,r.choice='live' AND clock_timestamp()>=w.starts_at-interval '1 hour' AND clock_timestamp()<w.starts_at),
   ('live',w.starts_at,r.choice='live' AND clock_timestamp()>=w.starts_at AND clock_timestamp()<w.ends_at),
   ('replay',w.created_at,w.replay_url IS NOT NULL AND clock_timestamp()>=w.ends_at),
   ('offer',w.created_at,r.marketing AND clock_timestamp()>=w.ends_at)
 ) AS n(kind,occurrence,due)
 WHERE r.notices AND n.due AND clock_timestamp()<w.ends_at+w.window_hours*interval '1 hour'
 UNION ALL
 SELECT w.slug,q.subject,'invitation',w.created_at,q.email_backup
 FROM funnels.workshop_waitlist q JOIN funnels.workshop w ON q.joined_at<=w.created_at
 WHERE q.notices AND clock_timestamp()<w.starts_at;
