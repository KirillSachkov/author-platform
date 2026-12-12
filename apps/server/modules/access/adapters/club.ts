import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { Pool, type PoolClient } from "pg";
const db = new Pool({ allowExitOnIdle: true });
type Transaction = Pick<PoolClient, "query">;
// Share the account lock with membership removal, including when no grant exists yet.
export async function lockClub(
  client: { query: TransactionQuery },
  account: string,
) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,40))", [
    account,
  ]);
}
// Recompute in payment order under the account lock. A refund drops only the
// returned months, including when another prepayment has already extended them.
export async function schedulePeriods(client: Transaction, account: string) {
  await client.query(
    `WITH RECURSIVE ordered AS (
    SELECT p.*,row_number() OVER(ORDER BY coalesce(p.granted_at,paid_at),p.purchase_id) AS n FROM access_club_periods p
    JOIN access_purchase_rights r ON r.purchase_id=p.purchase_id AND r.kind='club'
    WHERE p.account_id=$1 AND r.revoked_at IS NULL
  ), periods AS (
    SELECT n,purchase_id,greatest(paid_at,included_until)+make_interval(months=>months)+gift_days*interval '24 hours' AS ending FROM ordered WHERE n=1
    UNION ALL SELECT o.n,o.purchase_id,greatest(o.paid_at,o.included_until,p.ending)+make_interval(months=>o.months)+o.gift_days*interval '24 hours'
    FROM periods p JOIN ordered o ON o.n=p.n+1
  ) UPDATE access_purchase_rights r SET expires_at=p.ending FROM periods p
    WHERE r.purchase_id=p.purchase_id AND r.expires_at IS DISTINCT FROM p.ending`,
    [account],
  );
}
export async function registerPeriod(
  client: Transaction,
  purchase: string,
  account: string,
  paidAt: string,
  months: number,
) {
  await client.query(
    `INSERT INTO access_club_periods(purchase_id,account_id,paid_at,months,included_until)
    SELECT $1,$2,$3,$4,max(expires_at) FROM access_purchase_rights
    WHERE account_id=$2 AND kind='club' AND cohort_cutover <= $3::timestamptz AND revoked_at IS NULL
      AND expires_at>$3::timestamptz ON CONFLICT DO NOTHING`,
    [purchase, account, paidAt, months],
  );
  await schedulePeriods(client, account);
}
const membership = `WITH membership AS (
  SELECT count(*)>count(expires_at) AS lifetime,max(expires_at) AS expires FROM access_purchase_rights
  WHERE account_id=$1 AND kind='club' AND revoked_at IS NULL AND starts_at<=(SELECT access_term_now())
), terms AS (
  SELECT lifetime,expires,greatest(expires,(SELECT access_term_now())) AS base FROM membership
), calendar AS (
  SELECT *,base+interval '1 month' AS month FROM terms
), quote AS (
  SELECT *,(month AT TIME ZONE 'UTC')::date::text AS next_date FROM calendar
)`;
export async function clubRights(account: string, client: Transaction = db) {
  const { rows } = await client.query<{
    expires: Date | null;
    previous: Date | null;
    active: boolean;
    lifetime: boolean;
    month: Date;
    next_date: string;
    halfYear: Date;
    year: Date;
    entries: { kind: "course" | "material"; id: string; archived: boolean }[];
  }>(
    `${membership} SELECT lifetime,lifetime OR coalesce(expires>(SELECT access_term_now()),false) AS active,CASE WHEN NOT lifetime AND expires>(SELECT access_term_now()) THEN expires END AS expires,expires AS previous,
    month,next_date,base+interval '6 months' AS "halfYear",base+interval '12 months' AS year,
    coalesce((SELECT jsonb_agg(jsonb_build_object('kind',kind,'id',target_id,'archived',archived_at IS NOT NULL))
    FROM access_club_selection WHERE (lifetime OR expires>(SELECT access_term_now())) AND (archived_at IS NULL OR
    (kind='course' AND activity.course_started_before($1,target_id,archived_at)))),'[]') AS entries FROM quote`,
    [account],
  );
  return rows[0]!;
}
export async function clubSelections() {
  return (
    await db.query<{
      kind: "course" | "material";
      id: string;
      archived: boolean;
    }>(
      "SELECT kind,target_id AS id,archived_at IS NOT NULL AS archived FROM access_club_selection",
    )
  ).rows;
}
export async function changeSelection(
  kind: "course" | "material",
  id: string,
  action: "include" | "archive",
) {
  return changeSelections([{ kind, id }], action);
}

export async function clubTerm(client: Transaction, account: string) {
  await lockClub(client, account);
  const { rows } = await client.query<{
    expires: string | null;
    next_date: string;
    lifetime: boolean;
  }>(`${membership} SELECT lifetime,expires::text,next_date FROM quote`, [
    account,
  ]);
  return rows[0]!;
}

export async function changeSelections(
  items: { kind: "material" | "course"; id: string }[],
  action: "include" | "archive",
) {
  const rows = JSON.stringify(items);
  if (action === "include")
    await db.query(
      `INSERT INTO access_club_selection(kind,target_id)
 SELECT DISTINCT kind,id FROM jsonb_to_recordset($1) AS entries(kind text,id uuid) ORDER BY kind,id
 ON CONFLICT(kind,target_id) DO UPDATE SET archived_at=NULL`,
      [rows],
    );
  else
    await db.query(
      `UPDATE access_club_selection s SET archived_at=coalesce(archived_at,clock_timestamp())
 FROM jsonb_to_recordset($1) AS entries(kind text,id uuid) WHERE s.kind=entries.kind AND s.target_id=entries.id`,
      [rows],
    );
}
