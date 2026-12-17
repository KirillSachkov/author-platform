import type { AccountPair } from "../../../../../packages/runtime/account-merge.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { clubTerm } from "./club.js";

export async function planMerge(
  query: TransactionQuery,
  { source, destination }: AccountPair,
) {
  const ids = [source, destination];
  const terms = new Map<string, Awaited<ReturnType<typeof clubTerm>>>();
  for (const id of [...ids].sort()) {
    terms.set(id, await clubTerm({ query }, id));
  }
  const {
    rows: [summary],
  } = await query<{ rights: number; facts: string; scheduled: string[] }>(
    `
    WITH basis AS (
      SELECT account_id,purchase_id,kind,target_id,starts_at,expires_at,revoked_at
      FROM access_purchase_rights WHERE account_id IN ($1,$2) FOR UPDATE
    ), courses AS (
      SELECT account_id,course_id,expires_at FROM access_course_grants
      WHERE account_id IN ($1,$2) FOR UPDATE
    ), materials AS (
      SELECT account_id,material_id,expires_at FROM access_material_grants
      WHERE account_id IN ($1,$2) FOR UPDATE
    )
    SELECT ((SELECT count(*) FROM basis WHERE revoked_at IS NULL)
           + (SELECT count(DISTINCT course_id) FROM courses)
           + (SELECT count(DISTINCT material_id) FROM materials))::int AS rights,
           ARRAY(SELECT DISTINCT account_id FROM basis WHERE kind='club' AND revoked_at IS NULL
             AND starts_at>access_term_now()) AS scheduled,
           jsonb_build_array(
             (SELECT jsonb_agg(b ORDER BY purchase_id,kind,target_id) FROM basis b),
             (SELECT jsonb_agg(c ORDER BY course_id,account_id) FROM courses c),
             (SELECT jsonb_agg(m ORDER BY material_id,account_id) FROM materials m)
           )::text AS facts`,
    ids,
  );
  if (!summary) throw new Error("Missing access summary");
  return {
    ...summary,
    member: Array.from(terms.values()).some((term) => term.active),
    overlapsRenewal(renewal: {
      account_id: string;
      next_due: Date | null;
      state: string;
    }) {
      // A scheduled gift can extend the merged term without moving the
      // existing charge date. Leave that conflict for manual review.
      if (summary.scheduled.some((id) => id !== renewal.account_id))
        return true;
      for (const [id, term] of terms) {
        if (term.hasLifetimeGrant) return true;
        if (id === renewal.account_id || !term.active) continue;
        if (
          renewal.state === "pending" ||
          !renewal.next_due ||
          !term.expires ||
          new Date(term.expires) > renewal.next_due
        )
          return true;
      }
      return false;
    },
    async apply() {
      // Keep every independent purchase and revocation. A transfer is never
      // an issuance and never recalculates how many days somebody paid for.
      await query(
        "UPDATE access_purchase_rights SET account_id=$2 WHERE account_id=$1",
        ids,
      );
      await query(
        "UPDATE access_club_periods SET account_id=$2 WHERE account_id=$1",
        ids,
      );
      await query(
        `WITH moved AS (DELETE FROM access_course_grants WHERE account_id=$1 RETURNING *)
        INSERT INTO access_course_grants AS c(account_id,course_id,expires_at)
        SELECT $2,course_id,expires_at FROM moved
        ON CONFLICT(account_id,course_id) DO UPDATE SET expires_at=CASE
        WHEN c.expires_at IS NOT NULL AND excluded.expires_at IS NOT NULL
        THEN greatest(c.expires_at,excluded.expires_at) END`,
        ids,
      );
      await query(
        `WITH moved AS (DELETE FROM access_material_grants WHERE account_id=$1 RETURNING *)
        INSERT INTO access_material_grants AS m(account_id,material_id,expires_at,received_at)
        SELECT $2,material_id,expires_at,received_at FROM moved
        ON CONFLICT(account_id,material_id) DO UPDATE SET expires_at=CASE
        WHEN m.expires_at IS NOT NULL AND excluded.expires_at IS NOT NULL
        THEN greatest(m.expires_at,excluded.expires_at) END,received_at=least(m.received_at,excluded.received_at)`,
        ids,
      );
    },
  };
}
