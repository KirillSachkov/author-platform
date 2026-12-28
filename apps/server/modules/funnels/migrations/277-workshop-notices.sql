-- Whoever signed up is told about the workshop, and nobody chooses the kinds of messages.
-- A letter replaces a failed message of the bot, except the offer of the club: advertising goes to
-- the bot only. The columns stay for the previous release. A refusal of notices made there counts.
CREATE OR REPLACE VIEW funnels.workshop_due AS
 SELECT w.slug, r.subject, n.kind, n.occurrence, n.kind<>'offer' AS email_backup
 FROM funnels.workshop w JOIN funnels.workshop_registration r USING(slug)
 CROSS JOIN LATERAL (VALUES
   ('moved',w.moved_at,w.moved_at>r.registered_at AND clock_timestamp()<w.starts_at),
   ('reminder',w.starts_at,r.choice='live' AND clock_timestamp()>=w.starts_at-interval '1 hour' AND clock_timestamp()<w.starts_at),
   ('live',w.starts_at,r.choice='live' AND clock_timestamp()>=w.starts_at AND clock_timestamp()<w.ends_at),
   ('replay',w.created_at,w.replay_url IS NOT NULL AND clock_timestamp()>=w.ends_at),
   ('offer',w.created_at,clock_timestamp()>=w.ends_at)
 ) AS n(kind,occurrence,due)
 WHERE r.notices AND n.due AND clock_timestamp()<w.ends_at+w.window_hours*interval '1 hour'
 UNION ALL
 SELECT w.slug,q.subject,'invitation',w.created_at,true
 FROM funnels.workshop_waitlist q JOIN funnels.workshop w ON q.joined_at<=w.created_at
 WHERE q.notices AND clock_timestamp()<w.starts_at;
