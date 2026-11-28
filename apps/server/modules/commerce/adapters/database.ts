import { Pool, type PoolClient } from "pg";
import {
  type Part,
  type Method,
  offerInput,
} from "../../../../../packages/contracts/commerce.js";
import type { z } from "zod";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
const db = new Pool({ allowExitOnIdle: true });
async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
interface Order {
  id: string;
  account_id: string;
  email: string;
  title: string;
  amount: number;
  currency: "RUB";
  parts: Part[];
}
export interface Attempt {
  id: string;
  order_id: string;
  connection: Method;
  method: string;
  external_id: string | null;
  status: string;
  payment_url: string | null;
  amount: number;
}
const purchaseKey = (account: string, offer: string) =>
  JSON.stringify([account, offer]);

export async function readConfirmedPurchase(
  query: TransactionQuery,
  account: string,
  offer: string,
) {
  // Read in a new statement after the lock wait so a racing commit is visible.
  await query("SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 39))", [
    purchaseKey(account, offer),
  ]);
  const result = await query(
    `SELECT 1 FROM commerce_orders o JOIN commerce_purchases p ON p.order_id = o.id
     WHERE o.account_id = $1 AND o.offer_id = $2 LIMIT 1`,
    [account, offer],
  );
  return result.rows.length > 0;
}
export async function offers() {
  return (
    await db.query<Order>("SELECT * FROM commerce_offers ORDER BY title,id")
  ).rows;
}
export async function publishOffer(input: z.infer<typeof offerInput>) {
  return (
    await db.query<{ id: string }>(
      "INSERT INTO commerce_offers(title,amount,parts) VALUES($1,$2,$3) RETURNING id",
      [input.title, input.amount, JSON.stringify(input.parts)],
    )
  ).rows[0];
}
export async function reserve(
  id: string,
  account: string,
  email: string,
  offer: string,
) {
  await db.query(
    `INSERT INTO commerce_orders(id,account_id,email,offer_id,title,amount,currency,parts)
 SELECT $1,$2,$3,id,title,amount,currency,parts FROM commerce_offers WHERE id=$4 ON CONFLICT DO NOTHING`,
    [id, account, email, offer],
  );
  return (
    await db.query<{ id: string }>(
      "SELECT id FROM commerce_orders WHERE id=$1 AND account_id=$2 AND offer_id=$3",
      [id, account, offer],
    )
  ).rows[0];
}
const blockingStates = ["unknown", "authorized"];
export async function orders(account: string) {
  return (
    await db.query<
      Order & {
        issued: boolean;
        paid: boolean;
        payments: number;
        state: string;
      }
    >(
      `SELECT o.id,o.title,o.amount,o.currency,o.parts,p.order_id IS NOT NULL AS paid,coalesce(p.issued,false) AS issued,
 (SELECT count(*)::int FROM commerce_payments m JOIN commerce_attempts a ON a.id=m.attempt_id WHERE a.order_id=o.id) AS payments,
 CASE WHEN p.issued THEN 'issued' WHEN p.order_id IS NOT NULL THEN 'paid' WHEN EXISTS(SELECT FROM commerce_attempts WHERE order_id=o.id AND status=ANY($2::text[])) THEN 'unknown' ELSE coalesce((SELECT CASE status WHEN 'unknown' THEN 'unknown' WHEN 'failed' THEN 'failed' ELSE 'awaiting' END FROM commerce_attempts WHERE order_id=o.id ORDER BY created_at DESC LIMIT 1),'awaiting') END AS state
 FROM commerce_orders o LEFT JOIN commerce_purchases p ON p.order_id=o.id WHERE o.account_id=$1 ORDER BY o.created_at DESC`,
      [account, blockingStates],
    )
  ).rows;
}
export async function startAttempt(
  order: string,
  account: string,
  connection: Method,
) {
  return transaction(async (c) => {
    const o = (
      await c.query<Order>(
        "SELECT * FROM commerce_orders WHERE id=$1 AND account_id=$2 FOR UPDATE",
        [order, account],
      )
    ).rows[0];
    if (
      !o ||
      (
        await c.query("SELECT FROM commerce_purchases WHERE order_id=$1", [
          order,
        ])
      ).rowCount
    )
      return null;
    const attempts = (
      await c.query<Attempt>(
        "SELECT * FROM commerce_attempts WHERE order_id=$1 AND status IN ('unknown','pending','authorized') ORDER BY created_at DESC",
        [order],
      )
    ).rows;
    if (attempts.some((a) => blockingStates.includes(a.status))) return null;
    const previous = attempts.find(
      (a) => a.connection === connection && a.payment_url,
    );
    if (previous)
      return { attempt: { ...previous, amount: o.amount }, fresh: false };
    const a = (
      await c.query<Attempt>(
        "INSERT INTO commerce_attempts(order_id,connection,method) VALUES($1,$2,$3) RETURNING *",
        [order, connection, connection === "tbank" ? "card" : "test-once"],
      )
    ).rows[0]!;
    return { attempt: { ...a, amount: o.amount }, fresh: true };
  });
}
export async function record(
  aid: string,
  connection: Method,
  external: string,
  amount: number,
  status: "pending" | "authorized" | "paid" | "failed",
  url?: string,
  additionalConfirmed = false,
) {
  return transaction(async (c) => {
    const a = (
      await c.query<Attempt & { account_id: string; offer_id: string }>(
        `SELECT a.*,o.amount,o.account_id,o.offer_id FROM commerce_attempts a JOIN commerce_orders o ON o.id=a.order_id WHERE a.id=$1 AND a.connection=$2 FOR UPDATE OF o,a`,
        [aid, connection],
      )
    ).rows[0];
    if (
      !a ||
      a.amount !== amount ||
      (a.external_id !== null &&
        a.external_id !== external &&
        !additionalConfirmed)
    )
      return false;
    const occupied = await c.query(
      "SELECT FROM commerce_attempts WHERE connection=$1 AND external_id=$2 AND id<>$3 UNION ALL SELECT FROM commerce_payments WHERE connection=$1 AND external_id=$2 AND attempt_id<>$3",
      [connection, external, aid],
    );
    if (occupied.rowCount) return false;
    await c.query(
      `UPDATE commerce_attempts SET external_id=coalesce(external_id,$2), status=CASE WHEN status='paid' THEN status WHEN $3='pending' AND status IN ('authorized','failed') THEN status ELSE $3 END, payment_url=coalesce($4,payment_url),checked_at=now() WHERE id=$1`,
      [aid, external, status, url ?? null],
    );
    if (status === "paid") {
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 39))", [
        purchaseKey(a.account_id, a.offer_id),
      ]);
      const fact = await c.query(
        "INSERT INTO commerce_payments(connection,external_id,attempt_id,amount) VALUES($1,$2,$3,$4) ON CONFLICT(connection,external_id) DO UPDATE SET amount=excluded.amount WHERE commerce_payments.attempt_id=excluded.attempt_id RETURNING attempt_id",
        [connection, external, aid, amount],
      );
      if (!fact.rowCount) throw Error("Conflicting bank reference");
      await c.query(
        "INSERT INTO commerce_purchases(order_id) VALUES($1) ON CONFLICT DO NOTHING",
        [a.order_id],
      );
    }
    return true;
  });
}
export async function nextRecheck() {
  return (
    await db.query<Attempt>(`WITH chosen AS (SELECT id FROM commerce_attempts WHERE status IN ('unknown','authorized','pending') AND checked_at<now()-interval '15 seconds' ORDER BY checked_at LIMIT 1 FOR UPDATE SKIP LOCKED)
 UPDATE commerce_attempts a SET checked_at=now() FROM chosen,commerce_orders o WHERE a.id=chosen.id AND o.id=a.order_id RETURNING a.*,o.amount`)
  ).rows[0];
}
export async function issueNext(
  grant: (
    id: string,
    account: string,
    paid: string,
    parts: Part[],
  ) => Promise<void>,
) {
  return transaction(async (c) => {
    const o = (
      await c.query<Order & { paid_at: string }>(
        `SELECT o.*,p.paid_at::text AS paid_at FROM commerce_purchases p JOIN commerce_orders o ON o.id=p.order_id WHERE NOT p.issued ORDER BY p.paid_at LIMIT 1 FOR UPDATE OF p SKIP LOCKED`,
      )
    ).rows[0];
    if (o) {
      await grant(o.id, o.account_id, o.paid_at, o.parts);
      await c.query(
        "UPDATE commerce_purchases SET issued=true WHERE order_id=$1",
        [o.id],
      );
    }
  });
}
export async function mailNext(send: (o: Order) => Promise<void>) {
  return transaction(async (c) => {
    const o = (
      await c.query<Order>(
        `SELECT o.* FROM commerce_purchases p JOIN commerce_orders o ON o.id=p.order_id WHERE p.issued AND p.mail_state='pending' AND p.mail_after<=now() ORDER BY p.mail_after LIMIT 1 FOR UPDATE OF p SKIP LOCKED`,
      )
    ).rows[0];
    if (!o) return;
    try {
      await send(o);
    } catch {
      await c.query(
        "UPDATE commerce_purchases SET mail_after=now()+interval '30 seconds' WHERE order_id=$1",
        [o.id],
      );
      return;
    }
    await c.query(
      "UPDATE commerce_purchases SET mail_state='sent' WHERE order_id=$1",
      [o.id],
    );
  });
}
export async function paymentFacts() {
  return (
    await db.query(
      "SELECT a.order_id,m.connection,m.external_id,m.amount,m.confirmed_at FROM commerce_payments m JOIN commerce_attempts a ON a.id=m.attempt_id ORDER BY m.confirmed_at DESC LIMIT 200",
    )
  ).rows as unknown[];
}

export async function recordMissing(id: string) {
  await db.query(
    "UPDATE commerce_attempts SET status='failed' WHERE id=$1 AND status='unknown' AND external_id IS NULL AND created_at<now()-interval '2 minutes'",
    [id],
  );
}
