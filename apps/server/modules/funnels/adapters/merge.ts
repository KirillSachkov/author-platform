import type { AccountPair } from "../../../../../packages/runtime/account-merge.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";

// Preserve membership of lists and registrations, but never override an
// opt-out with a second account's preference or duplicate a sent reminder.
export async function planMerge(
  query: TransactionQuery,
  { source, destination }: AccountPair,
) {
  const ids = [source, destination];
  for (const id of [...ids].sort())
    await query(
      "SELECT pg_advisory_xact_lock(hashtextextended('workshop:'||$1,0))",
      [id],
    );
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
    await query(
      `WITH moved AS (DELETE FROM funnels.workshop_registration WHERE subject=$1 RETURNING *)
      INSERT INTO funnels.workshop_registration AS r(slug,subject,choice,email_backup,notices,marketing,registered_at)
      SELECT slug,$2,choice,email_backup,notices,marketing,registered_at FROM moved
      ON CONFLICT(slug,subject) DO UPDATE SET notices=r.notices AND excluded.notices,
        email_backup=r.email_backup AND excluded.email_backup,marketing=r.marketing AND excluded.marketing`,
      ids,
    );
    await query(
      `WITH moved AS (DELETE FROM funnels.workshop_waitlist WHERE subject=$1 RETURNING *)
      INSERT INTO funnels.workshop_waitlist AS r(subject,email_backup,notices,marketing,joined_at)
      SELECT $2,email_backup,notices,marketing,joined_at FROM moved
      ON CONFLICT(subject) DO UPDATE SET notices=r.notices AND excluded.notices,
        email_backup=r.email_backup AND excluded.email_backup,marketing=r.marketing AND excluded.marketing`,
      ids,
    );
    await query(
      `UPDATE funnels.workshop_notice n SET subject=$2 WHERE subject=$1 AND NOT EXISTS (
      SELECT FROM funnels.workshop_notice d WHERE d.subject=$2 AND (d.slug,d.kind,d.occurrence)=(n.slug,n.kind,n.occurrence)
    )`,
      ids,
    );
  };
}
