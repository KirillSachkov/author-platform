import { createHmac, createHash, randomBytes, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { CompiledQuery, type Transaction } from "kysely";
import {
  botReply,
  confirmationCode,
  type BotReply,
  type TelegramEvent,
  type TelegramProof,
} from "../../../../../packages/contracts/telegram.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { database, identityConnection as connection } from "./database.js";

export const botIdentity = () => process.env.TELEGRAM_BOT_ID ?? "controlled";
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
interface Attempt {
  id: string;
  purpose: "link" | "login" | "change-current" | "change-next";
  account_id: string | null;
  target_id: string | null;
  state: "pending" | "approved" | "cancelled" | "conflict" | "consumed";
  telegram_id: string | null;
  expired: boolean;
  contact_version: number;
  identify_by_bot: boolean;
}
type TelegramTransaction = Transaction<unknown>;
function query<Row = unknown>(
  db: TelegramTransaction,
  statement: string,
  parameters: unknown[] = [],
) {
  return db.executeQuery<Row>(CompiledQuery.raw(statement, parameters));
}
export async function linkedTelegram(accountId: string) {
  const result = await database.query<{ telegram_id: string }>(
    "SELECT telegram_id FROM identity.telegram_link WHERE account_id=$1 AND bot=$2",
    [accountId, botIdentity()],
  );
  return result.rows[0]?.telegram_id;
}
export async function profileTelegram(
  accountId: string,
  attempt: string | null,
) {
  const { rows } = await database.query<{
    telegram_id: string;
    login_name: string | null;
    id: string | null;
  }>(
    `SELECT l.telegram_id, a.id, a.login_name
       FROM identity.telegram_link l
       LEFT JOIN identity.telegram_attempt a ON a.id=$3 AND a.account_id=l.account_id
         AND a.bot=l.bot AND a.telegram_id=l.telegram_id AND a.purpose='login' AND a.state='consumed'
       WHERE l.account_id=$1 AND l.bot=$2`,
    [accountId, botIdentity(), attempt],
  );
  const link = rows[0];
  return {
    telegramId: link?.telegram_id ?? null,
    ...(link?.id ? { loginName: link.login_name } : {}),
  };
}
export async function pinConflictingLink(
  db: PoolClient,
  change: string,
  proof: TelegramProof,
) {
  const result = await db.query(
    `UPDATE identity.contact_change c SET target_id=a.target_id,target_version=a.target_version,next_telegram=a.telegram_id
     FROM identity.telegram_attempt a
     WHERE c.id=$1 AND a.id=$2 AND a.secret_hash=$3 AND a.account_id=c.account_id
       AND c.bot=a.bot AND a.purpose='link' AND a.state='conflict'
       AND a.contact_version=c.initial_version AND a.expires>clock_timestamp()
       AND a.telegram_id IS NOT NULL AND a.target_id IS NOT NULL AND a.target_version IS NOT NULL`,
    [change, proof.attemptId, digest(proof.browserSecret)],
  );
  return result.rowCount === 1;
}
function contactStartToken(id: string) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("Missing identity secret");
  return createHmac("sha256", secret)
    .update("contact-start/" + id)
    .digest()
    .subarray(0, 24)
    .toString("base64url");
}
function botUrl(token: string) {
  const base =
    botIdentity() === "controlled"
      ? "https://telegram.invalid/"
      : "https://t.me/" + process.env.TELEGRAM_BOT_USERNAME;
  return base + "?start=" + token;
}
export function contactBotDestination(id: string) {
  return {
    botUrl: botUrl(contactStartToken(id)),
    confirmationCode: confirmationCode(id),
  };
}
export async function beginTelegram(
  purpose: Attempt["purpose"],
  accountId: string | null,
  {
    email,
    device,
  }: { email?: string | undefined; device?: string | null } = {},
  db: Pick<typeof database, "query"> = database,
) {
  const attemptId = randomUUID(),
    browserSecret = randomBytes(32).toString("base64url"),
    token = purpose.startsWith("change-")
      ? contactStartToken(attemptId)
      : randomBytes(24).toString("base64url");
  await db.query(
    // «Это не я» must work for as long as a session lives, which is seven days.
    `DELETE FROM identity.telegram_attempt WHERE expires < now() - interval '1 day'
     AND (state<>'consumed' OR expires < now() - interval '8 days')`,
  );
  await db.query(
    `INSERT INTO identity.telegram_attempt(id,purpose,account_id,bot,secret_hash,start_hash,contact_version,identify_by_bot,device)
     SELECT $1,$2,u.id,$4,$5,$6,coalesce(u.contact_version,0),$8,$9
     FROM (VALUES (1)) AS request(n) LEFT JOIN identity."user" u
     ON u.id=$3 OR ($3 IS NULL AND u."emailVerified" AND u.email=$7)`,
    [
      attemptId,
      purpose,
      accountId,
      botIdentity(),
      digest(browserSecret),
      digest(token),
      email ?? null,
      purpose === "login" && email === undefined,
      device ?? null,
    ],
  );
  return {
    attemptId,
    confirmationCode: confirmationCode(attemptId),
    browserSecret,
    botUrl: botUrl(token),
  };
}
const decline: BotReply = {
  kind: "message",
  text: "Этот запрос недоступен. Начни заново в исходной вкладке.",
};
const welcome: BotReply = {
  kind: "message",
  text: "Здесь можно подтвердить вход в личный кабинет. Открой сайт, выбери «Войти через Telegram» и подтверди вход здесь, если начал его сам.",
};

const approval = "Подтверждено. Вернись в исходную вкладку.";

export type CloseAgents = (
  query: TransactionQuery,
  account: string,
  since: Date,
) => Promise<void>;
export type ReleasePlace = (
  query: TransactionQuery,
  accounts: string[],
  telegramId: string,
) => Promise<boolean>;
async function releaseFrom(
  db: TelegramTransaction,
  account: string,
  telegramId: string,
  releasePlace: ReleasePlace,
) {
  // A cabinet may have been merged since then. A merge can also commit while
  // this waits for its lock, so follow the chain until it stops growing.
  let accounts: string[] = [account];
  for (;;) {
    await query(
      db,
      'SELECT 1 FROM identity."user" WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE',
      [accounts],
    );
    const chain = await query<{ id: string }>(
      db,
      `WITH RECURSIVE owners(id) AS (
         SELECT $1::text
         UNION SELECT m.destination_id FROM identity.account_merge m JOIN owners o ON m.source_id=o.id
       ) SELECT id FROM owners ORDER BY id`,
      [account],
    );
    if (chain.rows.length === accounts.length) break;
    accounts = chain.rows.map(({ id }) => id);
  }
  const run: TransactionQuery = async (sql, args) =>
    (await query(db, sql, args)) as never;
  await lockTelegram(run, telegramId);
  // Other modules keep their tables in the public schema.
  await run("SET LOCAL search_path=public,identity");
  return releasePlace(run, accounts, telegramId);
}
// Somebody talked the holder of this chat into confirming a stranger's request. The stranger
// may hold several of them, so every open one is cancelled and every session is closed. A
// chat tied to a cabinet that is not theirs is separated from it.
async function revokeApproval(
  db: TelegramTransaction,
  event: { attemptId: string; telegramId: string },
  closeAgents?: CloseAgents,
  releasePlace?: ReleasePlace,
): Promise<BotReply> {
  const message = (text: string): BotReply => ({ kind: "message", text });
  const found = await query<Attempt & { started: Date }>(
    db,
    `SELECT *, expires - interval '5 minutes' AS started FROM identity.telegram_attempt
     WHERE bot=$1 AND telegram_id=$2 AND purpose IN ('login','link')
       AND (state='consumed' OR state IN ('pending','approved','conflict') AND expires>clock_timestamp())
     ORDER BY id FOR UPDATE`,
    [botIdentity(), event.telegramId],
  );
  const row = found.rows.find(
    (attempt) => attempt.id === event.attemptId && attempt.state !== "pending",
  );
  const outdated = message("Эта кнопка уже не действует.");
  if (!row) return outdated;
  await query(
    db,
    `UPDATE identity.telegram_attempt SET state='cancelled'
     WHERE id=ANY($1::uuid[]) AND (state<>'consumed' OR id=$2)`,
    [found.rows.map(({ id }) => id), row.id],
  );
  const cancelled = message("Запрос отменён. Доступ по нему закрыт.");
  if (row.purpose === "link" && row.state !== "consumed") return cancelled;
  // The cabinet of the request answers for the place even if the contact has
  // already left it. Otherwise a stranger could keep the place by unlinking first.
  const released =
    row.purpose === "link" && row.account_id && releasePlace
      ? await releaseFrom(db, row.account_id, event.telegramId, releasePlace)
      : false;
  const linked = await query<{ account_id: string }>(
    db,
    "SELECT account_id FROM identity.telegram_link WHERE bot=$1 AND telegram_id=$2",
    [botIdentity(), event.telegramId],
  );
  const account = linked.rows[0]?.account_id;
  if (!account) return cancelled;
  // The contact may have moved to another cabinet since then. That one is not touched.
  if (row.state === "consumed" && row.account_id !== account)
    return released ? cancelled : outdated;
  const owner = await query<{ reachable: boolean }>(
    db,
    'SELECT "emailVerified" AS reachable FROM identity."user" WHERE id=$1 FOR UPDATE',
    [account],
  );
  if (!(await matchesLink(db, account, event.telegramId))) return outdated;
  // Never take the last way to sign in from a cabinet.
  const unlink = row.purpose === "link" && owner.rows[0]?.reachable;
  if (unlink) {
    await query(
      db,
      `WITH unlinked AS (
         DELETE FROM identity.telegram_link WHERE account_id=$1 AND bot=$2 RETURNING account_id,bot,telegram_id
       )
       INSERT INTO identity.membership_reconciliation(change_id,account_id,bot,previous_telegram)
         SELECT gen_random_uuid(),account_id,bot,telegram_id FROM unlinked`,
      [account, botIdentity()],
    );
    await query(
      db,
      'UPDATE identity."user" SET contact_version=contact_version+1 WHERE id=$1',
      [account],
    );
  }
  await query(db, 'DELETE FROM identity.session WHERE "userId"=$1', [account]);
  if (row.purpose === "login") {
    // Requests of one deception come together. An earlier sign-in is the owner's own.
    const near = found.rows
      .map(({ started }) => started.getTime())
      .filter((time) => Math.abs(time - row.started.getTime()) < 60 * 60000);
    await closeAgents?.(
      async (sql, args) => (await query(db, sql, args)) as never,
      account,
      new Date(Math.min(...near)),
    );
  }
  return message(
    unlink
      ? "Готово. Telegram отвязан от этого кабинета."
      : "Готово. Мы закрыли кабинет на всех устройствах. Чтобы открыть его, войди на сайт заново.",
  );
}

// The stored answer keeps its first shape, so a bot of the previous release can repeat it.
async function describe(
  db: TelegramTransaction,
  event: TelegramEvent,
  reply: BotReply,
): Promise<BotReply> {
  const attemptId =
    reply.kind === "prompt"
      ? reply.attemptId
      : event.action === "approve" &&
          reply.kind === "message" &&
          reply.text === approval
        ? event.attemptId
        : undefined;
  if (!attemptId) return reply;
  const found = await query<{ device: string | null; purpose: string }>(
    db,
    "SELECT device,purpose FROM identity.telegram_attempt WHERE id=$1",
    [attemptId],
  );
  const row = found.rows[0];
  if (!row) return reply;
  const device = row.device ? { device: row.device } : {};
  if (reply.kind === "prompt") return { ...reply, ...device };
  return reply.kind !== "message" || row.purpose.startsWith("change-")
    ? reply
    : { ...reply, ...device, revoke: attemptId };
}

async function decide(
  db: TelegramTransaction,
  event: TelegramEvent,
  supportsChanges: boolean,
  closeAgents?: CloseAgents,
  releasePlace?: ReleasePlace,
): Promise<BotReply> {
  // Keep the existing private-chat event name for older bot processes.
  if (event.action === "material") return welcome;
  if (event.action === "revoke")
    return revokeApproval(db, event, closeAgents, releasePlace);
  const lookup =
    event.action === "start"
      ? await query<Attempt>(
          db,
          "SELECT *, expires<=clock_timestamp() AS expired FROM identity.telegram_attempt WHERE start_hash=$1 AND bot=$2 FOR UPDATE",
          [digest(event.token), botIdentity()],
        )
      : await query<Attempt>(
          db,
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
  if (row.purpose.startsWith("change-") && !supportsChanges) return updateBot;
  if (event.action === "start") {
    if (
      !row.telegram_id &&
      (row.identify_by_bot ||
        row.purpose === "change-next" ||
        row.purpose === "link")
    ) {
      // Pin the owner at the first private /start. Later changes must not
      // turn an occupied contact into a free one, or switch the signed-in buyer.
      const owner = row.identify_by_bot
        ? "account_id=u.id,contact_version=u.contact_version"
        : "target_id=u.id,target_version=u.contact_version";
      await query(
        db,
        `UPDATE identity.telegram_attempt a SET ${owner}
         FROM identity.telegram_link l JOIN identity."user" u ON u.id=l.account_id
         WHERE a.id=$1 AND l.bot=a.bot AND l.telegram_id=$2`,
        [row.id, event.telegramId],
      );
    }
    if (
      !row.identify_by_bot &&
      (row.purpose === "login" || row.purpose === "change-current") &&
      !(await matchesLink(db, row.account_id, event.telegramId))
    )
      return decline;
    await query(
      db,
      "UPDATE identity.telegram_attempt SET telegram_id=$2 WHERE id=$1",
      [row.id, event.telegramId],
    );
    return { kind: "prompt", purpose: row.purpose, attemptId: row.id };
  }
  if (row.telegram_id !== event.telegramId) return decline;
  const approved = event.action === "approve";
  await query(
    db,
    "UPDATE identity.telegram_attempt SET state=$2,login_name=$3 WHERE id=$1",
    [
      row.id,
      approved ? "approved" : "cancelled",
      approved && row.purpose === "login" ? (event.loginName ?? null) : null,
    ],
  );
  return {
    kind: "message",
    text: approved ? approval : "Запрос отменён.",
  };
}
const updateBot: BotReply = {
  kind: "message",
  text: "Бот обновляется. Открой ссылку из кабинета повторно через минуту.",
};
export async function receiveTelegram(
  event: TelegramEvent,
  supports: { changes: boolean; device: boolean },
  closeAgents?: CloseAgents,
  {
    greeting,
    releasePlace,
  }: {
    greeting?: string | undefined;
    releasePlace?: ReleasePlace | undefined;
  } = {},
) {
  const answer = (db: TelegramTransaction, reply: BotReply) =>
    supports.device ? describe(db, event, reply) : reply;
  return connection.transaction().execute(async (db) => {
    await query(
      db,
      "DELETE FROM identity.telegram_receipt WHERE received < now() - interval '8 days'",
    );
    const claimed = await query(
      db,
      `INSERT INTO identity.telegram_receipt(bot,update_id,material_contact,message_at)
       VALUES($1,$2,CASE WHEN $3::text IS NOT NULL THEN activity.contact_ref($1,$3) END,
         to_timestamp($4::double precision)) ON CONFLICT DO NOTHING`,
      [
        botIdentity(),
        event.updateId,
        event.action === "material" ? event.telegramId : null,
        event.action === "material" ? (event.messageDate ?? null) : null,
      ],
    );
    if (!claimed.numAffectedRows) {
      const prior = await query<{ reply: unknown; outcome: string | null }>(
        db,
        "SELECT reply,outcome FROM identity.telegram_receipt WHERE bot=$1 AND update_id=$2 FOR UPDATE",
        [botIdentity(), event.updateId],
      );
      if (prior.rows[0]?.outcome) return null;
      const reply = botReply.parse(prior.rows[0]?.reply);
      if (reply.kind === "material") {
        await query(
          db,
          "UPDATE identity.telegram_receipt SET reply=$3 WHERE bot=$1 AND update_id=$2 AND outcome IS NULL",
          [botIdentity(), event.updateId, JSON.stringify(welcome)],
        );
        return welcome;
      }
      return !supports.changes &&
        reply.kind === "prompt" &&
        reply.purpose.startsWith("change-")
        ? updateBot
        : answer(db, reply);
    }
    const decided = await decide(
      db,
      event,
      supports.changes,
      closeAgents,
      releasePlace,
    );
    const reply: BotReply =
      greeting && event.action === "material"
        ? { kind: "message", text: greeting }
        : decided;
    await query(
      db,
      "UPDATE identity.telegram_receipt SET reply=$3 WHERE bot=$1 AND update_id=$2",
      [botIdentity(), event.updateId, JSON.stringify(reply)],
    );
    return answer(db, reply);
  });
}
async function matchesLink(
  db: TelegramTransaction,
  accountId: string | null,
  telegramId: string,
) {
  const result = await query(
    db,
    "SELECT 1 FROM identity.telegram_link WHERE account_id=$1 AND telegram_id=$2 AND bot=$3 FOR SHARE",
    [accountId, telegramId, botIdentity()],
  );
  return result.rows.length === 1;
}
async function registerTelegramBuyer(
  run: TransactionQuery,
  telegramId: string,
) {
  // The same lock orders first sign-ins and ordinary link changes, including
  // when there is no row to lock yet. Only a sibling first sign-in may win.
  const key = [botIdentity(), telegramId];
  await run(
    "SELECT pg_advisory_xact_lock(identity.telegram_link_key($1,$2))",
    key,
  );
  const existing = await run<{ id: string; bare: boolean }>(
    `SELECT u.id,u.email IS NULL AND u.contact_version=0 AS bare
       FROM identity.telegram_link l JOIN identity."user" u ON u.id=l.account_id
      WHERE l.bot=$1 AND l.telegram_id=$2`,
    key,
  );
  if (existing.rows[0]) return existing.rows[0];
  const id = randomUUID();
  await run(
    `INSERT INTO identity."user"(id,name,"createdAt","updatedAt")
     VALUES($1,'',now(),now())`,
    [id],
  );
  await run(
    "INSERT INTO identity.telegram_link(bot,telegram_id,account_id) VALUES($1,$2,$3)",
    [...key, id],
  );
  return { id, bare: true };
}

// The caller has proof of this Telegram ID: a private message or a sign-in.
export async function ensureTelegramBuyer(
  run: TransactionQuery,
  telegramId: string,
) {
  return (await registerTelegramBuyer(run, telegramId)).id;
}
// Take it before locks of any other module, as unlinking does.
export async function lockTelegram(run: TransactionQuery, telegramId: string) {
  await run("SELECT pg_advisory_xact_lock(identity.telegram_link_key($1,$2))", [
    botIdentity(),
    telegramId,
  ]);
}

export async function browserTelegram(
  action: "status" | "cancel" | "complete",
  id: string,
  secret: string,
  accountId: string | null,
  issueSession: (
    id: string,
    transaction: TelegramTransaction,
    attempt: string,
  ) => Promise<Response>,
  completed?: (telegramId: string) => void,
) {
  return connection.transaction().execute(async (db) => {
    const result = await query<Attempt>(
      db,
      "SELECT *, expires<=clock_timestamp() AS expired FROM identity.telegram_attempt WHERE id=$1 AND secret_hash=$2 AND bot=$3 FOR UPDATE",
      [id, digest(secret), botIdentity()],
    );
    const row = result.rows[0];
    if (
      !row ||
      row.purpose.startsWith("change-") ||
      (row.purpose === "link" && row.account_id !== accountId)
    )
      return Response.json({ error: "invalid_attempt" }, { status: 403 });
    if (row.purpose === "login" && accountId && action === "complete")
      return Response.json({ error: "active_session" }, { status: 409 });
    // Personal changes and ordinary link/login completions lock the account
    // before touching its link. No operation locks another operation's attempt.
    if (
      row.account_id &&
      (row.state === "pending" || row.state === "approved")
    ) {
      const account = await query(
        db,
        'SELECT 1 FROM identity."user" WHERE id=$1 AND contact_version=$2 FOR SHARE',
        [row.account_id, row.contact_version],
      );
      if (!account.rows.length) row.state = "cancelled";
    }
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
      await query(
        db,
        "UPDATE identity.telegram_attempt SET state='cancelled' WHERE id=$1",
        [id],
      );
      return Response.json({ ok: true });
    }
    if (action !== "complete" || state !== "approved" || !row.telegram_id)
      return Response.json({ error: state }, { status: 409 });
    if (row.identify_by_bot && !row.account_id) {
      const buyer = await registerTelegramBuyer(
        async (sql, args) => (await query(db, sql, args)) as never,
        row.telegram_id,
      );
      row.account_id = buyer.bare ? buyer.id : null;
    }
    if (row.purpose === "link" && row.account_id && !row.target_id) {
      await query(
        db,
        "INSERT INTO identity.telegram_link(account_id,telegram_id,bot) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
        [row.account_id, row.telegram_id, botIdentity()],
      );
    }
    if (
      !row.account_id ||
      (row.target_id && row.target_id !== row.account_id) ||
      !(await matchesLink(db, row.account_id, row.telegram_id))
    ) {
      await query(
        db,
        "UPDATE identity.telegram_attempt SET state='conflict' WHERE id=$1",
        [id],
      );
      return Response.json({ error: "conflict" }, { status: 409 });
    }
    const response =
      row.purpose === "login"
        ? await issueSession(row.account_id, db, row.id)
        : Response.json({ ok: true });
    if (!response.ok) throw new Error("Session unavailable");
    await query(
      db,
      "UPDATE identity.telegram_attempt SET state='consumed',account_id=$2 WHERE id=$1",
      [id, row.account_id],
    );
    completed?.(row.telegram_id);
    return response;
  });
}

export async function acknowledgeTelegram(
  updateId: number,
  outcome: "rejected" | "delivered",
) {
  await database.query(
    "UPDATE identity.telegram_receipt SET outcome=$3 WHERE bot=$1 AND update_id=$2 AND outcome IS NULL",
    [botIdentity(), updateId, outcome],
  );
}
