-- Older orders keep their verified email snapshot as their fiscal destination.
ALTER TABLE commerce_orders
  ADD COLUMN receipt_contact text,
  ALTER COLUMN email DROP NOT NULL,
  ADD CONSTRAINT commerce_fiscal_destination CHECK (coalesce(receipt_contact,email,'') <> '');

-- The cashier's contact must never receive transactional mail. A skipped
-- delivery has no operator action, while an unissued purchase always does.
CREATE OR REPLACE VIEW commerce_pending_decline_mail AS
SELECT s.* FROM commerce_club_consents s
WHERE s.state='declined' AND NOT s.declined_notified AND EXISTS (
  SELECT FROM commerce_attempts a JOIN commerce_orders o ON o.id=a.order_id
  WHERE a.id=s.parent_attempt AND o.email IS NOT NULL);

CREATE OR REPLACE VIEW commerce_recovery_queue(kind,id,state,due_at,external_id) AS
SELECT 'payment',id,status,NULL::timestamptz,NULL::text FROM commerce_attempts WHERE commerce_needs_recheck(status,recheck_order)
UNION ALL SELECT 'purchase',order_id,mail_state,mail_after,NULL FROM commerce_purchases
  WHERE revoked_at IS NULL AND (NOT issued OR mail_state NOT IN ('sent','skipped'))
UNION ALL SELECT 'refund',request_id,status,NULL,NULL FROM commerce_refunds WHERE status='pending'
UNION ALL SELECT 'club-reminder',order_id,'scheduled',NULL,NULL FROM commerce_eligible_club_reminders
UNION ALL SELECT 'club-reminder-term',order_id,'pending',NULL,NULL FROM commerce_reminders_without_term
UNION ALL SELECT 'decline-mail',parent_attempt,'pending',NULL,NULL FROM commerce_pending_decline_mail
UNION ALL SELECT 'renewal',attempt_id,stage,due,NULL FROM commerce_club_renewals WHERE stage <> 'closed'
UNION ALL SELECT 'renewal-due',s.parent_attempt,'due',s.next_due,NULL FROM commerce_due_renewals s
  WHERE NOT EXISTS (SELECT FROM commerce_club_renewals r WHERE (r.parent_attempt,r.due)=(s.parent_attempt,s.next_due))
UNION ALL SELECT kind||'-receipt',attempt_id,'pending',due_at,external_id FROM commerce_pending_receipts;
