INSERT INTO commerce_club_reminders(order_id)
 SELECT p.order_id FROM commerce_purchases p JOIN commerce_orders o ON o.id=p.order_id
 WHERE p.issued AND p.revoked_at IS NULL AND o.parts @> '[{"kind":"club","months":1}]'
 ON CONFLICT DO NOTHING;
