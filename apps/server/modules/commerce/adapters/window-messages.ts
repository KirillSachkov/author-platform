import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type {
  ClubWindow,
  ClubWindowsCommand,
  WindowMessage,
} from "../../../../../packages/contracts/club-windows.js";
import { relayDelivery } from "../../../../../packages/runtime/telegram-relay.js";
import { activeClubAccounts } from "../../access/index.js";
import { confirmedTelegram, linkedRecipients } from "../../identity/index.js";
import {
  clockOf,
  linkedMessage,
  messageBody,
  messageTime,
  Refusal,
  sinceOf,
  siteLink,
  type Actor,
  type SalesWindow,
} from "../enrollment.js";
import {
  readPlan,
  salesAuthorized,
  salesWindow,
  type Connection,
  type WindowRow,
} from "./enrollment.js";
import { db, transaction } from "./database.js";

type Outcomes = NonNullable<
  ClubWindow["messages"]
>["items"][number]["outcomes"];
export interface MessagePlan {
  window_id: string;
  revision: number;
  messages: WindowMessage[];
  review_token: string | null;
  review_digest: string | null;
  approved_at: Date | null;
  approved_token: string | null;
  outcomes: Record<string, Partial<Outcomes>>;
}

/** What the author sees: an attempt that will be repeated still waits. */
export const shownState =
  "CASE WHEN state='sending' OR state='rejected' AND retry_at IS NOT NULL THEN 'waiting' ELSE state END";

export async function messagePlans(c: Connection, windows: string[]) {
  const { rows } = await c.query<MessagePlan>(
    `SELECT m.*,(SELECT coalesce(jsonb_object_agg(message,states),'{}') FROM (
        SELECT message,jsonb_object_agg(state,n) AS states FROM (
          SELECT message,${shownState} AS state,
            count(*)::int AS n
          FROM commerce_club_notices WHERE window_id=m.window_id AND subject NOT LIKE 'trial:%' GROUP BY 1,2) s
        GROUP BY message) o) AS outcomes
     FROM commerce_club_messages m WHERE window_id=ANY($1::uuid[])`,
    [windows],
  );
  return new Map(rows.map((row) => [row.window_id, row]));
}

export function messagesView(
  plan: MessagePlan,
  window: SalesWindow,
  timeZone: string,
): NonNullable<ClubWindow["messages"]> {
  return {
    revision: plan.revision,
    state: plan.approved_at ? "approved" : "draft",
    items: plan.messages.map((message) => {
      const time = messageTime(message, window);
      return {
        ...message,
        at: time && clockOf(time.at, timeZone),
        outcomes: {
          delivered: 0,
          rejected: 0,
          unknown: 0,
          suppressed: 0,
          waiting: 0,
          ...plan.outcomes[message.key],
        },
      };
    }),
  };
}

/** The message as a person gets it. The address of the site carries the notice, so the
 *  statistics know who followed it. An address of the author stays as it is. */
export function renderMessage(
  message: WindowMessage,
  window: SalesWindow,
  timeZone: string,
  notice?: string,
) {
  const { button, format } = message;
  let link: { label: string; url: string } | undefined;
  if (button) {
    const url =
      button.url ??
      siteLink(
        button.offer ? "/offers/" + button.offer : "/club",
        notice ? { notice } : {},
      );
    link = { label: button.label, url };
  }
  const text = messageBody(message.text, window, timeZone);
  return { link, delivery: linkedMessage(text, link, format) };
}

async function lockWindow(c: PoolClient, id: string) {
  const { rows } = await c.query<WindowRow>(
    "SELECT * FROM commerce_club_windows WHERE id=$1 FOR UPDATE",
    [id],
  );
  const row = rows[0];
  if (!row) throw new Refusal(404, "window_not_found");
  return row;
}
async function savedPlan(c: Connection, id: string, revision: number) {
  const plan = (await messagePlans(c, [id])).get(id);
  if (!plan) throw new Refusal(404, "messages_not_found");
  if (plan.revision !== revision) throw new Refusal(409, "stale_revision");
  return plan;
}

const digest = (window: SalesWindow, plan: MessagePlan, timeZone: string) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        window.id,
        window.starts,
        window.ends,
        window.early,
        timeZone,
        plan.revision,
        plan.messages,
      ]),
    )
    .digest("hex");

function sendingOf(message: WindowMessage, window: SalesWindow, now: number) {
  const time = messageTime(message, window);
  if (!message.enabled || !time || now >= time.until) return "never";
  return time.at > now ? "scheduled" : "at_once";
}

type MessagesCommand = Extract<
  ClubWindowsCommand,
  {
    action:
      "saveMessages" | "reviewMessages" | "confirmMessages" | "cancelMessages";
  }
>;
/** Changes the messages of a window. Returns a review, or nothing for the state. */
export async function changeMessages(
  c: PoolClient,
  command: MessagesCommand,
  actor: Actor,
) {
  const row = await lockWindow(c, command.window);
  const window = salesWindow(row);
  const now = Date.now();
  if (command.action !== "cancelMessages") {
    if (row.cancelled_at || window.ends <= now)
      throw new Refusal(409, "window_ended");
    if (window.mode !== "open") throw new Refusal(409, "window_without_sales");
  }
  if (command.action === "saveMessages") {
    const before = (await messagePlans(c, [window.id])).get(window.id);
    if ((before?.revision ?? 0) !== command.expectedRevision)
      throw new Refusal(409, "stale_revision");
    // Saving over a confirmed plan stops its delivery.
    if (before?.approved_at && !actor.send)
      throw new Refusal(403, "permission_required");
    const offers = [
      ...new Set(command.messages.flatMap((m) => m.button?.offer ?? [])),
    ];
    const known = await c.query(
      `SELECT FROM commerce_offers WHERE id=ANY($1::uuid[]) AND parts @> '[{"kind":"club"}]'`,
      [offers],
    );
    if (known.rowCount !== offers.length)
      throw new Refusal(422, "offer_not_found");
    await c.query(
      `INSERT INTO commerce_club_messages(window_id,revision,messages) VALUES($1,1,$2)
       ON CONFLICT(window_id) DO UPDATE SET revision=commerce_club_messages.revision+1,messages=excluded.messages,
        review_token=NULL,review_digest=NULL,approved_at=NULL,approved_token=NULL,approved_by=NULL,changed_at=clock_timestamp()`,
      [window.id, JSON.stringify(command.messages)],
    );
    return;
  }
  const plan = await savedPlan(c, window.id, command.expectedRevision);
  const { timeZone } = await readPlan(c);
  const current = digest(window, plan, timeZone);
  const sendable = plan.messages.some(
    (message) => sendingOf(message, window, now) !== "never",
  );
  switch (command.action) {
    case "cancelMessages":
      await c.query(
        `UPDATE commerce_club_messages SET review_token=NULL,review_digest=NULL,approved_at=NULL,
          approved_token=NULL,approved_by=NULL,changed_at=clock_timestamp() WHERE window_id=$1`,
        [window.id],
      );
      return;
    case "confirmMessages":
      if (plan.approved_at && plan.approved_token === command.token) return;
      if (plan.review_token !== command.token || plan.review_digest !== current)
        throw new Refusal(409, "stale_review");
      if (!sendable) throw new Refusal(409, "nothing_to_send");
      await c.query(
        `UPDATE commerce_club_messages SET approved_at=clock_timestamp(),approved_token=$2,approved_by=$3,
          review_token=NULL,review_digest=NULL,changed_at=clock_timestamp() WHERE window_id=$1`,
        [window.id, command.token, actor.accountId],
      );
      return;
    case "reviewMessages": {
      const token = randomUUID();
      await c.query(
        "UPDATE commerce_club_messages SET review_token=$2,review_digest=$3 WHERE window_id=$1",
        [window.id, token, current],
      );
      const { counts: audience, receivers } = await audienceNow(c);
      const received = await receivedBy(c, window.id);
      const recipients = (message: WindowMessage) => {
        const time = messageTime(message, window);
        if (!time || sendingOf(message, window, now) === "never") return 0;
        const since = sinceOf(message, window, time.at);
        return receivers.filter(
          (r) =>
            (time.at > now || r.since <= since) &&
            !received.has(message.key + " " + r.subject),
        ).length;
      };
      return {
        window: window.id,
        revision: plan.revision,
        token,
        messages: plan.messages.map((message) => {
          const time = messageTime(message, window);
          const { link } = renderMessage(message, window, timeZone);
          return {
            key: message.key,
            at: time && clockOf(time.at, timeZone),
            sending: sendingOf(message, window, now),
            recipients: recipients(message),
            text: messageBody(message.text, window, timeZone),
            button: link ?? null,
          };
        }),
        audience,
        warnings: [
          ...(salesAuthorized() ? [] : ["sales_not_authorized"]),
          ...(sendable ? [] : ["nothing_to_send"]),
        ],
      };
    }
  }
}

/** Whose record of a message is closed: received, lost or withdrawn. */
async function receivedBy(c: Connection, window: string) {
  const { rows } = await c.query<{ key: string }>(
    `SELECT message||' '||subject AS key FROM commerce_club_notices
     WHERE window_id=$1 AND (state NOT IN ('waiting','rejected') OR retry_at IS NULL)`,
    [window],
  );
  return new Set(rows.map((row) => row.key));
}
/** Who would get a message sent now. Every delivery checks its person again. */
async function audienceNow(c: Connection) {
  const { rows } = await c.query<{
    subject: string;
    consented: boolean;
    stopped: boolean;
    since: Date | null;
  }>(
    `SELECT account_id AS subject,consented_at IS NOT NULL AS consented,stopped_at IS NOT NULL AS stopped,
      greatest(joined_at,consented_at) AS since
     FROM commerce_club_waitlist`,
  );
  const query = c.query.bind(c);
  const members = await activeClubAccounts(query);
  const linked = new Set(
    (
      await linkedRecipients(query, process.env.TELEGRAM_BOT_ID ?? "controlled")
    ).map((r) => r.account_id),
  );
  const receivers: { subject: string; since: number }[] = [];
  const audience = {
    waiting: rows.length,
    receive: 0,
    withoutConsent: 0,
    stopped: 0,
    withoutTelegram: 0,
    members: 0,
  };
  for (const { subject, consented, stopped, since } of rows)
    if (members.has(subject)) audience.members++;
    else if (stopped) audience.stopped++;
    else if (!consented) audience.withoutConsent++;
    else if (!subject.startsWith("bot:") && !linked.has(subject))
      audience.withoutTelegram++;
    else {
      audience.receive++;
      receivers.push({ subject, since: +since! });
    }
  return { counts: audience, receivers };
}

/** Sends every message of the plan to the author only. The operation is sent once. */
export async function trialMessages(
  command: Extract<ClubWindowsCommand, { action: "testMessages" }>,
  actor: Actor,
) {
  const chat = await confirmedTelegram(actor.accountId);
  if (!chat) throw new Refusal(409, "owner_telegram_required");
  const secret = process.env.TELEGRAM_INTERNAL_SECRET;
  if (!secret) throw new Refusal(503, "telegram_unavailable");
  const { operationId } = command;
  const subject = "trial:" + operationId;
  const jobs = await transaction(async (c) => {
    const window = salesWindow(await lockWindow(c, command.window));
    const {
      rows: [existing],
    } = await c.query<{ window_id: string }>(
      "SELECT window_id FROM commerce_club_notices WHERE subject=$1 LIMIT 1",
      [subject],
    );
    if (existing) {
      if (existing.window_id !== window.id)
        throw new Refusal(409, "operation_conflict");
      return [];
    }
    const plan = await savedPlan(c, window.id, command.expectedRevision);
    const { timeZone } = await readPlan(c);
    const trial = [];
    for (const message of plan.messages) {
      const id = randomUUID();
      await c.query(
        "INSERT INTO commerce_club_notices(id,window_id,message,subject) VALUES($1,$2,$3,$4)",
        [id, window.id, message.key, subject],
      );
      const { delivery } = renderMessage(message, window, timeZone, id);
      trial.push({ id, chat, ...delivery });
    }
    return trial;
  });
  await Promise.all(
    jobs.map(async (delivery) => {
      const { outcome, unsent } = await relayDelivery(delivery, secret);
      await db.query(
        "UPDATE commerce_club_notices SET state=$2,settled_at=clock_timestamp() WHERE id=$1",
        [delivery.id, unsent ? "rejected" : await outcome],
      );
    }),
  );
  return {
    operationId,
    messages: (
      await db.query<{ key: string; outcome: string }>(
        `SELECT message AS key,CASE WHEN state='sending' THEN 'unknown' ELSE state END AS outcome
         FROM commerce_club_notices WHERE subject=$1 AND window_id=$2 ORDER BY message`,
        [subject, command.window],
      )
    ).rows,
  };
}
