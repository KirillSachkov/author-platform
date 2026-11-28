ALTER TABLE commerce_club_consents ADD COLUMN mode text NOT NULL DEFAULT 'monthly-card' CHECK(mode='monthly-card');
ALTER TABLE commerce_club_reminders ALTER COLUMN expires_at DROP NOT NULL;
-- Resolve the current access term through the access module, including stacked periods.
INSERT INTO commerce_club_reminders(order_id)
 SELECT p.order_id FROM commerce_purchases p JOIN commerce_orders o ON o.id=p.order_id
 WHERE p.issued AND p.revoked_at IS NULL AND
 (o.parts @> '[{"kind":"club","months":6}]' OR o.parts @> '[{"kind":"club","months":12}]')
 ON CONFLICT DO NOTHING;
