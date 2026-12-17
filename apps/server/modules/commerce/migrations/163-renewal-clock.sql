-- The queue and the last check before Charge must use the same clock.
-- Only a disposable subscription trial replaces this clock.
CREATE FUNCTION commerce_renewal_now() RETURNS timestamptz
LANGUAGE sql STABLE AS $$ SELECT now() $$;

CREATE FUNCTION commerce_renewal_due(candidate commerce_club_consents) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT candidate.state='active' AND candidate.next_due<=commerce_renewal_now()
    AND commerce_refused_at(candidate) IS NULL
$$;

CREATE OR REPLACE VIEW commerce_due_renewals AS
SELECT s.parent_attempt,s.next_due,s.terminal FROM commerce_club_consents s
WHERE commerce_renewal_due(s) AND s.rebill_id IS NOT NULL
  AND EXISTS (
    SELECT FROM commerce_attempts a
    JOIN commerce_payments p ON p.attempt_id=a.id AND p.connection=a.connection
    JOIN commerce_purchases u ON u.order_id=a.order_id AND u.revoked_at IS NULL
    WHERE a.id=s.parent_attempt AND a.terminal=s.terminal AND a.connection='tbank'
      AND p.external_id=s.parent_payment
      AND NOT EXISTS (SELECT FROM commerce_refunds f WHERE f.attempt_id=a.id
        AND f.external_id=s.parent_payment AND f.status='confirmed'))
  AND NOT EXISTS (SELECT FROM commerce_club_renewals r WHERE r.parent_attempt=s.parent_attempt
    AND (r.stage NOT IN ('closed','deferred') OR (r.stage='closed' AND r.due=s.next_due)));
