import { randomUUID } from "node:crypto";
import { sendSupportTelegram } from "../../../../../packages/runtime/telegram-relay.js";
import { clubRights, tryLockClub } from "../../access/index.js";
import { clubInvitations } from "../../community/index.js";
import { linkedAccounts, withSupportContacts } from "../../identity/index.js";
import { clubWelcome } from "../welcome.js";
import { db, transaction } from "./database.js";

const maxAttempts = 6;
const pending = `FROM commerce_club_welcomes w JOIN commerce_orders o ON o.id=w.order_id
 JOIN commerce_purchases p ON p.order_id=w.order_id
 WHERE w.state='pending' AND p.issued`;

// Every look at a purchase moves it back in the queue. A failure or an account
// that never links Telegram cannot hold the others.
async function nextLinked() {
  const { rows } = await db.query<{ order_id: string; account_id: string }>(
    `SELECT w.order_id,o.account_id ${pending} AND w.retry_after<=now()
     AND w.created_at>now()-interval '30 days' ORDER BY w.retry_after,w.created_at LIMIT 200`,
  );
  if (!rows.length) return;
  const linked = await linkedAccounts(rows.map((row) => row.account_id));
  const next = rows.find((row) => linked.has(row.account_id));
  await db.query(
    "UPDATE commerce_club_welcomes SET retry_after=now()+interval '20 seconds' WHERE order_id=ANY($1::uuid[]) AND state='pending'",
    [
      rows
        .filter((row) => row === next || !linked.has(row.account_id))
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
      const sale = (
        await c.query<{ renewed: boolean; revoked: boolean }>(
          `SELECT w.renewed,p.revoked_at IS NOT NULL AS revoked ${pending} AND w.order_id=$1 AND o.account_id=$2`,
          [order, account],
        )
      ).rows[0];
      if (!sale) return;
      const term = await clubRights(account, c);
      if (sale.revoked || !term.active) {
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
        renewed: sale.renewed,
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
      await db.query(
        `UPDATE commerce_club_welcomes SET state=$2,retry_after=now()+attempts*attempts*interval '1 minute' WHERE order_id=$1`,
        [order, again ? "pending" : outcome],
      );
    }),
  );
}
