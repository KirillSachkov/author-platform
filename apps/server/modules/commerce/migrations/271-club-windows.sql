-- Several sales windows, early access and messages about them. The previous release keeps
-- reading `mode` and `schedule` of commerce_club_enrollment and never sees a window: after a
-- rollback only the saved mode applies. Nothing here changes the mode or writes to anyone.
ALTER TABLE commerce_club_enrollment
 ADD COLUMN time_zone text NOT NULL DEFAULT 'Europe/Moscow',
 ADD COLUMN invitation text;

CREATE TABLE commerce_club_windows (
 id uuid PRIMARY KEY,
 title text NOT NULL,
 mode text NOT NULL CHECK (mode IN ('closed','waitlist','open')),
 starts_at timestamptz NOT NULL,
 ends_at timestamptz NOT NULL CHECK (ends_at>starts_at),
 early_at timestamptz CHECK (early_at<starts_at),
 after_mode text NOT NULL CHECK (after_mode IN ('closed','waitlist','open')),
 cancelled_at timestamptz,
 author_id text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 EXCLUDE USING gist (tstzrange(coalesce(early_at,starts_at),ends_at) WITH &&) WHERE (cancelled_at IS NULL)
);

-- `account_id` holds an account or "bot:<telegram>" for a person without one, as in workshops.
-- A row of the previous release has no consent, so no message goes to it.
ALTER TABLE commerce_club_waitlist
 ADD COLUMN source text,
 ADD COLUMN via text CHECK (via IN ('bot','site')),
 ADD COLUMN consented_at timestamptz,
 ADD COLUMN consent_edition integer,
 ADD COLUMN stopped_at timestamptz;

CREATE TABLE commerce_club_waitlist_past (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 subject text NOT NULL,
 source text,
 via text,
 joined_at timestamptz NOT NULL,
 left_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reason text NOT NULL CHECK (reason IN ('left','bought','member'))
);
CREATE INDEX commerce_club_waitlist_past_subject ON commerce_club_waitlist_past(subject);

-- The plan of messages of one window. Only `approved_at` lets the worker send.
CREATE TABLE commerce_club_messages (
 window_id uuid PRIMARY KEY REFERENCES commerce_club_windows(id),
 revision integer NOT NULL CHECK (revision>0),
 messages jsonb NOT NULL,
 review_token uuid,
 review_digest text,
 approved_at timestamptz,
 approved_token uuid,
 approved_by text,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- One row per person and message. A trial has the subject "trial:<operation>".
CREATE TABLE commerce_club_notices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 window_id uuid NOT NULL REFERENCES commerce_club_windows(id),
 message text NOT NULL,
 subject text NOT NULL,
 state text NOT NULL DEFAULT 'sending'
  CHECK (state IN ('sending','waiting','delivered','rejected','unknown','suppressed')),
 attempts integer NOT NULL DEFAULT 1,
 claimed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 retry_at timestamptz,
 settled_at timestamptz,
 opened_at timestamptz,
 UNIQUE (window_id,message,subject)
);
CREATE INDEX commerce_club_notices_subject ON commerce_club_notices(subject);

-- Joins two records of one person: the chat with its cabinet, or two cabinets. The earliest
-- place in the list stays, and an opt-out in either record wins over a consent in the other.
-- The latest consent stays: it may follow a /stop that came after the earlier one.
CREATE FUNCTION commerce_move_waitlist(old_subject text, new_subject text)
RETURNS void LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 WITH moved AS (DELETE FROM commerce_club_waitlist WHERE account_id=old_subject RETURNING *)
 INSERT INTO commerce_club_waitlist AS q(account_id,joined_at,source,via,consented_at,consent_edition,stopped_at)
 SELECT new_subject,joined_at,source,via,consented_at,consent_edition,stopped_at FROM moved
 ON CONFLICT(account_id) DO UPDATE SET
  source=CASE WHEN excluded.joined_at<q.joined_at THEN coalesce(excluded.source,q.source) ELSE coalesce(q.source,excluded.source) END,
  via=CASE WHEN excluded.joined_at<q.joined_at THEN excluded.via ELSE q.via END,
  joined_at=least(q.joined_at,excluded.joined_at),
  consented_at=greatest(q.consented_at,excluded.consented_at),
  consent_edition=CASE WHEN q.consented_at IS NULL OR excluded.consented_at>q.consented_at
   THEN excluded.consent_edition ELSE q.consent_edition END,
  stopped_at=coalesce(q.stopped_at,excluded.stopped_at);
 UPDATE commerce_club_waitlist_past SET subject=new_subject WHERE subject=old_subject;
 -- What either record has already received is never sent again. The record that got further
 -- stays with its address: the link in the message and a delivery on its way carry it.
 DELETE FROM commerce_club_notices n USING commerce_club_notices o
  WHERE n.subject=new_subject AND o.subject=old_subject
   AND (n.window_id,n.message)=(o.window_id,o.message)
   AND n.state IN ('waiting','rejected') AND o.state NOT IN ('waiting','rejected');
 DELETE FROM commerce_club_notices o WHERE subject=old_subject AND EXISTS (
  SELECT FROM commerce_club_notices n WHERE n.subject=new_subject AND (n.window_id,n.message)=(o.window_id,o.message));
 UPDATE commerce_club_notices SET subject=new_subject WHERE subject=old_subject;
END $$;
