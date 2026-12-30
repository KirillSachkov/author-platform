import type { PoolClient } from "pg";
import { clubTerm } from "../../access/index.js";
import {
  recurringClub,
  type Part,
} from "../../../../../packages/contracts/commerce.js";

interface Purchase {
  id: string;
  account_id: string;
  order_id: string;
  parts: Part[];
  method: string;
}

// Access owns the paid periods. Derive scheduling effects from the resulting
// expiry under its account lock, once per newly issued purchase.
export async function schedulePurchase(c: PoolClient, a: Purchase) {
  const club = a.parts.find((p) => p.kind === "club");
  if (!club) return;
  const { expires } = await clubTerm(c, a.account_id);
  const recurring = recurringClub(a.parts);
  if (recurring) {
    if (a.method === "card-renewal") {
      await c.query(
        `UPDATE commerce_club_consents s SET
              amount=CASE WHEN discounted_remaining=1 THEN regular_amount ELSE amount END,
              discounted_remaining=discounted_remaining-1
              FROM commerce_club_renewals r WHERE r.parent_attempt=s.parent_attempt
              AND r.attempt_id=$1 AND discounted_remaining>0`,
        [a.id],
      );
    }

    await rescheduleActive(c, a.account_id, expires);
  } else {
    await c.query(
      "UPDATE commerce_club_consents SET state='prepaid',stopped_at=now() WHERE account_id=$1 AND state IN ('active','pending')",
      [a.account_id],
    );
  }
  if (club.months !== null && (!recurring || expires))
    await c.query(
      "INSERT INTO commerce_club_reminders(order_id,expires_at) VALUES($1,$2) ON CONFLICT DO NOTHING",
      [a.order_id, expires],
    );
}

// The signed authorization and the payment can arrive in either order.
export async function activateParent(
  c: PoolClient,
  a: Purchase,
  external: string,
) {
  if (a.method !== "card-parent" || !recurringClub(a.parts)) return;
  const { expires } = await clubTerm(c, a.account_id);
  if (expires)
    await c.query(
      `UPDATE commerce_club_consents SET state=CASE WHEN eligible THEN 'active' ELSE 'cancelled' END,
            stopped_at=CASE WHEN NOT eligible THEN now() END,date_moved=NOT eligible,next_due=$3
            FROM (SELECT agreed_date=(($3::timestamptz AT TIME ZONE 'UTC')::date) AND $3::timestamptz>now() AS eligible
              FROM commerce_club_consents WHERE parent_attempt=$1) validity
            WHERE parent_attempt=$1 AND EXISTS(SELECT FROM commerce_payments m
              JOIN commerce_purchases p ON p.order_id=$4 AND p.issued AND p.revoked_at IS NULL
              WHERE m.attempt_id=$1 AND m.external_id=$2 AND m.connection='tbank'
              AND NOT EXISTS (SELECT FROM commerce_refunds f WHERE f.connection=m.connection AND f.external_id=m.external_id AND f.status='confirmed'))
              AND state='pending' AND parent_payment=$2 AND rebill_id IS NOT NULL`,
      [a.id, external, expires, a.order_id],
    );
}

export async function refreshClubSchedule(client: PoolClient, account: string) {
  const { expires } = await clubTerm(client, account);
  if (expires) {
    await refreshReminder(client, account, expires);
    await rescheduleActive(client, account, expires);
  }
}
async function rescheduleActive(
  client: PoolClient,
  account: string,
  expires: string | null,
) {
  await client.query(
    "UPDATE commerce_club_consents SET next_due=$2 WHERE account_id=$1 AND state='active'",
    [account, expires],
  );
  await client.query(
    `UPDATE commerce_club_renewals r SET stage='deferred' FROM commerce_club_consents s WHERE s.parent_attempt=r.parent_attempt AND s.account_id=$1 AND s.state='active' AND r.stage IN ('created','initializing') AND r.due<>$2`,
    [account, expires],
  );
}

async function refreshReminder(
  client: PoolClient,
  account: string,
  expires: string,
) {
  await client.query(
    `UPDATE commerce_club_reminders SET expires_at=$2,sent=false,retry_after='-infinity'
    WHERE expires_at<>$2 AND order_id=(SELECT r.order_id FROM commerce_club_reminders r
       JOIN commerce_orders o ON o.id=r.order_id JOIN commerce_purchases p ON p.order_id=r.order_id AND p.revoked_at IS NULL
       WHERE o.account_id=$1 ORDER BY p.paid_at DESC,r.order_id DESC LIMIT 1)`,
    [account, expires],
  );
}
