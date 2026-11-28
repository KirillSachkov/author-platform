import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import {
  botReply,
  type BotReply,
  type TelegramEvent,
} from "../../../../../packages/contracts/telegram.js";
import { database } from "./database.js";

export const botIdentity = () => process.env.TELEGRAM_BOT_ID ?? "controlled";
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
interface Attempt {
  id: string;
  purpose: "link" | "login";
  account_id: string | null;
  state: "pending" | "approved" | "cancelled" | "conflict" | "consumed";
  telegram_id: string | null;
  expired: boolean;
}
// Better Auth uses its own pool to issue a session while these transactions hold the attempt lock.
const transactions = new Pool({
  max: 4,
  connectionTimeoutMillis: 5000,
  allowExitOnIdle: true,
});
async function transaction<T>(
  operation: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const db = await transactions.connect();
  try {
    await db.query("BEGIN");
    const result = await operation(db);
    await db.query("COMMIT");
    return result;
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    db.release();
  }
}
export async function linkedTelegram(accountId: string) {
  const result = await database.query<{ telegram_id: string }>(
    "SELECT telegram_id FROM identity.telegram_link WHERE account_id=$1 AND bot=$2",
    [accountId, botIdentity()],
  );
  return result.rows[0]?.telegram_id;
}
export async function beginTelegram(
  purpose: "link" | "login",
  accountId: string | null,
  email?: string,
) {
  const attemptId = randomUUID(),
    browserSecret = randomBytes(32).toString("base64url"),
    token = randomBytes(24).toString("base64url");
  await database.query(
    "DELETE FROM identity.telegram_attempt WHERE expires < now() - interval '1 day'",
  );
  await database.query(
    `INSERT INTO identity.telegram_attempt(id,purpose,account_id,bot,secret_hash,start_hash)
    VALUES($1,$2,COALESCE($3,(SELECT id FROM identity."user" WHERE email=$7 AND "emailVerified")),$4,$5,$6)`,
    [
      attemptId,
      purpose,
      accountId,
      botIdentity(),
      digest(browserSecret),
      digest(token),
      email ?? null,
    ],
  );
  const base =
    botIdentity() === "controlled"
      ? "https://telegram.invalid/"
      : "https://t.me/" + process.env.TELEGRAM_BOT_USERNAME;
  return { attemptId, browserSecret, botUrl: base + "?start=" + token };
}
const decline: BotReply = {
  kind: "message",
  text: "Этот запрос недоступен. Начни заново в исходной вкладке.",
};
async function decide(db: PoolClient, event: TelegramEvent): Promise<BotReply> {
  if (event.action === "material") return { kind: "material" };
  const lookup =
    event.action === "start"
      ? await db.query<Attempt>(
          "SELECT *, expires<=clock_timestamp() AS expired FROM identity.telegram_attempt WHERE start_hash=$1 AND bot=$2 FOR UPDATE",
          [digest(event.token), botIdentity()],
        )
      : await db.query<Attempt>(
          "SELECT *, expires<=clock_timestamp() AS expired FROM identity.telegram_attempt WHERE id=$1 AND bot=$2 FOR UPDATE",
          [event.attemptId, botIdentity()],
        );
  const row = lookup.rows[0];
  if (
    !row ||
    row.expired ||
    row.state !== "pending" ||
    (row.telegram_id && row.telegram_id !== event.telegramId)
  )
    return decline;
  if (event.action === "start") {
    if (
      row.purpose === "login" &&
      !(await matchesLink(db, row.account_id, event.telegramId))
    )
      return decline;
    await db.query(
      "UPDATE identity.telegram_attempt SET telegram_id=$2 WHERE id=$1",
      [row.id, event.telegramId],
    );
    return { kind: "prompt", purpose: row.purpose, attemptId: row.id };
  }
  if (row.telegram_id !== event.telegramId) return decline;
  const approved = event.action === "approve";
  await db.query("UPDATE identity.telegram_attempt SET state=$2 WHERE id=$1", [
    row.id,
    approved ? "approved" : "cancelled",
  ]);
  return {
    kind: "message",
    text: approved
      ? "Подтверждено. Вернись в исходную вкладку."
      : "Запрос отменён.",
  };
}
export async function receiveTelegram(event: TelegramEvent) {
  return transaction(async (db) => {
    await db.query(
      "DELETE FROM identity.telegram_receipt WHERE received < now() - interval '8 days'",
    );
    const claimed = await db.query(
      "INSERT INTO identity.telegram_receipt(bot,update_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
      [botIdentity(), event.updateId],
    );
    if (!claimed.rowCount) {
      const prior = await db.query<{ reply: unknown; delivered: boolean }>(
        "SELECT reply,delivered FROM identity.telegram_receipt WHERE bot=$1 AND update_id=$2",
        [botIdentity(), event.updateId],
      );
      return prior.rows[0]?.delivered
        ? null
        : botReply.parse(prior.rows[0]?.reply);
    }
    const reply = await decide(db, event);
    await db.query(
      "UPDATE identity.telegram_receipt SET reply=$3 WHERE bot=$1 AND update_id=$2",
      [botIdentity(), event.updateId, JSON.stringify(reply)],
    );
    return reply;
  });
}
async function matchesLink(
  db: PoolClient,
  accountId: string | null,
  telegramId: string,
) {
  const result = await db.query(
    "SELECT 1 FROM identity.telegram_link WHERE account_id=$1 AND telegram_id=$2 AND bot=$3 FOR SHARE",
    [accountId, telegramId, botIdentity()],
  );
  return result.rowCount === 1;
}
export async function browserTelegram(
  action: "status" | "cancel" | "complete",
  id: string,
  secret: string,
  accountId: string | null,
  issueSession: (id: string) => Promise<Response>,
) {
  return transaction(async (db) => {
    const result = await db.query<Attempt>(
      "SELECT *, expires<=clock_timestamp() AS expired FROM identity.telegram_attempt WHERE id=$1 AND secret_hash=$2 AND bot=$3 FOR UPDATE",
      [id, digest(secret), botIdentity()],
    );
    const row = result.rows[0];
    if (!row || (row.purpose === "link" && row.account_id !== accountId))
      return Response.json({ error: "invalid_attempt" }, { status: 403 });
    const state =
      row.expired && ["pending", "approved"].includes(row.state)
        ? "expired"
        : row.state;
    if (action === "status")
      return Response.json({
        state,
        telegramId: state === "approved" ? row.telegram_id : null,
      });
    if (
      action === "cancel" &&
      ["pending", "approved", "cancelled"].includes(state)
    ) {
      await db.query(
        "UPDATE identity.telegram_attempt SET state='cancelled' WHERE id=$1",
        [id],
      );
      return Response.json({ ok: true });
    }
    if (
      action !== "complete" ||
      state !== "approved" ||
      !row.account_id ||
      !row.telegram_id
    )
      return Response.json({ error: state }, { status: 409 });
    if (row.purpose === "link") {
      await db.query(
        "INSERT INTO identity.telegram_link(account_id,telegram_id,bot) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
        [row.account_id, row.telegram_id, botIdentity()],
      );
    }
    if (!(await matchesLink(db, row.account_id, row.telegram_id))) {
      await db.query(
        "UPDATE identity.telegram_attempt SET state='conflict' WHERE id=$1",
        [id],
      );
      return Response.json({ error: "conflict" }, { status: 409 });
    }
    const response =
      row.purpose === "login"
        ? await issueSession(row.account_id)
        : Response.json({ ok: true });
    if (!response.ok) throw new Error("Session unavailable");
    await db.query(
      "UPDATE identity.telegram_attempt SET state='consumed' WHERE id=$1",
      [id],
    );
    return response;
  });
}

export async function acknowledgeTelegram(updateId: number) {
  await database.query(
    "UPDATE identity.telegram_receipt SET delivered=true WHERE bot=$1 AND update_id=$2",
    [botIdentity(), updateId],
  );
}
