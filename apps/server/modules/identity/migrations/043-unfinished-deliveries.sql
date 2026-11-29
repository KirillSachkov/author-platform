CREATE VIEW identity.pending_membership_reconciliation AS
SELECT * FROM identity.membership_reconciliation WHERE completed_at IS NULL;

CREATE VIEW identity.recovery_challenges AS
SELECT *, expires <= clock_timestamp() OR failures >= 3 AS expired
FROM identity.account_recovery;

-- Telegram's receipt key includes the bot. Keep it intact alongside UUID jobs.
DROP VIEW identity.recovery_queue;
CREATE VIEW identity.recovery_queue(kind,id,state,due_at) AS
SELECT 'contact-mail',change_id::text,CASE WHEN retry_after <= now() THEN 'due' ELSE 'scheduled' END,retry_after
FROM identity.contact_notification
UNION ALL
SELECT 'membership-reconciliation',change_id::text,CASE WHEN retry_after <= now() THEN 'due' ELSE 'scheduled' END,retry_after
FROM identity.pending_membership_reconciliation
UNION ALL
SELECT 'telegram-reply',bot || ':' || update_id,'unknown',NULL::timestamptz
FROM identity.telegram_receipt WHERE reply IS NOT NULL AND outcome IS NULL
UNION ALL
SELECT 'recovery-mail',id::text,'unknown',NULL::timestamptz
FROM identity.recovery_challenges WHERE state='pending' AND NOT expired AND delivered_at IS NULL;
