import type { TelegramName } from "../../../../../packages/contracts/telegram-profile.js";
import type { FunnelDraft } from "../../../../../packages/contracts/funnels.js";
import { contactPeople, knownContact } from "../../activity/index.js";
import { pool as db } from "./database.js";

/** Keeps the name of a person this bot has met. Everyone in Telegram has a first name,
 *  except deleted accounts: then the last known name stays. */
export async function saveProfile(
  bot: string,
  id: string,
  name: TelegramName | null,
) {
  if (!(await knownContact(db.query.bind(db), bot, id))) return false;
  await db.query(
    name?.firstName
      ? `INSERT INTO funnels.profile(bot,id,first_name,last_name,username) VALUES($1,$2,$3,$4,$5)
         ON CONFLICT(bot,id) DO UPDATE SET first_name=excluded.first_name,last_name=excluded.last_name,
           username=excluded.username,checked_at=clock_timestamp()`
      : `INSERT INTO funnels.profile(bot,id) VALUES($1,$2)
         ON CONFLICT(bot,id) DO UPDATE SET checked_at=clock_timestamp()`,
    name?.firstName
      ? [bot, id, name.firstName, name.lastName, name.username]
      : [bot, id],
  );
  return true;
}
/** People whose name is unknown or older than a month, the unknown first. */
export async function unnamed(bot: string) {
  const { rows } = await db.query<{ id: string }>(
    `SELECT p.id FROM unnest($2::text[]) AS p(id)
     LEFT JOIN funnels.profile f ON f.bot=$1 AND f.id=p.id
     WHERE f.id IS NULL OR f.checked_at<clock_timestamp()-interval '30 days'
     ORDER BY f.checked_at NULLS FIRST,p.id LIMIT 50`,
    [bot, await contactPeople(bot)],
  );
  return rows.map((r) => r.id);
}

type AppSource = { tag: string; url: string };
/** The path tells the app apart: the site may move to another domain, its page may not. */
const appPath = (url: string) => new URL(url).pathname;
async function appSources() {
  const { rows } = await db.query<AppSource>(
    `SELECT s.tag,v.content#>>'{material,app,url}' AS url FROM funnels.source s
     JOIN funnels.version v ON v.id=s.version_id WHERE v.content->'material' ? 'app'`,
  );
  return rows;
}
export async function recordAppOpen(bot: string, person: string, app: string) {
  const tags = (await appSources())
    .filter((s) => appPath(s.url) === app)
    .map((s) => s.tag);
  if (!tags.length) return false;
  // Returning within half an hour is one visit. A repeated request adds nothing.
  await db.query(
    `INSERT INTO funnels.app_open AS o(bot,contact_id,app,source_tag)
     SELECT c.bot,c.id,$3,(SELECT source_tag FROM funnels.event e WHERE e.bot=c.bot AND e.contact_id=c.id
       AND e.action='entry' AND e.source_tag=ANY($4::text[]) ORDER BY e.occurred_at DESC,e.update_id DESC LIMIT 1)
     FROM funnels.contact c WHERE c.bot=$1 AND c.id=$2
     ON CONFLICT(bot,contact_id,app) DO UPDATE SET visits=o.visits+1,last_at=clock_timestamp(),
       source_tag=coalesce(excluded.source_tag,o.source_tag)
     WHERE o.last_at<clock_timestamp()-interval '30 minutes'`,
    [bot, person, app, tags],
  );
  return true;
}

/** Everything the bot itself knows about its people and funnels, for the author's reports. */
export async function funnelPeople(bot: string) {
  const [contacts, profiles, received, opens, sources, attention] =
    await Promise.all([
      db.query<{ id: string; subscribed: Date | null; left: Date | null }>(
        `SELECT id,subscribed_at AS subscribed,CASE WHEN subscribed_at IS NULL THEN unsubscribed_at END AS "left"
         FROM funnels.contact WHERE bot=$1`,
        [bot],
      ),
      db.query<{
        id: string;
        firstName: string | null;
        lastName: string | null;
        username: string | null;
      }>(
        `SELECT id,first_name AS "firstName",last_name AS "lastName",username FROM funnels.profile
         WHERE bot=$1 AND coalesce(first_name,last_name,username) IS NOT NULL`,
        [bot],
      ),
      db.query<{ id: string; source: string; at: Date }>(
        `SELECT e.contact_id AS id,e.source_tag AS source,min(d.settled_at) AS at FROM funnels.event e
         JOIN funnels.delivery d ON d.bot=e.bot AND d.entry_update_id=e.update_id AND d.kind='material' AND d.state='delivered'
         WHERE e.bot=$1 AND e.action='entry' AND e.source_tag IS NOT NULL GROUP BY 1,2`,
        [bot],
      ),
      db.query<{ id: string; app: string; first: Date; last: Date }>(
        'SELECT contact_id AS id,app,first_at AS first,last_at AS "last" FROM funnels.app_open WHERE bot=$1',
        [bot],
      ),
      db.query<{ source: string; stopped: boolean; content: FunnelDraft }>(
        `SELECT s.tag AS source,v.stopped_at IS NOT NULL AS stopped,v.content FROM funnels.source s
         JOIN funnels.version v ON v.id=s.version_id ORDER BY s.tag`,
      ),
      db.query<{ rejected: number; unknown: number; waiting: number }>(
        `SELECT count(*) FILTER(WHERE state='rejected' AND settled_at>now()-interval '7 days')::int AS rejected,
           count(*) FILTER(WHERE state='unknown' AND due_at>now()-interval '7 days')::int AS unknown,
           count(*) FILTER(WHERE state='pending' AND kind='material' AND due_at<now()-interval '10 minutes')::int AS waiting
         FROM funnels.delivery WHERE bot=$1`,
        [bot],
      ),
    ]);
  return {
    contacts: contacts.rows,
    profiles: profiles.rows,
    received: received.rows,
    opens: opens.rows,
    sources: sources.rows.map(({ source, stopped, content }) => ({
      source,
      stopped,
      content,
      app: "app" in content.material ? appPath(content.material.app.url) : null,
    })),
    deliveries: attention.rows[0]!,
  };
}
