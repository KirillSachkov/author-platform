import { randomUUID } from "node:crypto";
import { sendSupportTelegram } from "../../../../../packages/runtime/telegram-relay.js";
import { clubRights, tryLockClub } from "../../access/index.js";
import {
  clubCommunityIds,
  clubInvitations,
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
     AND w.created_at>now()-interval '30 days' ORDER BY w.retry_after,w.created_at LIMIT 200`,
  );
  if (!rows.length) return;
  const contacts = await contactsOf(rows.map((row) => row.account_id));
  const linked = (row: { account_id: string }) =>
    !!contacts.get(row.account_id)?.telegram;
  const next = rows.find(linked);
  await db.query(
    "UPDATE commerce_club_welcomes SET retry_after=now()+interval '20 seconds' WHERE order_id=ANY($1::uuid[]) AND state='pending'",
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

export async function greetNext(): Promise<void> {
  const next = await nextLinked();
  if (!next) return;
  const { order_id: order, account_id: account } = next;
  // Invitations take the community locks. Prepare them before locking the buyer's
  // contacts: admission takes the same locks in the opposite order.
  const invitations = await clubInvitations(account, () => waitedEnough(order));
  if (!invitations) return;
  await withSupportContacts(account, ({ telegram }) =>
    transaction(async (c) => {
      if (telegram !== invitations.person) return;
      if (!(await tryLockClub(c, account))) return;
      const purchase = (
        await c.query<{ renewed: boolean; revoked: boolean }>(
          `SELECT w.renewed,p.revoked_at IS NOT NULL AS revoked ${pending} AND w.order_id=$1 AND o.account_id=$2`,
          [order, account],
        )
      ).rows[0];
      if (!purchase) return;
      const term = await clubRights(account, c);
      if (purchase.revoked || !term.active) {
        await db.query(
          "UPDATE commerce_club_welcomes SET state='skipped' WHERE order_id=$1 AND state='pending'",
          [order],
        );
        return;
      }
      const claimed = (
        await db.query<{ attempts: number }>(
          "UPDATE commerce_club_welcomes SET state='sending',attempts=attempts+1 WHERE order_id=$1 AND state='pending' RETURNING attempts",
          [order],
        )
      ).rows[0];
      if (!claimed) return;
      const { text, buttons } = clubWelcome({
        renewed: purchase.renewed,
        term,
        ...invitations,
      });
      const outcome = await sendSupportTelegram(
        randomUUID(),
        telegram,
        text,
        undefined,
        buttons,
      );
      // A definite refusal is safe to repeat. A lost reply may be a delivered message.
      const again = outcome === "rejected" && claimed.attempts < maxAttempts;
      // A fresh invitation is a reminder too: the next one waits for a day.
      await db.query(
        `UPDATE commerce_club_welcomes SET state=$2,retry_after=now()+attempts*attempts*interval '1 minute',
          remind_after=CASE WHEN remind_after IS NOT NULL AND $2='delivered' THEN greatest(remind_after,now()+interval '1 day') ELSE remind_after END
          WHERE order_id=$1`,
        [order, again ? "pending" : outcome],
      );
    }),
  );
}

async function stopReminders(order: string) {
  await db.query(
    "UPDATE commerce_club_welcomes SET remind_after=NULL WHERE order_id=$1",
    [order],
  );
}

// The number is spent before the message: a crash after it loses one reminder and repeats none.
async function spendReminder(order: string, reminders: number) {
  const { rowCount } = await db.query(
    `UPDATE commerce_club_welcomes SET reminders=reminders+1,
      remind_after=CASE WHEN reminders+1<$3 THEN now()+interval '1 day' END
      WHERE order_id=$1 AND reminders=$2 AND remind_after IS NOT NULL`,
    [order, reminders, maxReminders],
  );
  return !!rowCount;
}

async function sendReminder(
  contacts: { email: string | null; telegram: string | null },
  invitations: ClubInvitations | null,
) {
  if (contacts.telegram && invitations) {
    const { text, buttons } = communityReminder(invitations);
    const outcome = await sendSupportTelegram(
      randomUUID(),
      contacts.telegram,
      text,
      undefined,
      buttons,
    );
    // A person who has stopped the bot still reads the mail.
    if (outcome !== "rejected") return;
  }
  if (!contacts.email) return;
  const { subject, text } = reminderLetter();
  await sendTransactionalMail(contacts.email, subject, text);
}

/** Once a day: a member outside the community hears about it by the bot, without Telegram by mail. */
export async function remindNext(): Promise<void> {
  const next = (
    await db.query<{
      order_id: string;
      account_id: string;
      reminders: number;
      over: boolean;
    }>(
      // The hour passes only after a failure: every other outcome sets its own date.
      `WITH due AS (SELECT order_id FROM commerce_club_welcomes WHERE remind_after<=now()
        ORDER BY remind_after LIMIT 1 FOR UPDATE SKIP LOCKED)
       UPDATE commerce_club_welcomes w SET remind_after=now()+interval '1 hour' FROM due,commerce_orders o,commerce_purchases p
       WHERE w.order_id=due.order_id AND o.id=w.order_id AND p.order_id=w.order_id
       RETURNING w.order_id,o.account_id,w.reminders,p.revoked_at IS NOT NULL OR w.created_at<now()-interval '30 days' AS over`,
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
  if (invitations && !invitations.chats.some((chat) => chat.invite))
    return stopReminders(order);
  await withSupportContacts(account, (contacts) =>
    transaction(async (c) => {
      if ((invitations?.person ?? null) !== contacts.telegram) return;
      if (!(await tryLockClub(c, account))) return;
      if (!(await clubRights(account, c)).active) return;
      if (!(await spendReminder(order, reminders))) return;
      try {
        await sendReminder(contacts, invitations);
      } catch {
        await db.query(
          "UPDATE commerce_club_welcomes SET reminders=$2,remind_after=now()+interval '1 hour' WHERE order_id=$1",
          [order, reminders],
        );
      }
    }),
  );
}
