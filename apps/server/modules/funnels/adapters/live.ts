import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";
import { Pool, type PoolClient } from "pg";
import type {
  LiveCommand,
  LiveItem,
} from "../../../../../packages/contracts/live.js";
import { liveFeed } from "../../../../../packages/contracts/live.js";
import { grantSessionMaterials } from "../../access/index.js";
import {
  linkedRecipients,
  importedAccounts,
  withCurrentAccount,
  lockCurrentAccount,
  confirmedTelegramAccount,
} from "../../identity/index.js";
import { audiences, eligible, visibleAudience } from "./audience.js";
import { newsBody } from "./announcements.js";
import { reachable } from "./reach.js";

const db = guarded(new Pool(poolSettings(4)));
type Actor = { accountId: string; role: "buyer" | "author" };
type Notice = "announce" | "start" | "reminder";
const botId = () => process.env.TELEGRAM_BOT_ID ?? "controlled";
async function withEvent<T>(
  id: string,
  run: (client: PoolClient) => Promise<T>,
) {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    await c.query(
      "SELECT pg_advisory_xact_lock(access_news_lock_key('live',$1))",
      [id],
    );
    const result = await run(c);
    await c.query("COMMIT");
    return result;
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  } finally {
    c.release();
  }
}

export async function sessions(
  actor: Actor,
  id: string | null = null,
  client: Pick<PoolClient, "query"> = db,
) {
  const rows = await client.query<Omit<LiveItem, "at"> & { at: Date }>(
    `SELECT e.id,e.course_id AS "courseId",e.title,e.scheduled_at AS at,e.link,e.version,e.announced,e.started,e.materials,
    EXISTS(SELECT FROM funnels.live_reminder WHERE event_id=e.id AND account_id=$3) AS remind
    FROM funnels.live_session e WHERE ${visibleAudience}
      AND ($4::uuid IS NULL OR e.id=$4) ORDER BY scheduled_at,id`,
    [
      actor.role === "author",
      await audiences(actor.accountId),
      actor.accountId,
      id,
    ],
  );
  return liveFeed.parse({
    items: rows.rows.map((r) => ({ ...r, at: r.at.toISOString() })),
  });
}

export async function preference(
  account: string,
  category: "announcements" | "reminders",
  enabled?: boolean,
  client: Pick<PoolClient, "query"> = db,
) {
  if (enabled !== undefined) {
    const current = await withCurrentAccount(account, (query) =>
      query(
        "INSERT INTO funnels.live_preference VALUES($1,$2,$3) ON CONFLICT(account_id,category) DO UPDATE SET enabled=excluded.enabled",
        [account, category, enabled],
      ),
    );
    return current ? enabled : null;
  }
  return (
    (
      await client.query<{ enabled: boolean }>(
        "SELECT enabled FROM funnels.live_preference WHERE account_id=$1 AND category=$2",
        [account, category],
      )
    ).rows[0]?.enabled ??
    (category === "reminders" ||
      !(await importedAccounts((s, p) => client.query(s, p), [account])).has(
        account,
      ))
  );
}

export async function reminder(actor: Actor, id: string, enabled: boolean) {
  return withEvent(id, async (c) => {
    if (!(await lockCurrentAccount(c.query.bind(c), actor.accountId)))
      return false;
    const e = (await sessions(actor, id, c)).items[0];
    if (!e || e.started || Date.parse(e.at) <= Date.now()) return false;
    if (enabled)
      await c.query(
        "INSERT INTO funnels.live_reminder VALUES($1,$2) ON CONFLICT DO NOTHING",
        [id, actor.accountId],
      );
    else
      await c.query(
        "DELETE FROM funnels.live_reminder WHERE event_id=$1 AND account_id=$2",
        [id, actor.accountId],
      );
    return true;
  });
}

function message(id: string, title: string, notice: Notice, at: Date) {
  const time = new Intl.DateTimeFormat("ru", {
    timeZone: "Europe/Moscow",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  }).format(at);
  return newsBody(
    title,
    notice === "start"
      ? "Эфир начался."
      : (notice === "announce" ? "Анонс эфира. " : "Напоминание об эфире. ") +
          time +
          " МСК.",
    "/courses/live/" + id,
  );
}

async function enqueue(
  c: PoolClient,
  bot: string,
  event: string,
  notice: Notice,
  account: string,
  chat: string,
  body: { text: string },
) {
  if (
    notice !== "reminder" &&
    !(await preference(account, "announcements", undefined, c))
  )
    return;
  await c.query(
    "INSERT INTO funnels.contact(bot,id) VALUES($1,$2) ON CONFLICT DO NOTHING",
    [bot, chat],
  );
  await c.query(
    `INSERT INTO funnels.delivery(id,bot,contact_id,event_id,event_notice,recipient_account,kind,body,due_at)
    SELECT gen_random_uuid(),$1,$2,$3,$4,$5,'broadcast',$6,clock_timestamp() FROM funnels.contact WHERE bot=$1 AND id=$2 AND ${reachable}
    AND NOT EXISTS (SELECT FROM funnels.live_preference WHERE account_id=$5 AND category=CASE WHEN $4='reminder' THEN 'reminders' ELSE 'announcements' END AND NOT enabled)
    ON CONFLICT DO NOTHING`,
    [bot, chat, event, notice, account, body],
  );
}

export async function edit(actor: Actor, cmd: LiveCommand) {
  if (cmd.action === "list") return sessions(actor);
  return withEvent(cmd.id, async (c) => {
    if (cmd.action === "schedule") {
      const inserted = await c.query(
        "INSERT INTO funnels.live_session(id,course_id,title,scheduled_at,link) SELECT $1,$2,$3,$4,$5 WHERE $4::timestamptz>now() ON CONFLICT DO NOTHING",
        [
          cmd.id,
          "courseId" in cmd.audience ? cmd.audience.courseId : null,
          cmd.title,
          cmd.at,
          cmd.link,
        ],
      );
      if (!inserted.rowCount) return null;
    } else {
      const e = (await sessions(actor, cmd.id, c)).items[0];
      if (!e || e.version !== cmd.version) return null;
      if (cmd.action === "record") {
        if (!e.started) return null;
        await grantSessionMaterials(
          (s, p) => c.query(s, p),
          e.id,
          e.courseId,
          cmd.materials,
        );
        await c.query(
          "UPDATE funnels.live_session SET materials=$2,version=version+1 WHERE id=$1",
          [e.id, cmd.materials],
        );
      } else if (cmd.action === "reschedule") {
        if (e.started || Date.parse(cmd.at) <= Date.now()) return null;
        await c.query(
          "UPDATE funnels.live_session SET title=$2,scheduled_at=$3,link=$4,version=version+1 WHERE id=$1",
          [e.id, cmd.title, cmd.at, cmd.link],
        );
        await c.query(
          "UPDATE funnels.delivery SET due_at=$2::timestamptz-interval '1 hour' WHERE event_id=$1 AND event_notice='reminder' AND state='pending'",
          [e.id, cmd.at],
        );
      } else {
        if (e.started || (cmd.action === "announce" && e.announced))
          return null;
        const start = cmd.action === "start";
        await c.query(
          "UPDATE funnels.live_session SET started=started OR $2,announced=announced OR NOT $2,version=version+1 WHERE id=$1",
          [e.id, start],
        );
        const path = "/courses/live/" + e.id;
        await c.query(
          "INSERT INTO funnels.announcement(id,course_id,command,published) VALUES(gen_random_uuid(),$1,$2,true)",
          [
            e.courseId,
            {
              title: e.title,
              text: start
                ? "Эфир начался."
                : "Эфир запланирован. Время и ссылка в расписании.",
              link: path,
            },
          ],
        );
        if (cmd.notify) {
          const bot = botId();
          for (const { account_id, telegram_id } of await linkedRecipients(
            (s, p) => c.query(s, p),
            bot,
          )) {
            if (await eligible(account_id, e.courseId))
              await enqueue(
                c,
                bot,
                e.id,
                cmd.action,
                account_id,
                telegram_id,
                message(e.id, e.title, cmd.action, new Date(e.at)),
              );
          }
        }
      }
    }
    return cmd.id;
  }).then((id) => (id ? sessions(actor, id) : null));
}

export async function dueReminders(c: PoolClient, bot: string) {
  const due = await c.query<{
    id: string;
    account_id: string;
    course_id: string | null;
    title: string;
    scheduled_at: Date;
  }>(`SELECT e.id,e.course_id,r.account_id,e.title,e.scheduled_at FROM funnels.live_session e JOIN funnels.live_reminder r ON e.id=r.event_id
    WHERE NOT e.started AND e.scheduled_at>now() AND e.scheduled_at<=now()+interval '1 hour' AND NOT EXISTS (SELECT FROM funnels.live_preference p WHERE p.account_id=r.account_id AND p.category='reminders' AND NOT p.enabled) AND NOT EXISTS
    (SELECT FROM funnels.delivery d WHERE event_id=e.id AND event_notice='reminder' AND recipient_account=r.account_id AND state<>'suppressed')`);
  if (!due.rowCount) return;
  const recipients = new Map(
    (await linkedRecipients((s, p) => c.query(s, p), bot)).map((r) => [
      r.account_id,
      r.telegram_id,
    ]),
  );
  for (const row of due.rows) {
    const chat = recipients.get(row.account_id);
    if (chat && (await eligible(row.account_id, row.course_id)))
      await enqueue(
        c,
        bot,
        row.id,
        "reminder",
        row.account_id,
        chat,
        message(row.id, row.title, "reminder", row.scheduled_at),
      );
  }
}

export async function liveAtDispatch(
  c: PoolClient,
  bot: string,
  chat: string,
  account: string | null,
  id: string,
  notice: Notice,
) {
  if (
    !account ||
    (await confirmedTelegramAccount((s, p) => c.query(s, p), bot, chat)) !==
      account
  )
    return null;
  const locks = await c.query<{ ok: boolean }>(
    `SELECT pg_try_advisory_xact_lock_shared(access_news_lock_key('live',$1))
    AND pg_try_advisory_xact_lock_shared(access_news_lock_key('catalogue','published'))
    AND pg_try_advisory_xact_lock_shared(access_news_lock_key('account',$2)) AS ok`,
    [id, account],
  );
  if (!locks.rows[0]?.ok) return "busy";
  const e = (await sessions({ accountId: account, role: "buyer" }, id, c))
    .items[0];
  if (!e) return null;
  if (notice === "announce" && e.started) return null;
  if (
    !(await preference(
      account,
      notice === "reminder" ? "reminders" : "announcements",
      undefined,
      c,
    ))
  )
    return null;
  if (notice === "reminder") {
    if (!e.remind || e.started || Date.parse(e.at) <= Date.now()) return null;
    const due = Date.parse(e.at) - 3600000;
    if (due > Date.now()) return new Date(due);
  }
  return message(e.id, e.title, notice, new Date(e.at));
}
