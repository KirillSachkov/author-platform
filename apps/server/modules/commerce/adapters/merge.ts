import type { AccountPair } from "../../../../../packages/runtime/account-merge.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { renewalBlock } from "./renewal-state.js";
import { lockRefusals } from "./card-refusals.js";

export async function planMerge(
  query: TransactionQuery,
  { source, destination }: AccountPair,
) {
  const ids = [source, destination];
  // Retain order IDs, bank references, receipts, acceptances and consent keys.
  // Never synthesize orders, issue grants or call a provider during a merge.
  const { rows: orders } = await query<{ id: string }>(
    `
    SELECT id,account_id FROM commerce_orders WHERE account_id IN ($1,$2) ORDER BY id FOR UPDATE`,
    ids,
  );
  await lockRefusals(query);
  const { rows: consents } = await query<{
    state: string;
    prohibited: boolean;
    account_id: string;
    next_due: Date | null;
  }>(
    `
    SELECT account_id,parent_attempt,state,amount,next_due,
       commerce_refused_at(s,CASE WHEN s.account_id=$1 THEN $2::text ELSE $1 END) IS NOT NULL AS prohibited
    FROM commerce_club_consents s
    WHERE account_id IN ($1,$2) ORDER BY parent_attempt FOR UPDATE`,
    ids,
  );
  const current = consents.filter(
    (c) => c.state === "active" || c.state === "pending",
  );
  if (current.length > 1 || current.some((c) => c.prohibited)) return null;
  const { rows: attempts } = await query<{ unsettled: boolean }>(
    `
    SELECT a.id,a.status,commerce_needs_recheck(a.status,a.recheck_order) AS unsettled
    FROM commerce_attempts a JOIN commerce_orders o ON o.id=a.order_id
    WHERE o.account_id IN ($1,$2) ORDER BY a.id FOR UPDATE OF a`,
    ids,
  );
  if (attempts.some((a) => a.unsettled)) return null;
  for (const id of ids) {
    if ((await renewalBlock({ query }, id))?.reason === "reconciling")
      return null;
  }
  const { rows: purchases } = await query<{
    issued: boolean;
    revoked_at: Date | null;
  }>(
    `
    SELECT p.order_id,p.issued,p.revoked_at FROM commerce_purchases p JOIN commerce_orders o ON o.id=p.order_id
    WHERE o.account_id IN ($1,$2) ORDER BY p.order_id FOR UPDATE OF p`,
    ids,
  );
  if (purchases.some((p) => !p.issued && !p.revoked_at)) return null;
  const { rows: payments } = await query(
    `
    SELECT m.attempt_id,m.amount,m.connection,m.external_id FROM commerce_payments m
    JOIN commerce_attempts a ON a.id=m.attempt_id JOIN commerce_orders o ON o.id=a.order_id
    WHERE o.account_id IN ($1,$2) ORDER BY m.connection,m.external_id FOR UPDATE OF m`,
    ids,
  );
  const { rows: manual } = await query(
    `SELECT id,revoked_at FROM commerce_manual_bases
    WHERE account_id IN ($1,$2) ORDER BY id FOR UPDATE`,
    ids,
  );
  const { rows: waiting } = await query(
    "SELECT account_id,joined_at FROM commerce_club_waitlist WHERE account_id IN ($1,$2) ORDER BY account_id FOR UPDATE",
    ids,
  );
  return {
    purchases: purchases.length,
    payments: payments.length,
    renewal: current[0],
    facts: JSON.stringify([
      orders,
      consents,
      attempts,
      purchases,
      payments,
      manual,
      waiting,
    ]),
    async apply(member: boolean) {
      if (waiting.length) {
        if (member) {
          await query(
            "DELETE FROM commerce_club_waitlist WHERE account_id IN ($1,$2)",
            ids,
          );
        } else {
          await query(
            `WITH moved AS (DELETE FROM commerce_club_waitlist WHERE account_id=$1 RETURNING joined_at)
             INSERT INTO commerce_club_waitlist AS w(account_id,joined_at)
             SELECT $2,joined_at FROM moved
             ON CONFLICT(account_id) DO UPDATE SET joined_at=least(w.joined_at,excluded.joined_at)`,
            ids,
          );
        }
      }
      await query(
        "UPDATE commerce_orders SET account_id=$2 WHERE account_id=$1",
        ids,
      );
      await query(
        "UPDATE commerce_club_consents SET account_id=$2 WHERE account_id=$1",
        ids,
      );
      await query(
        "UPDATE commerce_manual_bases SET account_id=$2 WHERE account_id=$1",
        ids,
      );
      await query(
        "UPDATE commerce_support_messages SET account_id=$2 WHERE account_id=$1",
        ids,
      );
    },
  };
}
