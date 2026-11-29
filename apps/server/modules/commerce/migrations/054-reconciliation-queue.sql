CREATE FUNCTION commerce_needs_recheck(status text, recheck_order boolean)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT recheck_order OR status IN ('unknown','pending','authorized')
$$;

CREATE VIEW commerce_pending_decline_mail AS
SELECT * FROM commerce_club_consents WHERE state='declined' AND NOT declined_notified;

CREATE VIEW commerce_recovery_queue(kind,id,state) AS
SELECT 'payment',id,status FROM commerce_attempts WHERE commerce_needs_recheck(status,recheck_order)
UNION ALL SELECT 'purchase',order_id,mail_state FROM commerce_purchases
  WHERE revoked_at IS NULL AND (NOT issued OR mail_state <> 'sent')
UNION ALL SELECT 'refund',request_id,status FROM commerce_refunds WHERE status='pending'
UNION ALL SELECT 'club-reminder',r.order_id,'scheduled' FROM commerce_club_reminders r
  JOIN commerce_purchases p USING(order_id) WHERE NOT r.sent AND p.revoked_at IS NULL
UNION ALL SELECT 'decline-mail',parent_attempt,'pending' FROM commerce_pending_decline_mail
UNION ALL SELECT 'renewal',attempt_id,stage FROM commerce_club_renewals WHERE stage <> 'closed';
