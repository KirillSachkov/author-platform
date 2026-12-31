import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";
import {
  type ClubMonths,
  clubMonths,
} from "../../../../../packages/contracts/commerce.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { Pool, type PoolClient } from "pg";
const db = guarded(new Pool(poolSettings(4)));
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
// Readers may overlap each other. A membership change still excludes every
// reader until commit, including a revocation already in progress.
export async function tryReadClub(
  client: { query: TransactionQuery },
  account: string,
) {
  const result = await client.query<{ locked: boolean }>(
    "SELECT pg_try_advisory_xact_lock_shared(hashtextextended($1,40)) AS locked",
    [account],
  );
  return result.rows[0]!.locked;
}
// A renewal already holds the consent row. Never wait here in reverse lock order.
export async function tryLockClub(
  client: { query: TransactionQuery },
  account: string,
) {
  const result = await client.query<{ locked: boolean }>(
    "SELECT pg_try_advisory_xact_lock(hashtextextended($1,40)) AS locked",
    [account],
  );
  return result.rows[0]!.locked;
}
// Recompute in payment order under the account lock. A refund drops only the
// returned months, including when another prepayment has already extended them.
export async function schedulePeriods(client: Transaction, account: string) {
  await client.query(
    `WITH RECURSIVE ordered AS (
    SELECT p.*,row_number() OVER(ORDER BY greatest(p.granted_at,paid_at),p.purchase_id) AS n FROM access_club_periods p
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
// Project both today's uninterrupted term (0) and each purchase option.
// Stop at the first gap. Scheduled gifts alone never activate membership.
const projected = [0, ...clubMonths].map((months) => `(${months})`).join();
const membership = `WITH RECURSIVE membership AS (
  SELECT count(*) FILTER(WHERE expires_at IS NULL AND starts_at<=access_term_now())>0 AS lifetime,
    count(*) FILTER(WHERE expires_at IS NULL)>0 AS "hasLifetimeGrant",
    max(expires_at) FILTER(WHERE starts_at<=access_term_now()) AS expires
  FROM access_purchase_rights WHERE account_id=$1 AND kind='club' AND revoked_at IS NULL
), terms AS (
  SELECT lifetime,expires,greatest(expires,(SELECT access_term_now())) AS base FROM membership
), gifts AS (
  SELECT p.paid_at,p.included_until,p.gift_days,row_number() OVER(ORDER BY greatest(p.granted_at,p.paid_at),p.purchase_id) AS n
  FROM access_club_periods p JOIN access_purchase_rights r ON r.purchase_id=p.purchase_id AND r.kind='club'
  WHERE p.account_id=$1 AND p.gift_days>0 AND r.revoked_at IS NULL AND r.starts_at>access_term_now()
), forecast(n,months,ending) AS (
  SELECT 0::bigint,m,CASE WHEN m=0 THEN expires ELSE base+make_interval(months=>m) END
  FROM terms CROSS JOIN (VALUES ${projected}) AS plans(m)
  UNION ALL
  SELECT g.n,f.months,greatest(f.ending,g.included_until)+g.gift_days*interval '24 hours'
  FROM forecast f JOIN gifts g ON g.n=f.n+1 AND g.paid_at<=f.ending
), endings AS (
  SELECT months,max(ending) AS ending FROM forecast GROUP BY months
), calendar AS (
  SELECT max(ending) FILTER(WHERE months=0) AS expires,jsonb_object_agg(months,ending) AS endings FROM endings
), quote AS (
  SELECT lifetime,"hasLifetimeGrant",lifetime OR coalesce(calendar.expires>(SELECT access_term_now()),false) AS active,calendar.* FROM calendar CROSS JOIN membership
)`;
export async function clubRights(account: string, client: Transaction = db) {
  const { rows } = await client.query<{
    expires: Date | null;
    previous: Date | null;
    active: boolean;
    lifetime: boolean;
    hasLifetimeGrant: boolean;
    /** When the club would end if this term were paid for now. */
    endings: Record<ClubMonths, string>;
    entries: { kind: "course" | "material"; id: string; archived: boolean }[];
  }>(
    `${membership} SELECT lifetime,"hasLifetimeGrant",active,CASE WHEN NOT lifetime AND expires>(SELECT access_term_now()) THEN expires END AS expires,expires AS previous,
    endings,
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
export async function clubIncludes(courses: string[], material: string | null) {
  const { rows } = await db.query<{ included: boolean }>(
    `SELECT EXISTS(SELECT FROM access_club_selection WHERE archived_at IS NULL
        AND (kind='course' AND target_id=ANY($1::uuid[]) OR kind='material' AND target_id=$2::uuid))
      OR EXISTS(SELECT FROM access_session_materials WHERE course_id IS NULL AND material_id=$2::uuid) AS included`,
    [courses, material],
  );
  return rows[0]!.included;
}
export async function changeSelection(
  kind: "course" | "material",
  id: string,
  action: "include" | "archive",
) {
  return changeSelections([{ kind, id }], action);
}

export async function clubTerm(
  client: { query: TransactionQuery },
  account: string,
  months: ClubMonths = 1,
) {
  await lockClub(client, account);
  const { rows } = await client.query<{
    active: boolean;
    expires: string | null;
    projected: Date;
    next_date: string;
    lifetime: boolean;
    hasLifetimeGrant: boolean;
  }>(
    `${membership} SELECT lifetime,"hasLifetimeGrant",active,expires::text,projected,(projected AT TIME ZONE 'UTC')::date::text AS next_date FROM quote
      CROSS JOIN LATERAL (SELECT (endings->>$2::text)::timestamptz AS projected) AS prediction`,
    [account, months],
  );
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

export async function activeClubAccounts(query: TransactionQuery) {
  const { rows } = await query<{
    account_id: string;
  }>(`SELECT DISTINCT account_id FROM access_purchase_rights
 WHERE kind='club' AND revoked_at IS NULL AND starts_at<=access_term_now()
 AND (expires_at IS NULL OR expires_at>access_term_now())`);
  return new Set(rows.map((r) => r.account_id));
}

/** Every place in the club anyone has ever had. `until` is null for a lifetime place, and a
 *  returned place ends when it was taken back. `purchase` is the order when the place was bought.
 *  A bought right keeps no start of its own: its period does. `since` is null when neither knows it. */
export async function clubTerms() {
  const { rows } = await db.query<{
    purchase: string;
    account: string;
    since: Date | null;
    until: Date | null;
    active: boolean;
  }>(
    `SELECT r.purchase_id AS purchase,r.account_id AS account,min(coalesce(p.paid_at,nullif(r.starts_at,'-infinity'))) AS since,
       nullif(max(least(coalesce(r.expires_at,'infinity'),coalesce(r.revoked_at,'infinity'))),'infinity') AS until,
       bool_or(r.revoked_at IS NULL AND (r.expires_at IS NULL OR r.expires_at>access_term_now())) AS active
     FROM access_purchase_rights r LEFT JOIN access_club_periods p USING(purchase_id,account_id)
     WHERE r.kind='club' AND r.starts_at<=access_term_now() GROUP BY r.purchase_id,r.account_id`,
  );
  return rows;
}
