-- Whoever waits gets the messages about sales until /stop, and /subscribe returns them. The moment
-- of the return is kept apart from consented_at: that one belongs to the text the person saw.
ALTER TABLE commerce_club_waitlist ADD COLUMN resumed_at timestamptz;

CREATE OR REPLACE FUNCTION commerce_move_waitlist(old_subject text, new_subject text)
RETURNS void LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
 WITH moved AS (DELETE FROM commerce_club_waitlist WHERE account_id=old_subject RETURNING *)
 INSERT INTO commerce_club_waitlist AS q(account_id,joined_at,source,via,consented_at,consent_edition,stopped_at,resumed_at)
 SELECT new_subject,joined_at,source,via,consented_at,consent_edition,stopped_at,resumed_at FROM moved
 ON CONFLICT(account_id) DO UPDATE SET
  source=CASE WHEN excluded.joined_at<q.joined_at THEN coalesce(excluded.source,q.source) ELSE coalesce(q.source,excluded.source) END,
  via=CASE WHEN excluded.joined_at<q.joined_at THEN excluded.via ELSE q.via END,
  joined_at=least(q.joined_at,excluded.joined_at),
  consented_at=greatest(q.consented_at,excluded.consented_at),
  consent_edition=CASE WHEN q.consented_at IS NULL OR excluded.consented_at>q.consented_at
   THEN excluded.consent_edition ELSE q.consent_edition END,
  stopped_at=coalesce(q.stopped_at,excluded.stopped_at),
  resumed_at=greatest(q.resumed_at,excluded.resumed_at);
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
