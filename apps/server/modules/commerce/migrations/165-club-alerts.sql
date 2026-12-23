-- A delivery failure must not hold subsequent recipients behind it.
ALTER TABLE commerce_club_consents ADD COLUMN decline_after timestamptz NOT NULL DEFAULT '-infinity';
ALTER TABLE commerce_club_reminders ADD COLUMN retry_after timestamptz NOT NULL DEFAULT '-infinity';

-- Do not replay old refusals that were never queued for delivery.
UPDATE commerce_club_consents s SET decline_after='infinity'
 WHERE state='declined' AND NOT declined_notified
 AND NOT EXISTS (SELECT FROM commerce_pending_decline_mail old WHERE old.parent_attempt=s.parent_attempt);

CREATE OR REPLACE VIEW commerce_pending_decline_mail AS
SELECT s.* FROM commerce_club_consents s
WHERE s.state='declined' AND NOT s.declined_notified AND s.decline_after<>'infinity';

-- Resolve historical membership ends through the existing access operation.
INSERT INTO commerce_club_reminders(order_id)
 SELECT p.order_id FROM commerce_purchases p JOIN commerce_orders o ON o.id=p.order_id
 WHERE p.issued AND p.revoked_at IS NULL AND o.email IS NULL
 AND o.parts @> '[{"kind":"club"}]' AND NOT o.parts @> '[{"kind":"club","months":null}]'
 ON CONFLICT DO NOTHING;
