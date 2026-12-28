import { historyOwners } from "../../identity/index.js";
import { db } from "./database.js";

export async function botEntries(bot: string) {
  const [entries, activity] = await Promise.all([
    db.query<{
      person: string;
      contact: string;
      source: string | null;
      first: Date;
      last: Date;
      entries: number;
    }>(
      `SELECT c.person,c.id AS contact,e.objects->>'source' AS source,
         min(e.occurred_at) AS first,max(e.occurred_at) AS "last",count(*)::int AS entries
       FROM activity.event e JOIN activity.contact c ON c.id::text=e.objects->>'contact'
       WHERE e.kind='bot.entered' AND c.bot=$1 GROUP BY 1,2,3`,
      [bot],
    ),
    db.query<{ contact: string; last: Date }>(
      `SELECT objects->>'contact' AS contact,max(occurred_at) AS "last" FROM activity.event
       WHERE kind IN ('bot.entered','bot.chosen','bot.subscribed','bot.unsubscribed','app.opened') GROUP BY 1`,
    ),
  ]);
  return {
    entries: entries.rows,
    active: new Map(activity.rows.map((r) => [r.contact, r.last])),
  };
}

// The journal keeps the account a person had at that time. Combined accounts count once.
const visits = `WITH visits AS (
  SELECT coalesce(o.owner,e.objects->>'account') AS account,e.occurred_at,e.objects,e.kind
  FROM activity.event e LEFT JOIN unnest($1::text[],$2::text[]) AS o(former,owner) ON o.former=e.objects->>'account'
  WHERE e.kind IN ('lesson.opened','programme.opened','offer.opened') AND e.objects ? 'account'
), others AS (SELECT * FROM visits WHERE $3::text IS NULL OR account<>$3)`;
const moscowDay =
  "to_char(occurred_at AT TIME ZONE 'Europe/Moscow','YYYY-MM-DD')";
export async function siteVisits(author: string | null) {
  const owners = await historyOwners(db.query.bind(db));
  const subjects = [[...owners.keys()], [...owners.values()], author];
  const readers = (target: "course" | "lesson") =>
    db.query<{ id: string; people: number }>(
      `${visits} SELECT objects->>'${target}' AS id,count(DISTINCT account)::int AS people FROM others
       WHERE objects ? '${target}' GROUP BY 1`,
      subjects,
    );
  const [days, last, courses, lessons, views] = await Promise.all([
    db.query<{ day: string; people: number }>(
      `${visits} SELECT ${moscowDay} AS day,count(DISTINCT account)::int AS people FROM others
       WHERE occurred_at>now()-interval '31 days' GROUP BY 1`,
      subjects,
    ),
    db.query<{ account: string; last: Date; learned: boolean }>(
      `${visits} SELECT account,max(occurred_at) AS "last",bool_or(kind='lesson.opened') AS learned FROM visits GROUP BY 1`,
      subjects,
    ),
    readers("course"),
    readers("lesson"),
    db.query<{ source: string; views: number }>(
      `SELECT DISTINCT ON (objects->>'source') objects->>'source' AS source,(objects->>'views')::int AS views
       FROM activity.event WHERE kind='video.views_recorded' ORDER BY objects->>'source',cursor DESC`,
    ),
  ]);
  return {
    days: days.rows,
    last: new Map(last.rows.map((r) => [r.account, r.last])),
    learned: new Set(last.rows.flatMap((r) => (r.learned ? [r.account] : []))),
    courses: courses.rows,
    lessons: lessons.rows,
    views: new Map(views.rows.map((r) => [r.source, r.views])),
  };
}

/** The steps of one person: how they came and what they did lately. `skipped` steps stand between.
 *  Copies of older facts and the bot's own messages are left out. */
export async function personHistory(
  contact: string | null,
  accounts: string[],
) {
  const { rows } = await db.query<{
    kind: string;
    at: Date;
    source: string | null;
    lesson: string | null;
    course: string | null;
    material: boolean;
    skipped: number;
  }>(
    `WITH steps AS (SELECT cursor,kind,occurred_at AS at,coalesce(objects->>'source',objects->>'linkSource') AS source,
       objects->>'lesson' AS lesson,objects->>'course' AS course,coalesce(objects->>'kind'='material',false) AS material
     FROM activity.event WHERE (objects->>'contact'=$1 OR objects->>'account'=ANY($2::text[]))
       AND kind NOT IN ('account.link_observed','access.issued_observed')
       AND (kind NOT LIKE 'delivery.%' OR kind='delivery.delivered' AND objects->>'kind'='material')
    ), placed AS (SELECT *,row_number() OVER(ORDER BY at DESC,cursor DESC) AS n,count(*) OVER() AS total FROM steps)
     SELECT kind,at,source,lesson,course,material,CASE WHEN n=50 THEN greatest(total-60,0) ELSE 0 END::int AS skipped
     FROM placed WHERE n<=50 OR n>total-10 ORDER BY n`,
    [contact, accounts],
  );
  return rows;
}
