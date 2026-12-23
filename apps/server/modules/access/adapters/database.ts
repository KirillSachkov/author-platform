import { scenarioPool } from "../../../../../packages/runtime/scenario-pool.js";
import {
  clubRights,
  lockClub,
  registerPeriod,
  schedulePeriods,
} from "./club.js";
import { Pool, type PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import { clubId } from "../../../../../packages/contracts/club-id.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
const pool = new Pool({ allowExitOnIdle: true, ...scenarioPool() });
export async function activeCourseRights(
  account: string,
  db: Pick<PoolClient, "query"> = pool,
) {
  return (
    await db.query<{ course_id: string; lifetime: boolean }>(
      "SELECT course_id,expires_at IS NULL AS lifetime FROM access_course_grants WHERE account_id=$1 AND (expires_at IS NULL OR expires_at>(SELECT access_term_now())) UNION SELECT target_id,expires_at IS NULL FROM access_purchase_rights WHERE account_id=$1 AND kind='course' AND revoked_at IS NULL AND starts_at<=(SELECT access_term_now()) AND (expires_at IS NULL OR expires_at>(SELECT access_term_now()))",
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
  if (club && club.months !== null)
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
    FROM access_purchase_rights WHERE account_id=$1 AND kind='community' AND revoked_at IS NULL AND starts_at<=(SELECT access_term_now()) AND (expires_at IS NULL OR expires_at>(SELECT access_term_now())) GROUP BY target_id`,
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
     WHERE account_id=$1 AND kind='community' AND target_id=$2 AND revoked_at IS NULL AND starts_at<=(SELECT access_term_now())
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
      revoked_at IS NULL AND starts_at<=(SELECT access_term_now()) AND (expires_at IS NULL OR expires_at>(SELECT access_term_now())) AS active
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

type ManualParts =
  import("../../../../../packages/contracts/commerce.js").Part[];
export async function manualTerms(
  client: Pick<PoolClient, "query">,
  account: string,
  parts: ManualParts,
) {
  await lockClub(client, account);
  const terms = (
    await client.query<{
      id: string;
      expires: Date | null;
      scheduled: Date | null;
    }>(
      `
 WITH purchased AS (SELECT purchase_id AS id,expires_at AS expires,CASE WHEN starts_at>access_term_now() THEN starts_at END AS scheduled FROM access_purchase_rights r
 WHERE account_id=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>access_term_now())
 AND EXISTS (SELECT FROM jsonb_to_recordset($2) p(id uuid,kind text) WHERE p.kind=r.kind AND p.id=r.target_id)
 ORDER BY purchase_id,target_id FOR UPDATE),
 direct AS (SELECT 'course:'||course_id AS id,expires_at AS expires FROM access_course_grants
 WHERE account_id=$1 AND (expires_at IS NULL OR expires_at>access_term_now())
 AND EXISTS (SELECT FROM jsonb_to_recordset($2) p(id uuid,kind text) WHERE p.kind='course' AND p.id=course_id)
 ORDER BY course_id FOR SHARE)
 SELECT id::text,expires,scheduled FROM purchased
 UNION ALL SELECT id,expires,NULL FROM direct ORDER BY id,expires,scheduled`,
      [account, JSON.stringify(parts)],
    )
  ).rows;
  const courses = new Set(
    parts.filter((p) => p.kind === "course").map((p) => p.id.toLowerCase()),
  );
  if (courses.size) {
    const membership = await clubRights(account, client);
    for (const entry of membership.entries) {
      if (entry.kind === "course" && courses.has(entry.id))
        terms.push({
          id: "club:" + entry.id,
          expires: membership.expires,
          scheduled: null,
        });
    }
  }
  return terms.sort((a, b) => a.id.localeCompare(b.id));
}
export async function issueManual(
  client: Pick<PoolClient, "query">,
  account: string,
  basis: string,
  parts: ManualParts,
  start: string,
  days: number | null,
) {
  await client.query(
    `INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,starts_at,expires_at)
 SELECT $1,$2,kind,id,$3::timestamptz,$3::timestamptz+$4::int*interval '24 hours' FROM jsonb_to_recordset($5) AS p(kind text,id uuid)`,
    [basis, account, start, days, JSON.stringify(parts)],
  );
  if (days !== null && parts.some((p) => p.kind === "club")) {
    await client.query(
      `INSERT INTO access_club_periods(purchase_id,account_id,paid_at,months,included_until,gift_days,granted_at)
 SELECT $1,$2,$3,0,max(expires_at),$4,clock_timestamp() FROM access_purchase_rights
 WHERE account_id=$2 AND kind='club' AND cohort_cutover<=$3 AND revoked_at IS NULL AND expires_at>$3`,
      [basis, account, start, days],
    );
    await schedulePeriods(client, account);
  }
  return (
    await client.query<{ expires: Date | null }>(
      "SELECT expires_at AS expires FROM access_purchase_rights WHERE purchase_id=$1 LIMIT 1",
      [basis],
    )
  ).rows[0]!.expires;
}

export async function extendManual(
  client: Pick<PoolClient, "query">,
  account: string,
  basis: string,
  days: number,
) {
  const period = await client.query(
    "UPDATE access_club_periods SET gift_days=gift_days+$3 WHERE purchase_id=$1 AND account_id=$2",
    [basis, account, days],
  );
  if (period.rowCount) await schedulePeriods(client, account);
  else
    await client.query(
      "UPDATE access_purchase_rights SET expires_at=expires_at+$3::int*interval '24 hours' WHERE purchase_id=$1 AND account_id=$2 AND revoked_at IS NULL",
      [basis, account, days],
    );
  return (
    await client.query<{ expires: Date | null }>(
      "SELECT max(expires_at) AS expires FROM access_purchase_rights WHERE purchase_id=$1 AND account_id=$2",
      [basis, account],
    )
  ).rows[0]!.expires;
}

// A situation of the stand panel starts from the same rights at every choice.
export async function resetStandRights(
  account: string,
  grant?: {
    basis: string;
    parts: ManualParts;
    start: Date;
    days: number | null;
  },
) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await lockClub(client, account);
    await client.query("DELETE FROM access_club_periods WHERE account_id=$1", [
      account,
    ]);
    await client.query(
      "DELETE FROM access_purchase_rights WHERE account_id=$1",
      [account],
    );
    if (grant)
      await issueManual(
        client,
        account,
        grant.basis,
        grant.parts,
        grant.start.toISOString(),
        grant.days,
      );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// The local stand learner holds a lifetime manual grant for every published
// course and the club. Only missing parts are issued, so repeated switches
// keep earlier grants and progress.
export async function grantStandLearner(account: string, courses: string[]) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await lockClub(client, account);
    const held = new Set(
      (
        await client.query<{ key: string }>(
          `SELECT kind||':'||target_id AS key FROM access_purchase_rights
           WHERE account_id=$1 AND revoked_at IS NULL AND expires_at IS NULL
             AND starts_at<=access_term_now()`,
          [account],
        )
      ).rows.map((r) => r.key),
    );
    const title = "Локальный стенд";
    const wanted: ManualParts = [
      ...courses.map((id) => ({
        kind: "course" as const,
        id,
        title,
        days: null,
      })),
      { kind: "club", id: clubId, title, days: null, months: null },
    ];
    const parts = wanted.filter(
      (p) => !held.has(p.kind + ":" + p.id.toLowerCase()),
    );
    if (parts.length)
      await issueManual(
        client,
        account,
        randomUUID(),
        parts,
        new Date().toISOString(),
        null,
      );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
