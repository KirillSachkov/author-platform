import type { PoolClient } from "pg";
import { issuedPublications, openedLinks } from "../../access/index.js";
export type Topics = (ids: string[]) => Promise<Map<string, string>>;
import { reachableSubjects } from "../../commerce/index.js";
import {
  confirmedTelegramAccount,
  linkedRecipients,
} from "../../identity/index.js";
import { eligible } from "./audience.js";
import type { MessageDraft } from "../../../../../packages/contracts/communications.js";

export async function matching(
  publicationTopics: Topics,
  db: PoolClient,
  bot: string,
  target: MessageDraft["target"],
  contacts: string[],
) {
  if (target.kind === "channel") return contacts;
  const { source, publicationId, topic, excludeClub, waitlist } = target;
  if (publicationId || topic) {
    const rows = await issuedPublications(bot, source, publicationId);
    const topics = topic
      ? await publicationTopics([...new Set(rows.map((r) => r.material_id))])
      : null;
    const ids = new Set(
      rows
        .filter((r) => !topic || topics?.get(r.material_id) === topic)
        .map((r) => r.recipient),
    );
    contacts = contacts.filter((id) => ids.has(id));
  } else if (source) {
    const rows = await db.query<{ contact_id: string }>(
      "SELECT DISTINCT contact_id FROM funnels.event WHERE bot=$1 AND action='entry' AND source_tag=$2",
      [bot, source],
    );
    const ids = new Set(rows.rows.map((r) => r.contact_id));
    contacts = contacts.filter((id) => ids.has(id));
  }
  if (waitlist && contacts.length) {
    const accounts = new Map(
      (await linkedRecipients((q, p) => db.query(q, p), bot)).map((r) => [
        r.telegram_id,
        r.account_id,
      ]),
    );
    const waiting = await reachableSubjects(db);
    contacts = contacts.filter((id) =>
      waiting.has(accounts.get(id) ?? "bot:" + id),
    );
  }
  if (!excludeClub) return contacts;
  const result: string[] = [];
  for (const id of contacts) {
    const account = await confirmedTelegramAccount(
      (q, p) => db.query(q, p),
      bot,
      id,
    );
    if (account && !(await eligible(account, null))) result.push(id);
  }
  return result;
}

export async function sourceReport(
  db: PoolClient,
  bot: string,
  statistics = false,
) {
  const opens = await openedLinks(bot);
  const result = await db.query<{
    source: string;
    versionId: string;
    title: string;
    entries: number;
    received: number;
    lastEntry: Date | null;
    starts: number;
    fresh: number;
    delivered: number;
    subscriptions: number;
    stops: number;
  }>(
    `
 WITH touches AS (
 SELECT *,row_number() OVER(PARTITION BY contact_id ORDER BY occurred_at,update_id) AS n
 FROM funnels.event WHERE bot=$1 AND action='entry' AND source_tag IS NOT NULL
 ), totals AS (
 SELECT source_tag,count(*)::int AS entries,max(occurred_at) AS latest,count(distinct contact_id)::int AS starts,count(*) FILTER(WHERE n=1)::int AS fresh
 FROM touches GROUP BY source_tag
 ), receipts AS (
 SELECT source_tag,count(distinct t.contact_id)::int AS received,count(*)::int AS delivered FROM touches t JOIN funnels.delivery d ON d.bot=t.bot AND d.entry_update_id=t.update_id
 WHERE d.kind='material' AND d.state='delivered' GROUP BY source_tag
 ), preferences AS (
 SELECT source_tag,count(distinct contact_id) FILTER(WHERE preference_revision IS NOT NULL AND action<>'unsubscribe')::int AS subscriptions,
 count(distinct contact_id) FILTER(WHERE action='unsubscribe')::int AS stops
 FROM funnels.event WHERE bot=$1 GROUP BY source_tag
 )
 SELECT v.content->>'title' AS title,coalesce(entries,0) AS entries,coalesce(received,0) AS received,latest AS "lastEntry",s.tag AS source,s.version_id AS "versionId",coalesce(starts,0) AS starts,coalesce(fresh,0) AS fresh,
 coalesce(delivered,0) AS delivered,coalesce(subscriptions,0) AS subscriptions,coalesce(stops,0) AS stops
 FROM funnels.source s JOIN funnels.version v ON v.id=s.version_id LEFT JOIN totals a ON a.source_tag=s.tag LEFT JOIN receipts r ON r.source_tag=s.tag LEFT JOIN preferences p ON p.source_tag=s.tag ORDER BY tag`,
    [bot],
  );
  return result.rows.map(({ entries, title, lastEntry, received, ...row }) => ({
    ...(statistics ? { entries, title, lastEntry, received } : {}),
    ...row,
    opened: opens.get(row.source) ?? 0,
    returning: row.starts - row.fresh,
  }));
}
