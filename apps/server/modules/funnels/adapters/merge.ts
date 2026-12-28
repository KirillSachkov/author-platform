import type { AccountPair } from "../../../../../packages/runtime/account-merge.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";

// Preserve preferences and reminders, but never override an opt-out
// with a second account's preference.
export function planMerge(
  query: TransactionQuery,
  { source, destination }: AccountPair,
) {
  const ids = [source, destination];
  return async () => {
    await query(
      `WITH moved AS (DELETE FROM funnels.news_preference WHERE account_id=$1 RETURNING *)
      INSERT INTO funnels.news_preference AS n(account_id,enabled)
      SELECT $2,enabled FROM moved ON CONFLICT(account_id)
      DO UPDATE SET enabled=n.enabled AND excluded.enabled`,
      ids,
    );
    await query(
      `WITH moved AS (DELETE FROM funnels.live_preference WHERE account_id=$1 RETURNING *)
      INSERT INTO funnels.live_preference AS p(account_id,category,enabled)
      SELECT $2,category,enabled FROM moved ON CONFLICT(account_id,category)
      DO UPDATE SET enabled=p.enabled AND excluded.enabled`,
      ids,
    );
    await query(
      `WITH moved AS (DELETE FROM funnels.live_reminder WHERE account_id=$1 RETURNING *)
      INSERT INTO funnels.live_reminder(event_id,account_id)
      SELECT event_id,$2 FROM moved ON CONFLICT DO NOTHING`,
      ids,
    );
  };
}
