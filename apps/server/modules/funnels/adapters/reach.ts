import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";

/** Whom the bot may write to, for a row of funnels.contact or for a person without one.
 *  /subscribe returns those who left with /stop. */
export const reachable =
  "(subscribed_at IS NOT NULL OR unsubscribed_at IS NULL) AND blocked_at IS NULL";

/** Whether the person sent /stop after this moment and has not returned with /subscribe. */
export async function stoppedSince(
  query: TransactionQuery,
  bot: string,
  telegram: string,
  since: Date,
) {
  const { rows } = await query(
    `SELECT FROM funnels.contact WHERE bot=$1 AND id=$2 AND subscribed_at IS NULL AND unsubscribed_at>$3`,
    [bot, telegram, since],
  );
  return rows.length > 0;
}
