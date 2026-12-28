import { Pool } from "pg";
import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import {
  historySubjects,
  historyOwners,
  withCurrentAccount,
} from "../../identity/index.js";
import { randomUUID } from "node:crypto";
export const db = guarded(new Pool(poolSettings(4)));

export async function recordVisit(
  type: "programme.opened" | "lesson.opened" | "offer.opened",
  objects: Record<string, string | null | { kind: "course"; id: string }[]>,
  clubCourses: string[] = [],
) {
  const record = (query: TransactionQuery) =>
    query(
      `WITH visit AS (SELECT clock_timestamp() AS opened),
       starts AS (INSERT INTO activity.club_course_start(subject,course,started_at)
     SELECT $3::jsonb->>'account',course,opened FROM visit
       CROSS JOIN unnest($4::uuid[]) AS course
     ON CONFLICT(subject,course) DO UPDATE SET started_at=least(excluded.started_at,activity.club_course_start.started_at))
     SELECT activity.append($1,$2,$3,opened) FROM visit`,
      [type, randomUUID(), objects, clubCourses],
    );
  if (typeof objects.account === "string")
    return withCurrentAccount(objects.account, record);
  await record(db.query.bind(db));
  return true;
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
    `WITH mine AS (
       SELECT DISTINCT objects->>'contact' AS contact FROM activity.event
       WHERE kind IN ('account.linked','account.link_observed','account.unlinked') AND objects->>'account'=ANY($1::text[])
     ), links AS (
       SELECT cursor,kind,objects->>'contact' AS contact,objects->>'account' AS account
       FROM activity.event WHERE kind IN ('account.linked','account.link_observed','account.unlinked')
         AND objects->>'contact' IN (SELECT contact FROM mine)
     ) SELECT e.objects->>'delivery' AS delivery,e.objects->>'source' AS source,e.occurred_at AS received FROM activity.event e
     LEFT JOIN LATERAL (SELECT kind,account FROM links WHERE contact=e.objects->>'contact'
        AND cursor<=e.cursor ORDER BY cursor DESC LIMIT 1) previous ON true
     LEFT JOIN LATERAL (SELECT account FROM links WHERE contact=e.objects->>'contact'
        AND cursor>e.cursor AND kind<>'account.unlinked' ORDER BY cursor LIMIT 1) following ON true
     WHERE e.kind='delivery.delivered' AND e.objects->>'kind'='material' AND e.objects ? 'entryUpdate'
       AND e.objects->>'contact' IN (SELECT contact FROM mine)
       AND CASE WHEN previous.kind IN ('account.linked','account.link_observed') THEN previous.account ELSE following.account END=ANY($1::text[]) ORDER BY e.occurred_at DESC,e.cursor DESC`,
    [await historySubjects(account)],
  );
  return rows;
}

export async function accountHistory(account: string) {
  return (
    await db.query<{ kind: string; at: string }>(
      `SELECT kind, occurred_at::text AS at
    FROM activity.event WHERE objects->>'account'=ANY($1::text[]) ORDER BY cursor DESC LIMIT 100`,
      [await historySubjects(account)],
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
    const query: TransactionQuery = client.query.bind(client);
    const members = await activeMembers(query);
    const owners = await historyOwners(query);
    await client.query("COMMIT");
    return { events, members, owners };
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
    `SELECT 1 FROM activity.event WHERE kind=$1 AND objects->>'account'=ANY($2::text[])
 AND objects->>($3::text)=$4 LIMIT 1`,
    [
      lesson ? "lesson.opened" : "offer.opened",
      await historySubjects(account),
      lesson ? "lesson" : "offer",
      target,
    ],
  );
  return result.rows.length > 0;
}

export async function combineCourseStarts(
  query: TransactionQuery,
  source: string,
  destination: string,
) {
  // The immutable event stream retains both original IDs. Archived access
  // depends on the earliest qualified opening, not on the last page view.
  await query(
    `WITH moved AS (DELETE FROM activity.club_course_start WHERE subject=$1 RETURNING course,started_at)
     INSERT INTO activity.club_course_start AS s(subject,course,started_at)
     SELECT $2,course,started_at FROM moved
     ON CONFLICT(subject,course) DO UPDATE SET started_at=least(s.started_at,excluded.started_at)`,
    [source, destination],
  );
}

export async function hasContact(
  query: TransactionQuery,
  bot: string,
  person: string,
) {
  const { rows } = await query(
    "SELECT id FROM activity.contact WHERE bot=$1 AND person=$2",
    [bot, person],
  );
  return rows.length > 0;
}

export async function startedPeople(query: TransactionQuery, bot: string) {
  const { rows } = await query<{ person: string }>(
    `SELECT DISTINCT c.person FROM activity.event e JOIN activity.contact c ON c.id::text=e.objects->>'contact'
     WHERE e.kind='bot.entered' AND c.bot=$1`,
    [bot],
  );
  return rows.map((r) => r.person);
}

export async function contactPeople(bot: string) {
  const { rows } = await db.query<{ person: string }>(
    "SELECT person FROM activity.contact WHERE bot=$1",
    [bot],
  );
  return rows.map((r) => r.person);
}
