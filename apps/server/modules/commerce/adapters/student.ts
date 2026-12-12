import { Pool } from "pg";
import { transaction, refreshSupportClubPeriod } from "./database.js";
import type { Part } from "../../../../../packages/contracts/commerce.js";
import type { SupportCommand } from "../../../../../packages/contracts/support.js";
import { grantPurchase, setPurchaseRevocation } from "../../access/index.js";

const db = new Pool({ allowExitOnIdle: true });
export async function studentRecords(account: string) {
  const [purchases, manual, offers, history, payments, subscriptions, changes] =
    await Promise.all([
      db.query<{ id: string; title: string; revoked: boolean }>(
        `SELECT o.id,o.title,p.revoked_at IS NOT NULL AS revoked FROM commerce_orders o JOIN commerce_purchases p ON p.order_id=o.id WHERE o.account_id=$1 ORDER BY p.paid_at DESC,o.id`,
        [account],
      ),
      db.query<{ id: string; title: string; revoked: boolean }>(
        `SELECT m.id,m.title,m.offer_id AS offer,coalesce(b.starts_at,m.created_at) AS "startsAt",coalesce(b.reason,'По условиям предложения') AS reason,m.revoked_at IS NOT NULL AS revoked FROM commerce_manual_bases m LEFT JOIN commerce_grant_batches b ON b.request_key=m.batch WHERE account_id=$1 ORDER BY m.created_at DESC,m.id`,
        [account],
      ),
      db.query<{ id: string; title: string }>(
        "SELECT id,title FROM commerce_offers ORDER BY title,id",
      ),
      db.query<{ kind: string; at: string; state: string }>(
        `SELECT m.kind,m.created_at::text AS at,m.state FROM commerce_support_messages m LEFT JOIN commerce_orders o ON o.id=m.order_id WHERE coalesce(m.account_id,o.account_id)=$1
 UNION ALL SELECT 'manual_grant',created_at::text,'delivered' FROM commerce_manual_bases WHERE account_id=$1
 UNION ALL SELECT 'manual_revoke',revoked_at::text,'delivered' FROM commerce_manual_bases WHERE account_id=$1 AND revoked_at IS NOT NULL ORDER BY at DESC LIMIT 100`,
        [account],
      ),
      db.query(
        `SELECT a.order_id AS "order",m.amount,m.confirmed_at AS at,f.status AS refund
 FROM commerce_payments m JOIN commerce_attempts a ON a.id=m.attempt_id JOIN commerce_orders o ON o.id=a.order_id
 LEFT JOIN commerce_refunds f ON f.connection=m.connection AND f.external_id=m.external_id
 WHERE o.account_id=$1 ORDER BY m.confirmed_at DESC,a.id`,
        [account],
      ),
      db.query(
        `SELECT parent_attempt AS id,state,amount,agreed_on AS agreed,stopped_at AS stopped,
 CASE WHEN state='active' THEN next_due END AS "nextDue" FROM commerce_club_consents WHERE account_id=$1 ORDER BY agreed_on DESC`,
        [account],
      ),
      db.query(
        `SELECT m.id AS basis,m.title,b.created_at AS at,b.actor,b.reason,
 CASE WHEN m.batch=b.request_key THEN 'manual_grant' ELSE 'manual_extend' END AS kind,entry->>'expires' AS expires
 FROM commerce_grant_batches b CROSS JOIN LATERAL jsonb_array_elements(b.issued) entry
 JOIN commerce_manual_bases m ON m.id=(entry->>'basis')::uuid
 WHERE m.account_id=$1 AND b.issued @> jsonb_build_array(jsonb_build_object('accountId',$1::text))
 UNION ALL SELECT id,title,created_at,NULL,'По условиям предложения','manual_grant',NULL FROM commerce_manual_bases WHERE account_id=$1 AND batch IS NULL
 UNION ALL SELECT id,title,revoked_at,revoked_by,NULL,'manual_revoke',NULL FROM commerce_manual_bases WHERE account_id=$1 AND revoked_at IS NOT NULL ORDER BY at DESC,basis`,
        [account],
      ),
    ]);
  return {
    payments: payments.rows,
    subscriptions: subscriptions.rows,
    changes: changes.rows,
    purchases: purchases.rows,
    manual: manual.rows,
    offers: offers.rows,
    history: history.rows,
  };
}
export function changeBasis(
  account: string,
  c: Extract<SupportCommand, { action: "grant" | "revoke" }>,
  actor: string,
) {
  return transaction(async (client) => {
    if (c.action === "grant") {
      const offer = (
        await client.query<{ parts: Part[]; title: string }>(
          "SELECT parts,title FROM commerce_offers WHERE id=$1",
          [c.offer],
        )
      ).rows[0];
      if (!offer) return null;
      const inserted = await client.query<{ id: string; created: string }>(
        `INSERT INTO commerce_manual_bases(request_key,account_id,offer_id,title) VALUES($1,$2,$3,$4)
    ON CONFLICT(request_key) DO NOTHING RETURNING id,created_at::text AS created`,
        [c.idempotencyKey, account, c.offer, offer.title],
      );
      const basis = inserted.rows[0];
      if (basis) {
        await grantPurchase(
          basis.id,
          account,
          basis.created,
          offer.parts,
          client,
        );
        if (offer.parts.some((p) => p.kind === "club"))
          await refreshSupportClubPeriod(client, account);
        return { basis: basis.id };
      }
      const previous = await client.query<{ basis: string }>(
        "SELECT id AS basis FROM commerce_manual_bases WHERE request_key=$1 AND account_id=$2 AND offer_id=$3",
        [c.idempotencyKey, account, c.offer],
      );
      return previous.rows[0] ?? null;
    }
    const manual = await client.query<{
      revoked_at: Date | null;
      club: boolean;
    }>(
      `SELECT m.revoked_at,o.parts @> '[{"kind":"club"}]' AS club FROM commerce_manual_bases m JOIN commerce_offers o ON o.id=m.offer_id WHERE m.account_id=$1 AND m.id=$2 FOR UPDATE OF m`,
      [account, c.basis],
    );
    if (!manual.rows[0]) return null;
    if (!manual.rows[0].revoked_at) {
      await setPurchaseRevocation(client, c.basis, true);
      if (manual.rows[0].club) await refreshSupportClubPeriod(client, account);
      await client.query(
        "UPDATE commerce_manual_bases SET revoked_at=now(),revoked_by=$2 WHERE id=$1",
        [c.basis, actor],
      );
    }
    return { basis: c.basis };
  });
}
export async function preferences(update?: {
  sales: boolean;
  renewals: boolean;
}) {
  const result = update
    ? await db.query(
        "UPDATE commerce_owner_preferences SET sales=$1,renewals=$2 RETURNING sales,renewals",
        [update.sales, update.renewals],
      )
    : await db.query("SELECT sales,renewals FROM commerce_owner_preferences");
  return result.rows[0] as { sales: boolean; renewals: boolean };
}
export async function queueReminder(
  account: string,
  order: string | undefined,
  key: string,
  group?: string,
) {
  const kind = group ? "group_reminder" : "link_email";
  await db.query(
    "INSERT INTO commerce_support_messages(id,order_id,kind,target,account_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING",
    [key, order ?? null, kind, group ?? null, account],
  );
  return (
    await db.query<{ state: string }>(
      `SELECT m.state FROM commerce_support_messages m LEFT JOIN commerce_orders o ON o.id=m.order_id
       WHERE m.id=$1 AND m.kind=$2 AND m.target IS NOT DISTINCT FROM $3::uuid AND coalesce(m.account_id,o.account_id)=$4`,
      [key, kind, group ?? null, account],
    )
  ).rows[0];
}
interface Message {
  id: string;
  order: string | null;
  account: string;
  title: string;
  kind: string;
  target: string | null;
}
async function claimMessage(id: string) {
  // An interrupted process leaves an uncertain receipt. Retrying an uncertain provider send could duplicate it.
  return (
    await db.query<Message>(
      `WITH next AS(SELECT m.id,m.order_id,coalesce(m.account_id,o.account_id) AS account,coalesce(o.title,'Карточка ученика') AS title FROM commerce_support_messages m LEFT JOIN commerce_orders o ON o.id=m.order_id WHERE m.state='pending' AND m.id=$1 FOR UPDATE OF m SKIP LOCKED)
 UPDATE commerce_support_messages m SET state='unknown' FROM next WHERE m.id=next.id RETURNING m.id,next.order_id AS "order",next.title,next.account,m.kind,m.target`,
      [id],
    )
  ).rows[0];
}
async function finishMessage(id: string, state: string) {
  await db.query(
    `WITH receipt AS (
    UPDATE commerce_support_messages SET state=$2 WHERE id=$1 RETURNING id,order_id,account_id,kind,state
  ) INSERT INTO commerce_support_messages(order_id,account_id,kind,target)
    SELECT order_id,account_id,'delivery_failure',id FROM receipt WHERE kind IN ('link_email','group_reminder') AND state IN ('rejected','unknown')
    ON CONFLICT DO NOTHING`,
    [id, state],
  );
  return { state };
}
async function messageState(id: string) {
  return (
    await db.query<{ state: string }>(
      "SELECT state FROM commerce_support_messages WHERE id=$1",
      [id],
    )
  ).rows[0];
}

export async function dispatchMessage(
  id: string | undefined,
  send: (job: Message) => Promise<string>,
) {
  const key =
    id ??
    (
      await db.query<{ id: string }>(
        "SELECT id FROM commerce_support_messages WHERE state='pending' ORDER BY created_at,id LIMIT 1",
      )
    ).rows[0]?.id;
  if (!key) return;
  // Serialize retries with the live sender. Its durable claim remains uncertain after a crash.
  return transaction(async (client) => {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1,68))",
      [key],
    );
    const job = await claimMessage(key);
    return job ? finishMessage(key, await send(job)) : messageState(key);
  });
}
