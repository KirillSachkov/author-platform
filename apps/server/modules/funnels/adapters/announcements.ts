import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
export type PublicationCourses = (materialId: string) => Promise<string[]>;
import { publishedLessonSummaries } from "../../materials/index.js";
import { lessonAccess } from "../../access/index.js";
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

async function eligible(account: string, course: string | null) {
  const rights = await programmeRights(account);
  return course ? rights.grants.has(course) : Boolean(rights.club?.expires);
}

export async function canDeliverNews(
  client: PoolClient,
  bot: string,
  chat: string,
  account: string,
  id: string,
  publicationCourses: PublicationCourses,
) {
  if (
    (await confirmedTelegramAccount(
      (sql, args) => client.query(sql, args),
      bot,
      chat,
    )) !== account
  )
    return false;
  const { rows } = await client.query<{
    course_id: string | null;
    material_id: string | null;
  }>(
    "SELECT a.course_id,a.material_id FROM funnels.announcement a WHERE a.id=$1 AND NOT EXISTS (SELECT FROM funnels.news_preference WHERE account_id=$2 AND NOT enabled)",
    [id, account],
  );
  const row = rows[0];
  if (!row) return false;
  if (!row.material_id) return eligible(account, row.course_id);
  const publication = (await publishedLessonSummaries([row.material_id]))[0];
  if (!publication) return false;
  return (await materialReaders(publication, publicationCourses))(account);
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
      await enqueueNews(
        (sql, args) => client.query(sql, args),
        bot,
        command.operationId,
        command.title,
        command.text,
        path,
        (account) => eligible(account, course),
      );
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
  await enqueueNews(
    query,
    process.env.TELEGRAM_BOT_ID ?? "controlled",
    operation.id,
    publication.title,
    "Материал опубликован.",
    "/lessons/" + publication.id,
    await materialReaders(publication, publicationCourses),
  );
}

async function enqueueNews(
  query: TransactionQuery,
  bot: string,
  id: string,
  title: string,
  text: string,
  path: string | undefined,
  allows: (account: string) => Promise<boolean>,
) {
  const link = path
    ? new URL(
        path,
        process.env.RECOVERY_PUBLIC_ORIGIN ||
          process.env.BETTER_AUTH_URL ||
          "http://localhost",
      ).href
    : "";
  const body = { text: [title, text, link].filter(Boolean).join("\n\n") };
  for (const recipient of await linkedRecipients(query, bot)) {
    if (!(await allows(recipient.account_id))) continue;
    await query(
      "INSERT INTO funnels.contact(bot,id) VALUES($1,$2) ON CONFLICT DO NOTHING",
      [bot, recipient.telegram_id],
    );
    await query(
      `INSERT INTO funnels.delivery(id,bot,contact_id,announcement_id,recipient_account,kind,body,due_at)
      SELECT gen_random_uuid(),$1,$2,$3,$4,'broadcast',$5,clock_timestamp() FROM funnels.contact
      WHERE bot=$1 AND id=$2 AND unsubscribed_at IS NULL AND NOT EXISTS
      (SELECT FROM funnels.news_preference WHERE account_id=$4 AND NOT enabled)`,
      [bot, recipient.telegram_id, id, recipient.account_id, body],
    );
  }
}
