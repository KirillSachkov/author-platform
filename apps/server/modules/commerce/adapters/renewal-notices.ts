import { randomUUID } from "node:crypto";
import { chargeReminder } from "../../../../../packages/contracts/club-agreement.js";
import {
  botMessage,
  rich,
} from "../../../../../packages/contracts/telegram-format.js";
import { sendSupportTelegram } from "../../../../../packages/runtime/telegram-relay.js";
import { tryLockClub, clubRights } from "../../access/index.js";
import {
  withSupportContacts,
  sendTransactionalMail,
} from "../../identity/index.js";
import { db, transaction } from "./database.js";
import { currentPresentation } from "./club-agreements.js";

/** Without the address of the site a notice still goes out. */
export function clubButton() {
  const origin = process.env.BANK_PUBLIC_ORIGIN ?? process.env.COMMERCE_ORIGIN;
  return origin
    ? { label: "Открыть клуб", url: new URL("/club", origin).href }
    : undefined;
}

const upcoming = `s.state='active' AND s.next_due>clock_timestamp() AND s.next_due<=clock_timestamp()+interval '3 days'
 AND commerce_refused_at(s) IS NULL AND NOT EXISTS
 (SELECT FROM commerce_renewal_notices n WHERE n.parent_attempt=s.parent_attempt AND n.due=s.next_due AND n.amount=s.amount)`;

export const currentNotice = `(SELECT jsonb_build_object('channel',n.channel,'message',n.message,'outcome',n.outcome)
 FROM commerce_renewal_notices n WHERE s.state='active' AND s.parent_attempt=n.parent_attempt AND n.due=s.next_due
 AND n.amount=s.amount AND n.due>clock_timestamp())`;

export async function processRenewalNotice() {
  const candidate = (
    await db.query<{ account_id: string; parent_attempt: string }>(
      `SELECT account_id,parent_attempt FROM commerce_club_consents s WHERE ${upcoming} ORDER BY next_due LIMIT 1`,
    )
  ).rows[0];
  if (!candidate) return;
  const { account_id: account, parent_attempt: parent } = candidate;
  return withSupportContacts(account, (contacts) =>
    transaction(async (c) => {
      if (!(await tryLockClub(c, account))) return;
      const sale = (
        await c.query<{
          amount: number;
          due: string;
          day: string;
          channel: string | null;
        }>(
          `SELECT amount,next_due::text AS due,to_char(next_due AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS day,
 (SELECT p.snapshot->'reminder'->>'channel' ${currentPresentation}) AS channel
 FROM commerce_club_consents s WHERE s.account_id=$1 AND s.parent_attempt=$2 AND ${upcoming}
 FOR NO KEY UPDATE OF s SKIP LOCKED`,
          [account, parent],
        )
      ).rows[0];
      if (!sale) return;
      if ((await clubRights(account, c)).hasLifetimeGrant) {
        await c.query(
          "UPDATE commerce_club_consents SET state='cancelled',stopped_at=now() WHERE parent_attempt=$1",
          [parent],
        );
        return;
      }
      // Keep the disclosed channel. The cabinet is available even after unlinking.
      const channel =
        sale.channel === "telegram"
          ? contacts.telegram
            ? "telegram"
            : "cabinet"
          : contacts.email
            ? "email"
            : "cabinet";
      const message = chargeReminder(sale.amount, sale.day);
      const id = randomUUID();
      // Commit separately under the schedule and contact locks. A worker crash
      // after sending must leave the visible notice without causing a retry.
      const claimed = await db.query(
        `INSERT INTO commerce_renewal_notices(id,parent_attempt,due,amount,channel,message)
 VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(parent_attempt,due,amount) DO NOTHING`,
        [id, parent, sale.due, sale.amount, channel, message],
      );
      if (!claimed.rowCount) return;
      const title = "Скоро продление клуба";
      const button = clubButton();
      let outcome = "rejected";
      if (channel === "email" && contacts.email) {
        await sendTransactionalMail(contacts.email, {
          subject: title,
          parts: [message, ...(button ? [{ button }] : [])],
        });
        outcome = "delivered";
      } else if (channel === "telegram" && contacts.telegram) {
        outcome = await sendSupportTelegram(
          id,
          contacts.telegram,
          botMessage(title, [rich`${message}`], button ? [button] : []),
        );
      }
      await db.query(
        "UPDATE commerce_renewal_notices SET outcome=$2 WHERE id=$1",
        [id, outcome],
      );
    }),
  );
}
