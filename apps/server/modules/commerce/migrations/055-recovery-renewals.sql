-- The consent is the reservation lock even before a renewal attempt exists.
CREATE VIEW commerce_due_renewals AS
SELECT s.parent_attempt,s.next_due,s.terminal FROM commerce_club_consents s
WHERE s.state='active' AND s.next_due<=now() AND s.rebill_id IS NOT NULL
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

-- Lock only the reminder. Eligibility follows the most recent non-refunded period.
CREATE VIEW commerce_eligible_club_reminders AS
SELECT r.order_id,r.expires_at FROM commerce_club_reminders r
WHERE NOT r.sent AND r.expires_at>=now() AND EXISTS (
  SELECT FROM commerce_orders o JOIN commerce_purchases p ON p.order_id=o.id
  WHERE o.id=r.order_id AND p.revoked_at IS NULL
    AND NOT EXISTS (SELECT FROM commerce_club_consents s WHERE s.account_id=o.account_id AND s.state='active')
    AND NOT EXISTS (SELECT FROM commerce_club_reminders later JOIN commerce_orders lo ON lo.id=later.order_id
      JOIN commerce_purchases lp ON lp.order_id=lo.id AND lp.revoked_at IS NULL
      WHERE lo.account_id=o.account_id AND (lp.paid_at,later.order_id)>(p.paid_at,r.order_id)));

CREATE VIEW commerce_reminders_without_term AS
SELECT order_id FROM commerce_club_reminders WHERE NOT sent AND expires_at IS NULL;

CREATE VIEW commerce_pending_receipts AS
SELECT r.*,updated_at+interval '1 hour' AS due_at FROM commerce_receipts r WHERE status='pending';

CREATE OR REPLACE VIEW commerce_recovery_queue(kind,id,state,due_at,external_id) AS
SELECT 'payment',id,status,NULL::timestamptz,NULL::text FROM commerce_attempts WHERE commerce_needs_recheck(status,recheck_order)
UNION ALL SELECT 'purchase',order_id,mail_state,mail_after,NULL FROM commerce_purchases
  WHERE revoked_at IS NULL AND (NOT issued OR mail_state <> 'sent')
UNION ALL SELECT 'refund',request_id,status,NULL,NULL FROM commerce_refunds WHERE status='pending'
UNION ALL SELECT 'club-reminder',order_id,'scheduled',NULL,NULL FROM commerce_eligible_club_reminders
UNION ALL SELECT 'club-reminder-term',order_id,'pending',NULL,NULL FROM commerce_reminders_without_term
UNION ALL SELECT 'decline-mail',parent_attempt,'pending',NULL,NULL FROM commerce_pending_decline_mail
UNION ALL SELECT 'renewal',attempt_id,stage,due,NULL FROM commerce_club_renewals WHERE stage <> 'closed'
UNION ALL SELECT 'renewal-due',s.parent_attempt,'due',s.next_due,NULL FROM commerce_due_renewals s
  WHERE NOT EXISTS (SELECT FROM commerce_club_renewals r WHERE (r.parent_attempt,r.due)=(s.parent_attempt,s.next_due))
UNION ALL SELECT kind||'-receipt',attempt_id,'pending',due_at,external_id FROM commerce_pending_receipts;
