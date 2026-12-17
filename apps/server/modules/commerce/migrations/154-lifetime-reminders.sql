-- A permanent purchase hides the old term even from the recovery queue.
-- A full refund can make the original, unexpired term relevant again.
CREATE OR REPLACE VIEW commerce_eligible_club_reminders AS
SELECT r.order_id,r.expires_at FROM commerce_club_reminders r
WHERE NOT r.sent AND r.expires_at>=now() AND EXISTS (
  SELECT FROM commerce_orders o JOIN commerce_purchases p ON p.order_id=o.id
  WHERE o.id=r.order_id AND p.revoked_at IS NULL
    AND NOT EXISTS (SELECT FROM commerce_club_consents s WHERE s.account_id=o.account_id AND s.state='active')
    AND NOT EXISTS (SELECT FROM commerce_orders saved JOIN commerce_purchases paid ON paid.order_id=saved.id
      WHERE saved.account_id=o.account_id AND paid.revoked_at IS NULL AND paid.issued
      AND saved.parts @> '[{"kind":"club","months":null}]'::jsonb)
    AND NOT EXISTS (SELECT FROM commerce_club_reminders later JOIN commerce_orders lo ON lo.id=later.order_id
      JOIN commerce_purchases lp ON lp.order_id=lo.id AND lp.revoked_at IS NULL
      WHERE lo.account_id=o.account_id AND (lp.paid_at,later.order_id)>(p.paid_at,r.order_id)));
