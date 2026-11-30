import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
export type PublicationCourses = (materialId: string) => Promise<string[]>;
import { publishedLessonSummaries } from "../../materials/index.js";
import { lessonAccess, publicationContacts } from "../../access/index.js";
import { Pool, type PoolClient } from "pg";
import type { AnnouncementCommand } from "../../../../../packages/contracts/announcements.js";
import { programmeRights } from "../../access/index.js";
import {
  confirmedTelegramAccount,
  linkedRecipients,
} from "../../identity/index.js";
const db = new Pool({ allowExitOnIdle: true });

export async function newsPreference(account: string, enabled?: boolean) {
  if (enabled !== undefined)
    await db.query(
      "INSERT INTO funnels.news_preference VALUES($1,$2) ON CONFLICT(account_id) DO UPDATE SET enabled=excluded.enabled",
      [account, enabled],
    );
  return (
    (
      await db.query<{ enabled: boolean }>(
        "SELECT enabled FROM funnels.news_preference WHERE account_id=$1",
        [account],
      )
    ).rows[0]?.enabled ?? true
  );
}

export async function eligible(account: string, course: string | null) {
  const rights = await programmeRights(account);
  return course ? rights.grants.has(course) : Boolean(rights.club?.expires);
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
  }>(
    "SELECT course_id,material_id,command->>'title' AS title FROM funnels.announcement WHERE id=$1",
    [id],
  );
  const row = rows[0];
  if (!row) return null;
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
  if (
    currentAccount &&
    (
      await query(
        "SELECT 1 FROM funnels.news_preference WHERE account_id=$1 AND NOT enabled",
        [currentAccount],
      )
    ).rows.length
  )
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

export async function saveAnnouncement(command: AnnouncementCommand) {
  const client = await db.connect();
  const course =
    "courseId" in command.audience ? command.audience.courseId : null;
  try {
    await client.query("BEGIN");
    const inserted = await client.query(
      "INSERT INTO funnels.announcement(id,course_id,command,published) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
      [command.operationId, course, command, command.publish],
    );
    if (!inserted.rowCount) {
      const match = await client.query(
        "SELECT FROM funnels.announcement WHERE id=$1 AND command=$2",
        [command.operationId, command],
      );
      await client.query("COMMIT");
      return Boolean(match.rowCount);
    }
    if (command.notify) {
      const bot = process.env.TELEGRAM_BOT_ID ?? "controlled";
      const path = command.publish
        ? "/courses/announcements/" + command.operationId
        : command.link;
      const query: TransactionQuery = (sql, args) => client.query(sql, args);
      const body = newsBody(command.title, command.text, path);
      for (const { account_id, telegram_id } of await linkedRecipients(
        query,
        bot,
      )) {
        if (await eligible(account_id, course))
          await enqueueNews(
            query,
            bot,
            command.operationId,
            telegram_id,
            account_id,
            body,
          );
      }
    }
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function newsFeed(
  account: { accountId: string; role: "author" | "buyer" } | null,
  id: string | null,
  query: string,
) {
  if (!account) return [];
  const { grants, club } = await programmeRights(account.accountId);
  const { rows } = await db.query<{
    id: string;
    title: string;
    text: string;
    link: string | null;
    created_at: Date;
  }>(
    `SELECT id, command->>'title' AS title, command->>'text' AS text, command->>'link' AS link, created_at
      FROM funnels.announcement WHERE published AND ($1 OR course_id=ANY($2::uuid[]) OR (course_id IS NULL AND $3))
      AND ($4::uuid IS NULL OR id=$4) AND strpos(lower(concat_ws(' ',command->>'title',command->>'text')),lower($5))>0
      ORDER BY created_at DESC,id`,
    [account.role === "author", [...grants], Boolean(club?.expires), id, query],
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
  await query(
    "INSERT INTO funnels.contact(bot,id) VALUES($1,$2) ON CONFLICT DO NOTHING",
    [bot, chat],
  );
  await query(
    `INSERT INTO funnels.delivery(id,bot,contact_id,announcement_id,recipient_account,kind,body,due_at)
    SELECT gen_random_uuid(),$1,$2,$3,$4,'broadcast',$5,clock_timestamp() FROM funnels.contact
    WHERE bot=$1 AND id=$2 AND unsubscribed_at IS NULL AND NOT EXISTS
    (SELECT FROM funnels.news_preference WHERE account_id=$4 AND NOT enabled)`,
    [bot, chat, id, account, body],
  );
}
