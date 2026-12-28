import { Pool } from "pg";
import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";
import { bindingForAttempt } from "./card-refusals.js";
import {
  supportDetail,
  supportList,
  type SupportCommand,
} from "../../../../../packages/contracts/support.js";
const db = guarded(new Pool(poolSettings(2)));
const summaryColumns = `o.id,o.title,o.email,o.amount,o.currency,
  p.order_id IS NOT NULL AS paid,
  coalesce(p.issued AND p.revoked_at IS NULL,false) AS issued,
  p.revoked_at IS NOT NULL AS refunded`;
const orders =
  "FROM commerce_orders o LEFT JOIN commerce_purchases p ON p.order_id=o.id";
const pageSize = 25;
export async function listSupport(
  command: Extract<SupportCommand, { action: "list" }>,
) {
  const result = await db.query<{ id: string }>(
    `SELECT ${summaryColumns} ${orders}
 WHERE ($1::uuid IS NULL OR (o.created_at,o.id)<(SELECT created_at,id FROM commerce_orders WHERE id=$1))
 AND ($2='' OR strpos(lower(o.email),lower($2))>0 OR strpos(lower(o.title),lower($2))>0 OR o.id::text=$2 OR o.account_id=$2 OR EXISTS (
   SELECT FROM commerce_attempts a LEFT JOIN commerce_payments m ON m.attempt_id=a.id
   LEFT JOIN commerce_support_receipts r ON r.attempt_id=a.id
   WHERE a.order_id=o.id AND ($2=a.id::text OR $2=a.external_id OR $2=m.external_id OR $2=r.receipt_id)))
 AND CASE $3::text WHEN 'awaiting' THEN p.order_id IS NULL WHEN 'paid' THEN p.order_id IS NOT NULL
 WHEN 'issued' THEN p.issued AND p.revoked_at IS NULL WHEN 'refunded' THEN EXISTS (
 SELECT FROM commerce_refunds f JOIN commerce_attempts a ON a.id=f.attempt_id WHERE a.order_id=o.id AND f.status='confirmed')
 WHEN 'receipt_missing' THEN EXISTS (
 SELECT FROM commerce_attempts a JOIN commerce_payments m ON m.attempt_id=a.id
 LEFT JOIN commerce_support_receipts r ON r.connection=m.connection AND r.external_id=m.external_id AND r.kind='payment'
 LEFT JOIN commerce_refunds f ON f.connection=m.connection AND f.external_id=m.external_id
 LEFT JOIN commerce_support_receipts rr ON rr.connection=m.connection AND rr.external_id=m.external_id AND rr.kind='refund'
 WHERE a.order_id=o.id AND (r.status IS DISTINCT FROM 'issued' OR (f.status='confirmed' AND rr.status IS DISTINCT FROM 'issued')))
 ELSE true END ORDER BY o.created_at DESC,o.id DESC LIMIT $4`,
    [
      command.cursor ?? null,
      command.query ?? "",
      command.status ?? null,
      pageSize + 1,
    ],
  );
  const page = result.rows.slice(0, pageSize);
  return supportList.parse({
    orders: page,
    nextCursor: result.rows.length > pageSize ? page.at(-1)?.id : null,
  });
}
export async function readSupport(id: string, clubTerms = false) {
  const client = await db.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const order = (
      await client.query<Record<string, unknown>>(
        `SELECT ${summaryColumns},o.account_id AS "accountId",o.parts ${orders} WHERE o.id=$1`,
        [id],
      )
    ).rows[0];
    if (!order) {
      await client.query("COMMIT");
      return null;
    }
    const attempts = await client.query(
      `SELECT a.id,method,to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt",connection,external_id AS "externalId",status,(s.snapshot->'quote') || jsonb_build_object('acceptedAt',s.accepted_at,'parts',s.snapshot->'parts') AS acceptance${
        clubTerms
          ? `,
 ${bindingForAttempt} AS binding`
          : ""
      }
 FROM commerce_attempts a LEFT JOIN commerce_purchase_acceptances s ON s.id=a.acceptance_id WHERE a.order_id=$1 ORDER BY created_at,a.id`,
      [id],
    );
    const payments = await client.query(
      `SELECT m.connection,m.external_id AS "externalId",m.amount,m.attempt_id AS "attemptId",
 to_char(m.confirmed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "confirmedAt",CASE WHEN f.status='confirmed' AND f.requested_at IS NULL THEN 'observed' ELSE f.status END AS "refundStatus"
 FROM commerce_payments m JOIN commerce_attempts a ON a.id=m.attempt_id LEFT JOIN commerce_refunds f ON f.connection=m.connection AND f.external_id=m.external_id
 WHERE a.order_id=$1 ORDER BY m.confirmed_at,m.external_id`,
      [id],
    );
    const receipts = await client.query(
      `SELECT r.connection,r.external_id AS "externalId",r.receipt_id AS "documentId",r.kind,r.status,r.receipt_url AS url
 FROM commerce_support_receipts r JOIN commerce_attempts a ON a.id=r.attempt_id WHERE a.order_id=$1 ORDER BY r.updated_at,r.external_id,r.kind`,
      [id],
    );
    await client.query("COMMIT");
    return supportDetail.parse({
      order,
      attempts: attempts.rows,
      payments: payments.rows,
      receipts: receipts.rows,
    });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Confirmed payments and club subscriptions of all buyers, for the author's reports. */
export async function salesFacts() {
  const [payments, subscriptions] = await Promise.all([
    db.query<{
      order: string;
      account: string;
      title: string;
      amount: number;
      at: Date;
      refunded: boolean;
      club: boolean;
      renewal: boolean;
    }>(
      `SELECT o.id AS "order",o.account_id AS account,o.title,m.amount,m.confirmed_at AS at,
         EXISTS(SELECT FROM commerce_refunds f WHERE f.connection=m.connection AND f.external_id=m.external_id AND f.status='confirmed') AS refunded,
         o.parts @> '[{"kind":"club"}]' AS club,a.method='card-renewal' AS renewal
       FROM commerce_payments m JOIN commerce_attempts a ON a.id=m.attempt_id JOIN commerce_orders o ON o.id=a.order_id
       ORDER BY m.confirmed_at DESC,o.id`,
    ),
    db.query<{
      account: string;
      state: string;
      amount: number;
      stopped: Date | null;
      paid: boolean;
    }>(
      `SELECT s.account_id AS account,s.state,s.amount,s.stopped_at AS stopped,
         EXISTS(SELECT FROM commerce_payments p WHERE p.attempt_id=s.parent_attempt) AS paid
       FROM commerce_club_consents s WHERE s.state<>'pending' AND NOT s.checkout_aborted ORDER BY s.agreed_on DESC`,
    ),
  ]);
  return { payments: payments.rows, subscriptions: subscriptions.rows };
}
