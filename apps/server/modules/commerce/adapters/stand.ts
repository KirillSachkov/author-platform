import { createHash } from "node:crypto";
import type { Part } from "../../../../../packages/contracts/commerce.js";
import { transaction } from "./database.js";

export interface StandPurchase {
  part: Part;
  amount: number;
  paidAt: Date;
  subscription?: {
    state: "active" | "cancelled" | "declined";
    due: Date;
  };
}
// The same account always gets the same records.
function recordId(account: string, name: string) {
  const hex = createHash("sha256")
    .update(account + ":" + name)
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
export const standOrder = (account: string) => recordId(account, "order");

// Puts the purchase of a stand situation back to its start. The terminal named
// here does not exist and no card is saved, so no worker charges these payments.
// False means that checking a page left something else on the account:
// another order, a refund, a refused card, new terms or a place in the waiting list.
export async function resetStandPurchase(
  account: string,
  email: string | null,
  purchase?: StandPurchase,
) {
  const id = (name: string) => recordId(account, name);
  const first = standOrder(account);
  const renewal = id("renewal order");
  const paid = id("attempt");
  const own = [first, renewal];
  return transaction(async (c) => {
    const { rows } = await c.query<{ used: boolean }>(
      `SELECT EXISTS(SELECT FROM commerce_orders WHERE account_id=$1 AND id<>ALL($2::uuid[]))
        OR EXISTS(SELECT FROM commerce_club_waitlist WHERE account_id=$1)
        OR EXISTS(SELECT FROM commerce_card_refusals WHERE parent_attempt=$3)
        OR EXISTS(SELECT FROM commerce_refunds WHERE attempt_id=$3)
        OR EXISTS(SELECT FROM commerce_club_consents WHERE account_id=$1 AND current_tariff IS NOT NULL) AS used`,
      [account, own, paid],
    );
    if (rows[0]!.used) return false;
    if (!purchase) return true;
    const { part, amount, paidAt, subscription } = purchase;
    const order = (key: string, at: Date) =>
      c.query(
        `INSERT INTO commerce_orders(id,account_id,email,receipt_contact,offer_id,title,amount,currency,parts,created_at)
         VALUES ($1,$2,$3::text,coalesce($3,'stand@example.test'),$4,$5,$6,'RUB',$7,$8)
         ON CONFLICT(id) DO UPDATE SET parts=excluded.parts,title=excluded.title,created_at=excluded.created_at`,
        [
          key,
          account,
          email,
          id("offer"),
          part.title,
          amount,
          JSON.stringify([part]),
          at,
        ],
      );
    const attempt = (
      key: string,
      of: string,
      method: string,
      status: string,
      at: Date,
    ) =>
      c.query(
        `INSERT INTO commerce_attempts(id,order_id,connection,method,external_id,status,terminal,created_at)
         VALUES ($1::uuid,$2,'test',$3,'stand-'||$1::uuid,$4,'stand',$5)
         ON CONFLICT(id) DO UPDATE SET status=excluded.status,recheck_order=false,created_at=excluded.created_at`,
        [key, of, method, status, at],
      );
    await order(first, paidAt);
    await attempt(
      paid,
      first,
      subscription ? "card-parent" : "test-once",
      "paid",
      paidAt,
    );
    await c.query(
      `INSERT INTO commerce_payments(connection,external_id,attempt_id,amount,confirmed_at)
       VALUES ('test','stand-'||$1::uuid,$1::uuid,$2,$3)
       ON CONFLICT(connection,external_id) DO UPDATE SET confirmed_at=excluded.confirmed_at`,
      [paid, amount, paidAt],
    );
    await c.query(
      `INSERT INTO commerce_purchases(order_id,paid_at,issued,mail_state,paid_attempt)
       VALUES ($1,$2,true,'skipped',$3)
       ON CONFLICT(order_id) DO UPDATE SET paid_at=excluded.paid_at,revoked_at=NULL`,
      [first, paidAt, paid],
    );
    if (subscription) {
      const stopped =
        subscription.state === "active"
          ? null
          : subscription.state === "declined"
            ? subscription.due
            : paidAt;
      await c.query(
        `INSERT INTO commerce_club_consents(parent_attempt,account_id,terminal,amount,agreed_on,agreed_date,state,stopped_at,next_due,mode,months,last_four,declined_notified)
         VALUES ($1,$2,'stand',$3,$4,$4::timestamptz::date,$5,$6,$7,'recurring-card',1,'4242',true)
         ON CONFLICT(parent_attempt) DO UPDATE SET agreed_on=excluded.agreed_on,agreed_date=excluded.agreed_date,
           state=excluded.state,stopped_at=excluded.stopped_at,next_due=excluded.next_due,declined_notified=true`,
        [
          paid,
          account,
          amount,
          paidAt,
          subscription.state,
          stopped,
          subscription.due,
        ],
      );
      if (subscription.state === "declined") {
        const refused = id("renewal attempt");
        await order(renewal, subscription.due);
        await attempt(
          refused,
          renewal,
          "card-renewal",
          "failed",
          subscription.due,
        );
        await c.query(
          `INSERT INTO commerce_club_renewals(parent_attempt,due,attempt_id,stage) VALUES ($1,$2,$3,'closed')
           ON CONFLICT(attempt_id) DO UPDATE SET due=excluded.due,stage='closed'`,
          [paid, subscription.due, refused],
        );
      }
    }
    // The owner hears about real sales only.
    await c.query(
      "DELETE FROM commerce_support_messages WHERE order_id=ANY($1::uuid[])",
      [own],
    );
    return true;
  });
}
