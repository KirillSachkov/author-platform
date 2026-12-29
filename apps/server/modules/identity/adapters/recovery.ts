import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { normalizedEmail } from "../../../../../packages/contracts/identity.js";
import {
  emailLock,
  identityTransaction,
  withDeliveryReservation,
} from "./database.js";
import { codeLifetimeMinutes, codeNote, sendContactMail } from "./mail.js";

const beginInput = z.strictObject({
  idempotencyKey: z.uuid(),
  email: normalizedEmail,
  independentlyVerified: z.literal(true),
});
const confirmation = z.strictObject({
  id: z.uuid(),
  code: z.string().regex(/^\d{6}$/),
});

interface Recovery {
  id: string;
  account_id: string;
  old_email: string | null;
  new_email: string;
  contact_version: number;
  telegram_links: string;
  code_hash: string;
  state: "pending" | "done" | "conflict";
  expired: boolean;
}

function error(status: number, error: string) {
  return Response.json({ error }, { status });
}

type RecoveryStatus = Pick<Recovery, "id" | "state" | "expired">;

function status(row: RecoveryStatus) {
  if (row.state === "conflict") return error(409, "conflict");
  if (row.state === "pending" && row.expired) return error(409, "expired");
  return Response.json({ id: row.id, state: row.state });
}

function recoveryMac(value: string) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("Missing identity secret");
  return createHmac("sha256", secret).update(value).digest();
}

function hashCode(id: string, code: string) {
  return recoveryMac(`recovery/${id}/${code}`);
}

function deliveryCode(id: string) {
  const value = recoveryMac(`recovery-delivery/${id}`).readUIntBE(0, 6);
  return String(value % 1_000_000).padStart(6, "0");
}

async function telegramSnapshot(db: PoolClient, accountId: string) {
  const { rows } = await db.query<{ links: string }>(
    `SELECT COALESCE(jsonb_object_agg(bot, telegram_id), '{}'::jsonb)::text AS links
     FROM identity.telegram_link WHERE account_id=$1`,
    [accountId],
  );
  return rows[0]?.links ?? "{}";
}

function recoveryLink(id: string) {
  const path = `/account/recovery?id=${id}`;
  const origin =
    process.env.RECOVERY_PUBLIC_ORIGIN ||
    process.env.BETTER_AUTH_URL ||
    process.env.COMMERCE_ORIGIN;
  return origin ? new URL(path, origin).href : path;
}

export async function beginRecovery(
  authorAccountId: string,
  accountId: string,
  input: unknown,
) {
  const parsed = beginInput.safeParse(input);
  if (!parsed.success) return error(400, "invalid_request");
  const { idempotencyKey, email } = parsed.data;
  const recovery = await identityTransaction(async (db) => {
    const author = await db.query(
      "SELECT 1 FROM identity.author WHERE user_id=$1",
      [authorAccountId],
    );
    if (!author.rowCount || authorAccountId === accountId)
      return error(403, "forbidden");
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 38))", [
      `${authorAccountId}/${idempotencyKey}`,
    ]);
    const {
      rows: [prior],
    } = await db.query<Pick<Recovery, "id" | "account_id" | "new_email">>(
      `SELECT id, account_id, new_email FROM identity.account_recovery
       WHERE author_id=$1 AND idempotency_key=$2`,
      [authorAccountId, idempotencyKey],
    );
    if (prior)
      return prior.account_id === accountId && prior.new_email === email
        ? prior.id
        : error(409, "conflict");

    const {
      rows: [account],
    } = await db.query<{
      email: string | null;
      contact_version: number;
      occupied: boolean;
    }>(
      `SELECT email, contact_version,
              EXISTS (SELECT 1 FROM identity."user" WHERE email=$2) AS occupied
       FROM identity."user" WHERE id=$1
         AND ("emailVerified" OR (email IS NULL AND EXISTS (
           SELECT 1 FROM identity.telegram_link WHERE account_id=$1)))
         AND NOT EXISTS (SELECT 1 FROM identity.author WHERE user_id=$1)`,
      [accountId, email],
    );
    if (!account) return error(404, "not_found");
    if (account.occupied) return error(409, "conflict");
    const links = await telegramSnapshot(db, accountId);
    const id = randomUUID();
    await db.query(
      `INSERT INTO identity.account_recovery
         (id, author_id, idempotency_key, account_id, old_email, new_email, contact_version, telegram_links, code_hash, expires)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,clock_timestamp()+$10::integer*interval '1 minute')`,
      [
        id,
        authorAccountId,
        idempotencyKey,
        accountId,
        account.email,
        email,
        account.contact_version,
        links,
        hashCode(id, deliveryCode(id)).toString("hex"),
        codeLifetimeMinutes,
      ],
    );
    return id;
  });
  return typeof recovery === "string" ? deliverRecovery(recovery) : recovery;
}

function deliverRecovery(id: string) {
  // SMTP can accept a message even if its acknowledgement is lost. The
  // committed challenge remains usable, and resending uses the same proof.
  return identityTransaction(async (db) => {
    const {
      rows: [row],
    } = await db.query<
      RecoveryStatus & { new_email: string; delivered: boolean }
    >(
      `SELECT id, state, new_email, delivered_at IS NOT NULL AS delivered, expired
       FROM identity.recovery_challenges WHERE id=$1 FOR UPDATE`,
      [id],
    );
    if (!row) return error(404, "not_found");
    const ready = status(row);
    if (!ready.ok || row.state === "done" || row.delivered) return ready;
    const delivery = await withDeliveryReservation(
      "recovery/",
      row.new_email,
      async () => {
        await sendContactMail(row.new_email, {
          subject: "Подтверждение восстановления кабинета",
          parts: [
            { code: deliveryCode(id) },
            "Открой страницу восстановления и введи этот код.",
            {
              button: {
                label: "Восстановить кабинет",
                url: recoveryLink(id),
              },
            },
            { note: codeNote },
          ],
        });
      },
    );
    if (delivery === "limited") return error(429, "rate_limited");
    if (delivery === "failed") return error(503, "delivery_failed");
    await db.query(
      `UPDATE identity.account_recovery
       SET delivered_at=clock_timestamp(), expires=clock_timestamp()+$2::integer*interval '1 minute'
       WHERE id=$1`,
      [id, codeLifetimeMinutes],
    );
    return ready;
  });
}

async function applyRecovery(db: PoolClient, row: Recovery) {
  // Keep the account mapping stable while any in-flight email login finishes.
  for (const email of [row.old_email, row.new_email].sort())
    if (email !== null) await db.query(emailLock, [email]);
  await db.query("LOCK TABLE identity.author IN SHARE MODE");
  const account = await db.query(
    `SELECT 1 FROM identity."user" WHERE id=$1 AND email IS NOT DISTINCT FROM $2 AND contact_version=$3
       AND ("emailVerified" OR email IS NULL) AND NOT EXISTS (SELECT 1 FROM identity.author WHERE user_id=$1)
     FOR UPDATE`,
    [row.account_id, row.old_email, row.contact_version],
  );
  if (
    !account.rowCount ||
    (await telegramSnapshot(db, row.account_id)) !== row.telegram_links
  )
    return false;

  await db.query("SAVEPOINT apply_recovery");
  try {
    await db.query(
      `UPDATE identity."user" SET email=$2, "emailVerified"=true, "updatedAt"=now(), contact_version=contact_version+1 WHERE id=$1`,
      [row.account_id, row.new_email],
    );
  } catch (err) {
    if (!(err instanceof Error && "code" in err && err.code === "23505"))
      throw err;
    await db.query("ROLLBACK TO SAVEPOINT apply_recovery");
    return false;
  }
  await db.query(
    `WITH unlinked AS (
       DELETE FROM identity.telegram_link WHERE account_id=$1 RETURNING account_id,bot,telegram_id
     )
     INSERT INTO identity.membership_reconciliation (change_id,account_id,bot,previous_telegram)
       SELECT gen_random_uuid(),account_id,bot,telegram_id FROM unlinked`,
    [row.account_id],
  );
  await db.query('DELETE FROM identity.session WHERE "userId"=$1', [
    row.account_id,
  ]);
  return true;
}

export function confirmRecovery(input: unknown) {
  const parsed = confirmation.safeParse(input);
  if (!parsed.success) return Promise.resolve(error(400, "invalid_request"));
  const { id, code } = parsed.data;
  return identityTransaction(async (db) => {
    const {
      rows: [row],
    } = await db.query<Recovery>(
      `SELECT id, account_id, old_email, new_email, contact_version, code_hash, state,
              telegram_links::text AS telegram_links, expired
       FROM identity.recovery_challenges WHERE id=$1 FOR UPDATE`,
      [id],
    );
    if (!row) return error(400, "invalid_code");
    const ready = status(row);
    if (!ready.ok) return ready;
    if (
      !timingSafeEqual(Buffer.from(row.code_hash, "hex"), hashCode(id, code))
    ) {
      if (row.state === "pending")
        await db.query(
          "UPDATE identity.account_recovery SET failures=failures+1 WHERE id=$1",
          [id],
        );
      return error(400, "invalid_code");
    }
    if (row.state === "done") return ready;
    row.state = (await applyRecovery(db, row)) ? "done" : "conflict";
    await db.query(
      "UPDATE identity.account_recovery SET state=$2 WHERE id=$1",
      [id, row.state],
    );
    return status(row);
  });
}
