import type { PoolClient } from "pg";

// Another club purchase paid earlier makes this one a continuation.
export const earlierClub = `EXISTS (SELECT FROM commerce_purchases b JOIN commerce_orders c ON c.id=b.order_id
 WHERE c.account_id=o.account_id AND c.id<>o.id AND b.issued AND b.revoked_at IS NULL AND b.paid_at<p.paid_at
 AND c.parts @> '[{"kind":"club"}]'::jsonb)`;

export async function queueWelcome(c: PoolClient, order: string) {
  await c.query(
    "INSERT INTO commerce_club_welcomes(order_id) VALUES($1) ON CONFLICT DO NOTHING",
    [order],
  );
}
