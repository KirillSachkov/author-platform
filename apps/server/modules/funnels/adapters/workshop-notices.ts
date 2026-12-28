import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";
import { Pool, type PoolClient } from "pg";
import { sendSupportTelegram } from "../../../../../packages/runtime/telegram-relay.js";
import { clubRights } from "../../access/index.js";
import { hasConfirmedPurchase } from "../../commerce/index.js";
import {
  confirmedTelegramAccount,
  sendTransactionalMail,
  withSupportContacts,
} from "../../identity/index.js";
import { workshopLink } from "./workshop-token.js";

const db = guarded(new Pool(poolSettings(2)));
const labels = {
  invitation: "Открыта регистрация",
  moved: "Время изменилось",
  reminder: "Скоро начало",
  live: "Эфир начался",
  replay: "Запись доступна",
  offer: "Открыто предложение клуба",
};
type Notice = {
  id: string;
  slug: string;
  subject: string;
  kind: keyof typeof labels;
  occurrence: Date;
};
type Delivery = {
  state: "suppressed" | "delivered" | "unknown" | "rejected";
  channel?: "telegram" | "email";
};

async function send(
  client: PoolClient,
  bot: string,
  job: Notice,
): Promise<Delivery> {
  const { slug, subject, kind } = job;
  const waiting = kind === "invitation";
  const skip: Delivery = { state: "suppressed" };
  const workshop = (
    await client.query<{ title: string; starts_at: Date; offer_id: string }>(
      "SELECT title,starts_at,offer_id FROM funnels.workshop WHERE slug=$1 FOR SHARE",
      [slug],
    )
  ).rows[0];
  if (!workshop) return skip;
  await client.query(
    waiting
      ? "SELECT subject FROM funnels.workshop_waitlist WHERE subject=$1 FOR SHARE"
      : "SELECT subject FROM funnels.workshop_registration WHERE subject=$1 AND slug=$2 FOR SHARE",
    waiting ? [subject] : [subject, slug],
  );
  const stillDue = async () =>
    (
      await client.query<{ email_backup: boolean }>(
        `SELECT email_backup FROM funnels.workshop_due d JOIN funnels.workshop_notice j USING(slug,subject,kind,occurrence) WHERE j.id=$1`,
        [job.id],
      )
    ).rows[0];
  const due = await stillDue();
  if (!due) return skip;
  const contact = subject.startsWith("bot:") ? subject.slice(4) : undefined;
  const query = (statement: string, params?: unknown[]) =>
    client.query(statement, params);
  if (kind === "offer") {
    const account = contact
      ? await confirmedTelegramAccount(query, bot, contact)
      : subject;
    if (
      account &&
      ((await hasConfirmedPurchase(query, account, workshop.offer_id)) ||
        (await clubRights(account, client)).active)
    )
      return skip;
  }
  const { title: workshopTitle, starts_at } = workshop;
  const backup = due.email_backup;
  async function deliver({
    telegram,
    email,
  }: {
    telegram: string | null;
    email: string | null;
  }): Promise<Delivery> {
    const date =
      starts_at.toISOString().slice(0, 16).replace("T", " ") + " UTC";
    const title = labels[kind] + " · " + workshopTitle;
    const link = await workshopLink(client, bot, contact);
    const text =
      title +
      "\nНачало: " +
      date +
      "\nПрактикум и настройки уведомлений: " +
      link;
    if (telegram) {
      // A blocked chat refuses the message, and the letter goes instead.
      const stopped = await client.query<{ left: boolean }>(
        `SELECT unsubscribed_at IS NOT NULL AND subscribed_at IS NULL AS "left" FROM funnels.contact
         WHERE bot=$1 AND id=$2 FOR SHARE`,
        [bot, telegram],
      );
      if (stopped.rows[0]?.left || !(await stillDue())) return skip;
      const state = await sendSupportTelegram(job.id, telegram, text);
      if (state !== "rejected" || !backup || !email)
        return { state, channel: "telegram" };
    }
    if (!backup || !email || !(await stillDue())) return skip;
    try {
      await sendTransactionalMail(email, title, text);
      return { state: "delivered", channel: "email" };
    } catch {
      return { state: "unknown", channel: "email" };
    }
  }
  return contact
    ? deliver({ telegram: contact, email: null })
    : withSupportContacts(subject, deliver);
}

export async function dispatchNotice() {
  // Claim durably before transport. An interrupted attempt stays unknown, never retried blindly.
  const job = (
    await db.query<Notice>(`INSERT INTO funnels.workshop_notice(slug,subject,kind,occurrence)
    SELECT slug,subject,kind,occurrence FROM funnels.workshop_due d
    WHERE NOT EXISTS (SELECT FROM funnels.workshop_notice j
      WHERE (j.slug,j.subject,j.kind,j.occurrence)=(d.slug,d.subject,d.kind,d.occurrence))
    ORDER BY occurrence,slug,subject,kind LIMIT 1 ON CONFLICT DO NOTHING RETURNING *`)
  ).rows[0];
  if (!job) return false;
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const bot = process.env.TELEGRAM_BOT_ID ?? "controlled";
    const result = await send(client, bot, job);
    await client.query("SELECT funnels.workshop_event($1,$2,$3,$4)", [
      "notice_" + result.state,
      bot,
      job.subject,
      {
        workshop: job.slug,
        notice: job.kind,
        channel: result.channel,
        delivery: job.id,
      },
    ]);
    await client.query(
      "UPDATE funnels.workshop_notice SET state=$2,channel=$3 WHERE id=$1",
      [job.id, result.state, result.channel],
    );
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
