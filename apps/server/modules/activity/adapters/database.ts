import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
const db = new Pool({ allowExitOnIdle: true });

export async function recordVisit(
  type: "programme.opened" | "lesson.opened" | "offer.opened",
  objects: Record<string, string | null | { kind: "course"; id: string }[]>,
  clubCourses: string[] = [],
) {
  await db.query(
    `WITH visit AS (SELECT clock_timestamp() AS opened),
       starts AS (INSERT INTO activity.club_course_start(subject,course,started_at)
     SELECT $3::jsonb->>'account',course,opened FROM visit
       CROSS JOIN unnest($4::uuid[]) AS course
     ON CONFLICT(subject,course) DO UPDATE SET started_at=least(excluded.started_at,activity.club_course_start.started_at))
     SELECT activity.append($1,$2,$3,opened) FROM visit`,
    [type, randomUUID(), objects, clubCourses],
  );
}

export async function readEvents(
  after: string,
  limit: number | null,
  reader: { query: TransactionQuery } = db,
) {
  const { rows } = await reader.query<{
    cursor: string;
    id: string;
    type: string;
    occurredAt: Date;
    objects: Record<string, unknown>;
  }>(
    'SELECT cursor,id,kind AS type,occurred_at AS "occurredAt",objects FROM activity.event WHERE cursor>$1 ORDER BY cursor LIMIT $2',
    [after, limit],
  );
  return {
    events: rows.map(({ id, type, occurredAt, objects }) => ({
      id,
      type,
      version: 1,
      occurredAt,
      objects: [
        "purchase.confirmed",
        "payment.confirmed",
        "refund.confirmed",
      ].includes(type)
        ? { ...objects, timeBasis: "platformConfirmation" }
        : objects,
    })),
    nextCursor: rows.at(-1)?.cursor ?? after,
  };
}

export async function materialDeliveries(account: string) {
  // A file belongs to the linked cabinet at delivery, or to the first cabinet
  // that subsequently confirms the previously unbound recipient.
  const { rows } = await db.query<{
    delivery: string | null;
    source: string | null;
    received: Date;
  }>(
    `WITH links AS (
       SELECT cursor,kind,objects->>'contact' AS contact,objects->>'account' AS account
       FROM activity.event WHERE kind IN ('account.linked','account.link_observed','account.unlinked')
     ) SELECT e.objects->>'delivery' AS delivery,e.objects->>'source' AS source,e.occurred_at AS received FROM activity.event e
     LEFT JOIN LATERAL (SELECT kind,account FROM links WHERE contact=e.objects->>'contact'
        AND cursor<=e.cursor ORDER BY cursor DESC LIMIT 1) previous ON true
     LEFT JOIN LATERAL (SELECT account FROM links WHERE contact=e.objects->>'contact'
        AND cursor>e.cursor AND kind<>'account.unlinked' ORDER BY cursor LIMIT 1) following ON true
     WHERE e.kind='delivery.delivered' AND e.objects->>'kind'='material' AND e.objects ? 'entryUpdate'
       AND e.objects->>'contact' IN (SELECT contact FROM links WHERE account=$1)
       AND CASE WHEN previous.kind IN ('account.linked','account.link_observed') THEN previous.account ELSE following.account END=$1 ORDER BY e.occurred_at DESC,e.cursor DESC`,
    [account],
  );
  return rows;
}

export async function accountHistory(account: string) {
  return (
    await db.query<{ kind: string; at: string }>(
      `SELECT kind, occurred_at::text AS at
    FROM activity.event WHERE objects->>'account'=$1 ORDER BY cursor DESC LIMIT 100`,
      [account],
    )
  ).rows;
}

export async function recordViews(source: string, views: number) {
  await db.query("SELECT activity.append('video.views_recorded',$1,$2)", [
    randomUUID(),
    { source, views },
  ]);
}

// Keep club access and the journal on the same side of a concurrent refund.
export async function reportSnapshot(
  activeMembers: (query: TransactionQuery) => Promise<Set<string>>,
) {
  const client = await db.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const { events } = await readEvents("0", null, client);
    const members = await activeMembers(client.query.bind(client));
    await client.query("COMMIT");
    return { events, members };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
export async function hasOpened(
  account: string,
  kind: "lessonOpened" | "offerOpened",
  target: string,
) {
  const lesson = kind === "lessonOpened";
  const result = await db.query(
    `SELECT 1 FROM activity.event WHERE kind=$1 AND objects->>'account'=$2
 AND objects->>($3::text)=$4 LIMIT 1`,
    [
      lesson ? "lesson.opened" : "offer.opened",
      account,
      lesson ? "lesson" : "offer",
      target,
    ],
  );
  return result.rows.length > 0;
}
