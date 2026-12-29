import { randomUUID } from "node:crypto";
import { relayDelivery } from "../../../../../packages/runtime/telegram-relay.js";
import { clubRights, tryLockClub } from "../../access/index.js";
import {
  clubCommunityIds,
  clubInvitations,
  enteredSince,
  type ClubInvitations,
} from "../../community/index.js";
import {
  contactsOf,
  sendTransactionalMail,
  withSupportContacts,
} from "../../identity/index.js";
import {
  clubWelcome,
  communityReminder,
  maxReminders,
  reminderLetter,
} from "../welcome.js";
import { db, transaction } from "./database.js";

const maxAttempts = 6;
const sale = `FROM commerce_club_welcomes w JOIN commerce_orders o ON o.id=w.order_id
 JOIN commerce_purchases p ON p.order_id=w.order_id`;
const pending = `${sale} WHERE w.state='pending' AND p.issued`;

// Every look at a purchase moves it back in the queue. A failure or an account
// that never links Telegram cannot hold the others.
async function nextLinked() {
  const { rows } = await db.query<{ order_id: string; account_id: string }>(
    `SELECT w.order_id,o.account_id ${pending} AND w.retry_after<=now()
     ORDER BY w.retry_after,w.created_at LIMIT 200`,
  );
  if (!rows.length) return;
  const contacts = await contactsOf(rows.map((row) => row.account_id));
  const linked = (row: { account_id: string }) =>
    !!contacts.get(row.account_id)?.telegram;
  const next = rows.find(linked);
  await db.query(
    `UPDATE commerce_club_welcomes SET retry_after=now()+CASE WHEN created_at>now()-interval '30 days'
      THEN interval '20 seconds' ELSE interval '5 minutes' END WHERE order_id=ANY($1::uuid[]) AND state='pending'`,
    [
      rows
        .filter((row) => row === next || !linked(row))
        .map((row) => row.order_id),
    ],
  );
  return next;
}

// After ten minutes of waiting the message goes without the silent chats.
async function waitedEnough(order: string) {
  const { rows } = await db.query<{ enough: boolean }>(
    `UPDATE commerce_club_welcomes SET waiting_since=coalesce(waiting_since,now())
     WHERE order_id=$1 RETURNING waiting_since<now()-interval '10 minutes' AS enough`,
    [order],
  );
  return !!rows[0]?.enough;
}

type Message = ReturnType<typeof clubWelcome>;
// Telegram answers outside the locks, so a payment or the person never waits for it.
async function deliver(chat: string, { text, buttons }: Message) {
  const secret = process.env.TELEGRAM_INTERNAL_SECRET;
  if (!secret) return "unsent";
  const { outcome, unsent } = await relayDelivery(
    {
      id: randomUUID(),
      chat,
      text,
      ...(buttons.length ? { buttons } : {}),
    },
    secret,
  );
  return unsent ? "unsent" : outcome;
}

export async function greetNext(): Promise<void> {
  const next = await nextLinked();
  if (!next) return;
  const { order_id: order, account_id: account } = next;
  // Invitations take the community locks. Prepare them before locking the buyer's
  // contacts: admission takes the same locks in the opposite order.
  const invitations = await clubInvitations(account, () => waitedEnough(order));
  if (!invitations) return;
  const message = await withSupportContacts(account, ({ telegram }) =>
    transaction(async (c) => {
      if (telegram !== invitations.person) return;
      if (!(await tryLockClub(c, account))) return;
      const purchase = (
        await c.query<{ renewed: boolean; revoked: boolean; late: boolean }>(
          `SELECT w.renewed,p.revoked_at IS NOT NULL AS revoked,w.created_at<now()-interval '1 day' AS late ${pending} AND w.order_id=$1 AND o.account_id=$2 FOR UPDATE OF w`,
          [order, account],
        )
      ).rows[0];
      if (!purchase) return;
      const term = await clubRights(account, c);
      const others = purchase.revoked
        ? []
        : (
            await c.query<{ renewed: boolean; late: boolean }>(
              `UPDATE commerce_club_welcomes SET state='skipped' WHERE state='pending' AND order_id<>$1
               AND order_id IN (SELECT id FROM commerce_orders WHERE account_id=$2) RETURNING renewed,created_at<now()-interval '1 day' AS late`,
              [order, account],
            )
          ).rows;
      // Several purchases that waited for Telegram, or two joined cabinets, get one message.
      const renewed = purchase.renewed && others.every((row) => row.renewed);
      // The news about a payment is of no use later. An invitation is.
      const late = purchase.late && others.every((row) => row.late);
      const due = !purchase.revoked && term.active && !(renewed && late);
      await c.query(
        `UPDATE commerce_club_welcomes SET state=CASE WHEN $2 THEN 'sending' ELSE 'skipped' END,
          attempts=attempts+CASE WHEN $2 THEN 1 ELSE 0 END,renewed=$3 WHERE order_id=$1`,
        [order, due, renewed],
      );
      return due ? clubWelcome({ renewed, term, ...invitations }) : undefined;
    }),
  );
  if (!message) return;
  const outcome = await deliver(invitations.person, message);
  // A message that never left or was refused is safe to repeat. A lost reply may be
  // a delivered message.
  await db.query(
    `UPDATE commerce_club_welcomes SET
      state=CASE WHEN $2='unsent' OR ($2='rejected' AND attempts<$3) THEN 'pending' ELSE $2 END,
      attempts=attempts-CASE WHEN $2='unsent' THEN 1 ELSE 0 END,
      retry_after=now()+greatest(1,CASE WHEN $2='unsent' THEN 1 ELSE attempts*attempts END)*interval '1 minute'
     WHERE order_id=$1 AND state='sending'`,
    [order, outcome, maxAttempts],
  );
  // A fresh invitation is a reminder too: the next one waits for a day.
  if (outcome === "delivered")
    await db.query(
      `UPDATE commerce_club_welcomes SET remind_after=greatest(remind_after,now()+interval '1 day')
       WHERE remind_after IS NOT NULL AND order_id IN (SELECT id FROM commerce_orders WHERE account_id=$1)`,
      [account],
    );
}

async function stopReminders(order: string) {
  await db.query(
    "UPDATE commerce_club_welcomes SET remind_after=NULL WHERE order_id=$1",
    [order],
  );
}

async function sendReminder(
  contacts: { email: string | null; telegram: string | null },
  invitations: ClubInvitations | null,
) {
  if (contacts.telegram && invitations) {
    const outcome = await deliver(
      contacts.telegram,
      communityReminder(invitations),
    );
    if (outcome === "unsent") throw new Error("Reminder not sent");
    // A person who has stopped the bot still reads the mail.
    if (outcome !== "rejected") return;
  }
  if (!contacts.email) return;
  const { subject, text } = reminderLetter(!!contacts.telegram);
  await sendTransactionalMail(contacts.email, subject, text);
}

/** Once a day: a member outside the community hears about it by the bot, without Telegram by mail. */
export async function remindNext(): Promise<void> {
  const next = (
    await db.query<{
      order_id: string;
      account_id: string;
      reminders: number;
      created_at: Date;
      over: boolean;
    }>(
      // The hour passes only after a failure: every other outcome sets its own date.
      `WITH due AS (SELECT order_id FROM commerce_club_welcomes WHERE remind_after<=now()
        ORDER BY remind_after LIMIT 1 FOR UPDATE SKIP LOCKED)
       UPDATE commerce_club_welcomes w SET remind_after=now()+interval '1 hour' FROM due,commerce_orders o,commerce_purchases p
       WHERE w.order_id=due.order_id AND o.id=w.order_id AND p.order_id=w.order_id
       RETURNING w.order_id,o.account_id,w.reminders,w.created_at,p.revoked_at IS NOT NULL OR w.created_at<now()-interval '30 days'
        -- Two joined cabinets keep the reminders of the later purchase only.
        OR EXISTS(SELECT FROM commerce_club_welcomes n JOIN commerce_orders m ON m.id=n.order_id JOIN commerce_purchases q ON q.order_id=n.order_id
          WHERE m.account_id=o.account_id AND q.revoked_at IS NULL
          AND n.remind_after IS NOT NULL AND (n.created_at,n.order_id)>(w.created_at,w.order_id)) AS over`,
    )
  ).rows[0];
  if (!next) return;
  const { order_id: order, account_id: account, reminders } = next;
  if (
    next.over ||
    !clubCommunityIds().size ||
    !(await clubRights(account)).active
  )
    return stopReminders(order);
  const linked = (await contactsOf([account])).get(account)?.telegram;
  const invitations = linked
    ? await clubInvitations(account, () => Promise.resolve(false))
    : null;
  // Telegram did not answer. Nothing is known about the membership.
  if (linked && !invitations) return;
  // A person who has joined and left knows about the community.
  const entered = await enteredSince(
    account,
    invitations?.person ?? null,
    next.created_at,
  );
  const chats =
    invitations?.chats.filter((chat) => !entered.has(chat.id)) ?? [];
  if (invitations ? !chats.some((chat) => chat.invite) : entered.size) {
    // The bot is still deciding on an application.
    if (chats.some((chat) => chat.requested)) return;
    return stopReminders(order);
  }
  const contacts = await withSupportContacts(account, (current) =>
    transaction(async (c) => {
      if ((invitations?.person ?? null) !== current.telegram) return;
      if (!(await tryLockClub(c, account))) return;
      if (!(await clubRights(account, c)).active) return;
      // The number is spent before the message: a crash after it loses one reminder and repeats none.
      const { rowCount } = await c.query(
        `UPDATE commerce_club_welcomes SET reminders=reminders+1,
          remind_after=CASE WHEN reminders+1<$3 THEN now()+interval '1 day' END
         WHERE order_id=$1 AND reminders=$2 AND remind_after IS NOT NULL`,
        [order, reminders, maxReminders],
      );
      return rowCount ? current : undefined;
    }),
  );
  if (!contacts) return;
  try {
    await sendReminder(contacts, invitations && { ...invitations, chats });
  } catch {
    await db.query(
      "UPDATE commerce_club_welcomes SET reminders=$2,remind_after=now()+interval '1 hour' WHERE order_id=$1",
      [order, reminders],
    );
  }
}
