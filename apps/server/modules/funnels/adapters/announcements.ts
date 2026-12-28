import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";
import { randomUUID } from "node:crypto";
import { messageDigest } from "./messages.js";
import { reachable } from "./reach.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
export type PublicationCourses = (materialId: string) => Promise<string[]>;
import { publishedLessonSummaries } from "../../materials/index.js";
import { lessonAccess, publicationContacts } from "../../access/index.js";
import { Pool, type PoolClient } from "pg";
import {
  announcementApproval,
  type AnnouncementCommand,
} from "../../../../../packages/contracts/announcements.js";
import { audiences, eligible, visibleAudience } from "./audience.js";
import {
  confirmedTelegramAccount,
  isAuthor,
  importedAccounts,
  linkedRecipients,
  withCurrentAccount,
} from "../../identity/index.js";
const db = guarded(new Pool(poolSettings(3)));

async function allowedAccounts(query: TransactionQuery, accounts: string[]) {
  const imported = await importedAccounts(query, accounts);
  const result = await query<{ account_id: string; enabled: boolean }>(
    "SELECT account_id,enabled FROM funnels.news_preference WHERE account_id=ANY($1::text[])",
    [accounts],
  );
  const settings = new Map(
    result.rows.map((row) => [row.account_id, row.enabled]),
  );
  return new Set(
    accounts.filter((id) => settings.get(id) ?? !imported.has(id)),
  );
}
async function acceptsNews(query: TransactionQuery, id: string) {
  return (await allowedAccounts(query, [id])).has(id);
}
export async function newsPreference(account: string, enabled?: boolean) {
  if (enabled !== undefined) {
    const current = await withCurrentAccount(account, (query) =>
      query(
        "INSERT INTO funnels.news_preference VALUES($1,$2) ON CONFLICT(account_id) DO UPDATE SET enabled=excluded.enabled",
        [account, enabled],
      ),
    );
    return current ? enabled : null;
  }
  return acceptsNews((s, p) => db.query(s, p), account);
}

export function newsBody(title: string, text: string, path?: string) {
  const link = path
    ? new URL(
        path,
        process.env.RECOVERY_PUBLIC_ORIGIN ||
          process.env.BETTER_AUTH_URL ||
          "http://localhost",
      ).href
    : "";
  return { text: [title, text, link].filter(Boolean).join("\n\n") };
}

function publicationBody(id: string, title: string, token?: string) {
  const path = "/lessons/" + id + (token ? "?delivery=" + token : "");
  return newsBody(title, "Материал опубликован.", path);
}

export async function newsAtDispatch(
  client: PoolClient,
  bot: string,
  chat: string,
  account: string | null,
  id: string,
  publicationCourses: PublicationCourses,
  queuedBody: { text: string },
) {
  const query: TransactionQuery = (sql, args) => client.query(sql, args);
  const currentAccount = await confirmedTelegramAccount(query, bot, chat);
  const { rows } = await query<{
    course_id: string | null;
    material_id: string | null;
    title: string;
    actor: string | null;
  }>(
    `SELECT course_id,material_id,command->>'title' AS title,r.actor
     FROM funnels.announcement a LEFT JOIN funnels.news_review r ON r.id=a.id AND r.bot=$2
      AND r.accepted_at IS NOT NULL AND r.summary=a.command->'approval'
     WHERE a.id=$1`,
    [id, bot],
  );
  const row = rows[0];
  if (
    !row ||
    (!row.material_id && (!row.actor || !(await isAuthor(row.actor, query))))
  )
    return null;
  // Re-read every changeable condition after acquisition. A contended claim
  // returns to the queue without starting transport or waiting on a writer.
  const gate = await query<{ admitted: boolean }>(
    `SELECT
    pg_try_advisory_xact_lock_shared(access_news_lock_key('catalogue','published'))
    AND ($1::text IS NULL OR pg_try_advisory_xact_lock_shared(access_news_lock_key('account',$1)))
    AND ($2::text IS NULL OR pg_try_advisory_xact_lock_shared(access_news_lock_key('material',$2))) AS admitted`,
    [currentAccount ?? null, row.material_id],
  );
  if (!gate.rows[0]?.admitted) return "busy";
  if (currentAccount && !(await acceptsNews(query, currentAccount)))
    return null;
  const confirmed = account === currentAccount ? account : null;
  if (!row.material_id)
    return confirmed && (await eligible(confirmed, row.course_id))
      ? queuedBody
      : null;
  const publication = (await publishedLessonSummaries([row.material_id]))[0];
  if (!publication) return null;
  const grant = (
    await publicationContacts(query, bot, row.material_id, chat)
  )[0];
  if (grant) return publicationBody(row.material_id, row.title, grant.token);
  if (!confirmed) return null;
  const allows = await materialReaders(publication, publicationCourses);
  return (await allows(confirmed))
    ? publicationBody(row.material_id, row.title)
    : null;
}

type Member = { account_id: string; telegram_id: string };

async function activeReaders(
  query: TransactionQuery,
  bot: string,
  course: string | null,
) {
  const linked = await linkedRecipients(query, bot);
  const accepted = await allowedAccounts(
    query,
    linked.map((r) => r.account_id),
  );
  const possible = await query<Member>(
    `
 SELECT r.account_id,r.telegram_id FROM unnest($2::text[], $3::text[]) r(account_id,telegram_id)
 WHERE NOT EXISTS (SELECT FROM funnels.contact c WHERE c.bot=$1 AND c.id=r.telegram_id AND NOT (${reachable}))
 ORDER BY r.account_id`,
    [bot, linked.map((r) => r.account_id), linked.map((r) => r.telegram_id)],
  );
  const readers: Member[] = [];
  for (const pair of possible.rows)
    if (
      accepted.has(pair.account_id) &&
      (await eligible(pair.account_id, course))
    )
      readers.push(pair);
  return readers;
}

async function applyAnnouncement(
  client: PoolClient,
  command: AnnouncementCommand,
  actor: string,
) {
  const bot = process.env.TELEGRAM_BOT_ID ?? "controlled";
  const { operationId: id, title, text, publish, notify, link } = command;
  const course =
    "courseId" in command.audience ? command.audience.courseId : null;
  const query: TransactionQuery = (s, p) => client.query(s, p);
  await query("SELECT pg_advisory_xact_lock(hashtextextended($1, 157))", [id]);
  const previous = await query<{ same: boolean }>(
    `
   SELECT a.command=$2::jsonb AND (NOT $3::boolean OR (r.actor=$4 AND r.bot=$5 AND r.accepted_at IS NOT NULL)) AS same
   FROM funnels.announcement a LEFT JOIN funnels.news_review r ON r.id=a.id WHERE a.id=$1`,
    [id, command, notify, actor, bot],
  );
  if (previous.rows[0]) return previous.rows[0].same ? { id } : null;
  const body = newsBody(
    title,
    text,
    publish ? "/courses/announcements/" + id : link,
  );
  let readers: Member[] = [];
  if (notify) {
    if (body.text.length > 4096 || !(await isAuthor(actor, query))) return null;
    readers = await activeReaders(query, bot, course);
    const request = [
      bot,
      id,
      course,
      title,
      text,
      link ?? null,
      publish,
      body.text,
    ];
    const digest = messageDigest(request);
    const audienceDigest = messageDigest(
      readers.map((r) => [r.account_id, r.telegram_id]),
    );
    if (command.action === "reviewAnnouncement") {
      const approval = announcementApproval.parse({
        token: randomUUID(),
        id,
        revision: 1,
        destination: course ?? "club",
        sendAt: null,
        audience: readers.length,
        digest,
        audienceDigest,
      });
      await query(
        `INSERT INTO funnels.news_review(id,bot,actor,summary,audience) VALUES($1,$2,$3,$4,$5)
         ON CONFLICT(id) DO UPDATE SET bot=excluded.bot,actor=excluded.actor,summary=excluded.summary,audience=excluded.audience`,
        [id, bot, actor, approval, JSON.stringify(readers)],
      );
      return { approval, body: body.text };
    }
    const proof = command.approval;
    if (!proof || !command.confirmed) return null;
    const match = await query<{ same: boolean }>(
      `
     SELECT summary=$4::jsonb AND audience=$5::jsonb AS same FROM funnels.news_review
     WHERE id=$1 AND actor=$2 AND bot=$3 AND accepted_at IS NULL AND summary->>'token'=$6 FOR UPDATE`,
      [id, actor, bot, proof, JSON.stringify(readers), proof.token],
    );
    if (!match.rows[0]) return null;
    if (
      !match.rows[0].same ||
      proof.digest !== digest ||
      proof.audienceDigest !== audienceDigest
    ) {
      await query("DELETE FROM funnels.news_review WHERE id=$1", [id]);
      return null;
    }
    await query(
      "UPDATE funnels.news_review SET accepted_at=clock_timestamp() WHERE id=$1",
      [id],
    );
  }
  await query(
    "INSERT INTO funnels.announcement(id,course_id,command,published) VALUES($1,$2,$3,$4)",
    [id, course, command, publish],
  );
  if (publish)
    await query("INSERT INTO funnels.pinned_announcement VALUES($1)", [id]);
  for (const { account_id, telegram_id } of readers)
    await enqueueNews(query, bot, id, telegram_id, account_id, body);
  return { id };
}

export async function saveAnnouncement(
  command: AnnouncementCommand,
  actor: string,
) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await applyAnnouncement(client, command, actor);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// Unpinning leaves the announcement at its own address, which a message may link to.
export async function pinAnnouncement(id: string, pinned: boolean) {
  const { rowCount } = await db.query(
    "SELECT FROM funnels.announcement WHERE id=$1 AND published",
    [id],
  );
  if (!rowCount) return false;
  await db.query(
    pinned
      ? "INSERT INTO funnels.pinned_announcement VALUES($1) ON CONFLICT DO NOTHING"
      : "DELETE FROM funnels.pinned_announcement WHERE id=$1",
    [id],
  );
  return true;
}

export async function newsFeed(
  account: { accountId: string; role: "author" | "buyer" } | null,
  id: string | null,
  query: string,
) {
  if (!account) return [];
  const { rows } = await db.query<{
    id: string;
    title: string;
    text: string;
    link: string | null;
    pinned: boolean;
    created_at: Date;
  }>(
    `SELECT id, command->>'title' AS title, command->>'text' AS text, command->>'link' AS link, created_at,
      EXISTS(SELECT FROM funnels.pinned_announcement p WHERE p.id=announcement.id) AS pinned
      FROM funnels.announcement WHERE published AND ${visibleAudience}
      AND ($3::uuid IS NULL OR id=$3) AND strpos(lower(concat_ws(' ',command->>'title',command->>'text')),lower($4))>0
      ORDER BY created_at DESC,id`,
    [account.role === "author", await audiences(account.accountId), id, query],
  );
  return rows.map(({ created_at, ...row }) => ({
    ...row,
    publishedAt: created_at.toISOString(),
  }));
}

async function materialReaders(
  publication: { id: string; open: boolean },
  publicationCourses: PublicationCourses,
) {
  const courses = await publicationCourses(publication.id);
  return async (accountId: string) =>
    (await lessonAccess({ accountId, role: "buyer" })).allows(
      "published",
      publication.open,
      courses,
      publication.id,
    );
}

export async function notifyMaterialReaders(
  query: TransactionQuery,
  publication: { id: string; version: number; title: string; open: boolean },
  publicationCourses: PublicationCourses,
) {
  const result = await query<{ id: string }>(
    `INSERT INTO funnels.announcement(id,material_id,material_version,command,published)
    VALUES(gen_random_uuid(),$1,$2,$3,false) ON CONFLICT(material_id,material_version) DO NOTHING RETURNING id`,
    [publication.id, publication.version, { title: publication.title }],
  );
  const operation = result.rows[0];
  if (!operation) return;
  const bot = process.env.TELEGRAM_BOT_ID ?? "controlled";
  const grants = new Map(
    (await publicationContacts(query, bot, publication.id)).map((g) => [
      g.recipient,
      g.token,
    ]),
  );
  const allows = await materialReaders(publication, publicationCourses);
  for (const { account_id, telegram_id } of await linkedRecipients(
    query,
    bot,
  )) {
    const token = grants.get(telegram_id);
    grants.delete(telegram_id);
    if (token || (await allows(account_id)))
      await enqueueNews(
        query,
        bot,
        operation.id,
        telegram_id,
        account_id,
        publicationBody(publication.id, publication.title, token),
      );
  }
  for (const [chat, token] of grants)
    await enqueueNews(
      query,
      bot,
      operation.id,
      chat,
      null,
      publicationBody(publication.id, publication.title, token),
    );
}

async function enqueueNews(
  query: TransactionQuery,
  bot: string,
  id: string,
  chat: string,
  account: string | null,
  body: { text: string },
) {
  if (account && !(await acceptsNews(query, account))) return;
  await query(
    "INSERT INTO funnels.contact(bot,id) VALUES($1,$2) ON CONFLICT DO NOTHING",
    [bot, chat],
  );
  await query(
    `INSERT INTO funnels.delivery(id,bot,contact_id,announcement_id,recipient_account,kind,body,due_at)
    SELECT gen_random_uuid(),$1,$2,$3,$4,'broadcast',$5,clock_timestamp() FROM funnels.contact
    WHERE bot=$1 AND id=$2 AND ${reachable}`,
    [bot, chat, id, account, body],
  );
}
