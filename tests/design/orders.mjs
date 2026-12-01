// Purchases in every state of the payment board, for the comparison stand only.
import { randomUUID } from "node:crypto";

export async function seedOrders({ db, offers, account }) {
  const buyer = await account("new");
  const orders = {};
  const add = async (name, offer, { attempt, purchase, revoked } = {}) => {
    const id = randomUUID();
    await db.query(
      `INSERT INTO commerce_orders(id,account_id,email,offer_id,title,amount,currency,parts)
       SELECT $1,$2,'new@example.test',id,title,amount,currency,parts FROM commerce_offers WHERE id=$3`,
      [id, buyer, offer],
    );
    if (attempt)
      await db.query(
        `INSERT INTO commerce_attempts(order_id,connection,method,external_id,status,payment_url)
         VALUES($1,'test','one-time',$2,$3,'https://bank.example.test/form')`,
        [id, randomUUID(), attempt],
      );
    if (purchase)
      await db.query(
        "INSERT INTO commerce_purchases(order_id,revoked_at,mail_state) VALUES($1,$2,'sent')",
        [id, revoked ? new Date() : null],
      );
    orders[name] = id;
  };
  await add("awaiting", offers.first, { attempt: "pending" });
  await add("unknown", offers.first, { attempt: "unknown" });
  await add("failed", offers.first, { attempt: "failed" });
  await add("paid", offers.first, { attempt: "paid", purchase: true });
  await add("refunded", offers.first, {
    attempt: "refunded",
    purchase: true,
    revoked: true,
  });
  await add("clubAwaiting", offers.club6, { attempt: "pending" });
  await add("clubUnknown", offers.club6, { attempt: "unknown" });
  for (const [role, title, name] of [
    ["bought", "first", "issued"],
    ["joined", "club6", "clubIssued"],
  ]) {
    const found = await db.query(
      "SELECT id FROM commerce_orders WHERE account_id=$1 AND offer_id=$2",
      [await account(role), offers[title]],
    );
    orders[name] = found.rows[0].id;
  }
  // A member who pays for the club every month.
  const member = await account("member");
  const club = await db.query(
    "SELECT id FROM commerce_orders WHERE account_id=$1 AND offer_id=$2",
    [member, offers.club6],
  );
  const attempt = await db.query(
    `INSERT INTO commerce_attempts(order_id,connection,method,external_id,status)
     VALUES($1,'tbank','recurring','design-consent','paid') RETURNING id`,
    [club.rows[0].id],
  );
  await db.query(
    `INSERT INTO commerce_club_consents(parent_attempt,account_id,terminal,amount,agreed_date,state,next_due)
     VALUES($1,$2,'design',600000,current_date,'active',now()+interval '1 month')`,
    [attempt.rows[0].id, member],
  );
  orders.clubMember = club.rows[0].id;
  return orders;
}
