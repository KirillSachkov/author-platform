import { lockClub, registerPeriod, schedulePeriods } from "./club.js";
import { Pool, type PoolClient } from "pg";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
const pool = new Pool({ allowExitOnIdle: true });
export async function activeCourseRights(
  account: string,
  db: Pick<PoolClient, "query"> = pool,
) {
  return (
    await db.query<{ course_id: string; lifetime: boolean }>(
      "SELECT course_id,expires_at IS NULL AS lifetime FROM access_course_grants WHERE account_id=$1 AND (expires_at IS NULL OR expires_at>(SELECT access_term_now())) UNION SELECT target_id,expires_at IS NULL FROM access_purchase_rights WHERE account_id=$1 AND kind='course' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>(SELECT access_term_now()))",
      [account],
    )
  ).rows;
}
export async function activeCourses(
  account: string,
  db: Pick<PoolClient, "query"> = pool,
) {
  return [
    ...new Set((await activeCourseRights(account, db)).map((r) => r.course_id)),
  ];
}

export async function setPurchaseRevocation(
  client: Pick<PoolClient, "query">,
  purchase: string,
  revoked: boolean,
) {
  const rights = (
    await client.query<{ account_id: string; club: boolean }>(
      "SELECT account_id,bool_or(kind='club') AS club FROM access_purchase_rights WHERE purchase_id=$1 AND kind IN ('club','community') GROUP BY account_id",
      [purchase],
    )
  ).rows[0];
  if (rights) await lockClub(client, rights.account_id);
  await client.query(
    "UPDATE access_purchase_rights SET revoked_at=CASE WHEN $2 THEN now() ELSE NULL END WHERE purchase_id=$1",
    [purchase, revoked],
  );
  if (rights?.club) await schedulePeriods(client, rights.account_id);
}

export async function grantPurchase(
  purchase: string,
  account: string,
  paidAt: string,
  parts: import("../../../../../packages/contracts/commerce.js").Part[],
  client: Pick<PoolClient, "query">,
) {
  const club = parts.find((p) => p.kind === "club");
  if (club || parts.some((part) => part.kind === "community"))
    await lockClub(client, account);
  await client.query(
    `INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at)
  SELECT $1,$2,kind,id, $3::timestamptz + days * interval '24 hours'
  FROM jsonb_to_recordset($4) AS p(kind text,id uuid,days integer)
  ON CONFLICT DO NOTHING`,
    [purchase, account, paidAt, JSON.stringify(parts)],
  );
  if (club)
    await registerPeriod(client, purchase, account, paidAt, club.months);
}

export async function communityRights(
  account: string,
  db: Pick<PoolClient, "query"> = pool,
) {
  const result = await db.query<{
    target_id: string;
    expires: number | null;
  }>(
    `
    SELECT target_id, CASE WHEN count(expires_at)=count(*) THEN floor(extract(epoch from max(expires_at)))::float8 END AS expires
    FROM access_purchase_rights WHERE account_id=$1 AND kind='community' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>(SELECT access_term_now())) GROUP BY target_id`,
    [account],
  );
  return new Map(result.rows.map((row) => [row.target_id, row.expires]));
}

// A historical bundle places the chat on its course page. Admission always
// uses communityRights, including active grants from a different purchase.
export async function purchasedCommunities(account: string, course: string) {
  const result = await pool.query<{ target_id: string }>(
    `SELECT DISTINCT chat.target_id FROM access_purchase_rights chat
    JOIN access_purchase_rights course ON course.purchase_id=chat.purchase_id AND course.account_id=chat.account_id
    WHERE chat.account_id=$1 AND chat.kind='community' AND course.kind='course' AND course.target_id=$2`,
    [account, course],
  );
  return new Set(result.rows.map((r) => r.target_id));
}

export async function lockedCommunityExpiry(
  query: TransactionQuery,
  account: string,
  target: string,
) {
  await lockClub({ query }, account);
  const { rows } = await query<{ expires: number | null }>(
    `SELECT floor(extract(epoch FROM expires_at))::float8 AS expires FROM access_purchase_rights
     WHERE account_id=$1 AND kind='community' AND target_id=$2 AND revoked_at IS NULL
       AND (expires_at IS NULL OR expires_at>(SELECT access_term_now())) FOR SHARE`,
    [account, target],
  );
  if (!rows.length) return undefined;
  return Math.max(...rows.map((row) => row.expires ?? Infinity));
}

export async function courseAndPurchaseRights(account: string) {
  return (
    await pool.query<{
      id: string;
      source: "direct" | "purchase" | "migration";
      label: string | null;
      revoked: boolean;
      kind: string;
      target: string;
      expires: string | null;
      active: boolean;
    }>(
      `SELECT purchase_id AS id,CASE WHEN migration_title IS NULL THEN 'purchase' ELSE 'migration' END AS source,migration_title AS label, revoked_at IS NOT NULL AS revoked,kind,target_id AS target,expires_at::text AS expires,
      revoked_at IS NULL AND (expires_at IS NULL OR expires_at>(SELECT access_term_now())) AS active
      FROM access_purchase_rights WHERE account_id=$1
      UNION ALL SELECT course_id,'direct',NULL,false,'course',course_id,expires_at::text,(expires_at IS NULL OR expires_at>(SELECT access_term_now()))
      FROM access_course_grants WHERE account_id=$1 ORDER BY id,source,kind,target`,
      [account],
    )
  ).rows;
}

export async function sessionMaterials(courses: string[], club: boolean) {
  return (
    await pool.query<{ material_id: string }>(
      "SELECT DISTINCT material_id FROM access_session_materials WHERE course_id=ANY($1::uuid[]) OR (course_id IS NULL AND $2)",
      [courses, club],
    )
  ).rows;
}
export async function saveSessionMaterials(
  query: TransactionQuery,
  event: string,
  course: string | null,
  materials: string[],
) {
  await query("DELETE FROM access_session_materials WHERE event_id=$1", [
    event,
  ]);
  await query(
    "INSERT INTO access_session_materials(event_id,course_id,material_id) SELECT $1,$2,unnest($3::uuid[])",
    [event, course, materials],
  );
}
