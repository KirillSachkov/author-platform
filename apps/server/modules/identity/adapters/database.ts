import { createHash } from "node:crypto";
import { failureReason } from "../../../../../packages/runtime/failure-reason.js";
import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";
import { localLearner } from "../../../../../packages/contracts/local-roles.js";
import { Kysely, PostgresDialect } from "kysely";
import { Pool, type PoolClient } from "pg";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";

export const database = guarded(
  new Pool({
    ...poolSettings(7),
    options: "-c search_path=identity",
    connectionTimeoutMillis: 3000,
  }),
);

export const identityConnection = new Kysely<unknown>({
  dialect: new PostgresDialect({ pool: database }),
});

export const emailLock =
  "SELECT pg_advisory_xact_lock(hashtextextended($1, 37))";

export async function identityTransaction<T>(
  operation: (db: PoolClient) => Promise<T>,
) {
  const db = await database.connect();
  try {
    await db.query("BEGIN");
    const result = await operation(db);
    await db.query("COMMIT");
    return result;
  } catch (err) {
    await db.query("ROLLBACK");
    throw err;
  } finally {
    db.release();
  }
}

export async function isAuthor(accountId: string, query?: TransactionQuery) {
  const read: TransactionQuery =
    query ?? ((stmt, args) => database.query(stmt, args));
  const result = await read(
    "SELECT 1 FROM identity.author WHERE user_id = $1" +
      (query ? " FOR SHARE" : ""),
    [accountId],
  );
  return result.rows.length === 1;
}

export async function readLinkedAccount(
  query: TransactionQuery,
  bot: string,
  telegramId: string,
) {
  // The link trigger orders even the first link against an in-progress dispatch.
  await query(
    "SELECT pg_advisory_xact_lock_shared(identity.telegram_link_key($1, $2))",
    [bot, telegramId],
  );
  return telegramSnapshot(query, bot, telegramId);
}

export async function telegramSnapshot(
  query: TransactionQuery,
  bot: string,
  telegramId: string,
) {
  const result = await query<{ account_id: string }>(
    "SELECT account_id FROM identity.telegram_link WHERE bot = $1 AND telegram_id = $2",
    [bot, telegramId],
  );
  return result.rows[0]?.account_id;
}

// Every code allows three guesses. This bound keeps both the guesses and the letters a
// stranger can cause for one address low. It lasts an hour, not a day: whoever spends it
// for somebody else shuts that person out for no longer than they keep trying.
const hourlyCodes = 10;
// A delivery holds a dedicated database connection. Better Auth can still
// acquire a connection for its verification transaction at peak concurrency.
const deliveries = guarded(
  new Pool({ ...poolSettings(4), connectionTimeoutMillis: 3000 }),
);
type Purpose = "" | "contact/" | "recovery/";
// Whoever asked for the code sees only that it did not come.
function report(purpose: Purpose, error: unknown) {
  console.error(
    `Code not delivered (${purpose.slice(0, -1) || "sign-in"}):`,
    failureReason(error),
  );
}
export async function withDeliveryReservation(
  purpose: Purpose,
  email: string,
  deliver: () => Promise<void>,
) {
  try {
    return await reserveDelivery(purpose, email, deliver);
  } catch (error) {
    report(purpose, error);
    throw error;
  }
}
async function reserveDelivery(
  purpose: Purpose,
  email: string,
  deliver: () => Promise<void>,
) {
  const digest = (text: string) =>
    createHash("sha256").update(text).digest("hex");
  const key = digest(purpose + email);
  // The hour is common to every purpose: they all fill the same mailbox.
  const mailbox = digest(email);
  const connection = await deliveries.connect();
  try {
    const lock = await connection.query<{ owned: boolean }>(
      "SELECT pg_try_advisory_lock(hashtextextended($1, 25)) AS owned",
      [key],
    );
    if (!lock.rows[0]?.owned) return "limited";
    await connection.query(
      "DELETE FROM identity.mail_window WHERE started_at <= now() - interval '1 minute'",
    );
    await connection.query(
      "DELETE FROM identity.mail_delivery WHERE delivered_at <= now() - interval '1 hour'",
    );
    const recent = await connection.query<{ allowed: boolean }>(
      "SELECT count(*) < $2 AS allowed FROM identity.mail_delivery WHERE address_key = $1",
      [mailbox, hourlyCodes],
    );
    if (!recent.rows[0]?.allowed) return "limited";
    const reservation = await connection.query<{ window: string }>(
      `INSERT INTO identity.mail_window (address_key, started_at, sent, attempts)
       VALUES ($1, now(), 1, 1)
       ON CONFLICT (address_key) DO UPDATE SET attempts = mail_window.attempts + 1, sent = mail_window.sent + 1
       WHERE mail_window.sent < 3 AND mail_window.attempts < 6
       RETURNING started_at::text AS window`,
      [key],
    );
    const window = reservation.rows[0]?.window;
    if (!window) return "limited";
    // Counted before the letter leaves: without a record there is no letter. Codes for
    // different purposes asked at the same moment may pass the bound by two.
    const counted = await connection.query<{ id: string }>(
      "INSERT INTO identity.mail_delivery (address_key) VALUES ($1) RETURNING id",
      [mailbox],
    );
    try {
      await deliver();
      return "delivered";
    } catch (error) {
      report(purpose, error);
      // Failed SMTP still counts as an attempt. Refund only its own window.
      await connection.query(
        `UPDATE identity.mail_window SET sent = sent - 1
        WHERE address_key = $1 AND started_at = $2::timestamptz`,
        [key, window],
      );
      await connection.query(
        "DELETE FROM identity.mail_delivery WHERE id = $1",
        [counted.rows[0]!.id],
      );
      return "failed";
    }
  } finally {
    // Closing this session releases its address lock, including after errors.
    connection.release(true);
  }
}

// An operator can repeat a grant to the same verified cabinet. Replacing a
// different author requires first explicitly revoking that cabinet's grant.
export async function configureAuthor(
  action: "grant" | "revoke",
  email: string,
) {
  const result =
    action === "grant"
      ? await database.query(
          `INSERT INTO identity.author (user_id)
     SELECT id FROM identity."user" WHERE email = $1 AND "emailVerified"
     ON CONFLICT (singleton) DO UPDATE SET user_id = EXCLUDED.user_id
     WHERE author.user_id = EXCLUDED.user_id`,
          [email],
        )
      : await database.query(
          `DELETE FROM identity.author USING identity."user" u WHERE user_id = u.id AND u.email = $1`,
          [email],
        );
  return result.rowCount === 1;
}

export async function sessionActive(account: string, session: string) {
  const result = await database.query(
    'SELECT 1 FROM identity.session WHERE id=$1 AND "userId"=$2 AND "expiresAt">now()',
    [session, account],
  );
  return result.rowCount === 1;
}

export async function removeExpiredSessions() {
  await database.query(
    'DELETE FROM identity.session WHERE "expiresAt" < now()',
  );
}

// Something that outlives a session must not appear after that session was closed. Closing
// takes the same row for itself, so it either waits for this work or refuses it.
export async function duringSession<T>(
  account: string,
  session: string,
  work: (query: TransactionQuery) => Promise<T>,
) {
  return identityTransaction(async (db) => {
    await db.query('SELECT 1 FROM identity."user" WHERE id=$1 FOR SHARE', [
      account,
    ]);
    const live = await db.query(
      'SELECT 1 FROM identity.session WHERE id=$1 AND "userId"=$2 AND "expiresAt">now()',
      [session, account],
    );
    return live.rowCount
      ? { result: await work((sql, args) => db.query(sql, args)) }
      : null;
  });
}

export async function reconcilePreviousTelegram(
  bot: string,
  reconcile: (account: string, person: string) => Promise<boolean>,
) {
  const {
    rows: [job],
  } = await database.query<{ change_id: string }>(
    `UPDATE identity.membership_reconciliation SET retry_after=clock_timestamp()+interval '15 seconds'
     WHERE change_id=(SELECT change_id FROM identity.pending_membership_reconciliation WHERE bot=$1
       AND retry_after<=clock_timestamp() ORDER BY retry_after,created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING change_id`,
    [bot],
  );
  if (!job) return;
  await identityTransaction(async (db) => {
    const {
      rows: [row],
    } = await db.query<{ previous_telegram: string; account_id: string }>(
      "SELECT previous_telegram,account_id FROM identity.membership_reconciliation WHERE change_id=$1 AND completed_at IS NULL FOR UPDATE",
      [job.change_id],
    );
    if (!row) return;
    if (await reconcile(row.account_id, row.previous_telegram)) {
      await db.query(
        "UPDATE identity.membership_reconciliation SET completed_at=clock_timestamp() WHERE change_id=$1",
        [job.change_id],
      );
    }
  });
}

export async function telegramRecipients(query: TransactionQuery, bot: string) {
  return (
    await query<{ account_id: string; telegram_id: string }>(
      "SELECT account_id, telegram_id FROM identity.telegram_link WHERE bot=$1 ORDER BY account_id",
      [bot],
    )
  ).rows;
}

export async function supportContacts(
  account: string,
  client: Pick<PoolClient, "query"> = database,
) {
  const contacts = await contactsOf([account], client.query.bind(client));
  return contacts.get(account) ?? { email: null, telegram: null };
}

/** The confirmed contacts of several accounts at once. */
export async function contactsOf(
  accounts: string[],
  query: TransactionQuery = (stmt, args) => database.query(stmt, args),
) {
  const { rows } = await query<{
    id: string;
    email: string | null;
    telegram: string | null;
  }>(
    `SELECT u.id,CASE WHEN u."emailVerified" THEN u.email END AS email,l.telegram_id AS telegram
      FROM identity."user" u LEFT JOIN identity.telegram_link l ON l.account_id=u.id AND l.bot=$2 WHERE u.id=ANY($1::text[])`,
    [accounts, process.env.TELEGRAM_BOT_ID ?? "controlled"],
  );
  return new Map(rows.map(({ id, ...contacts }) => [id, contacts] as const));
}

export async function withSupportContacts<T>(
  account: string,
  run: (contacts: Awaited<ReturnType<typeof supportContacts>>) => Promise<T>,
) {
  return identityTransaction(async (client) => {
    await client.query(
      'SELECT id FROM identity."user" WHERE id=$1 FOR UPDATE',
      [account],
    );
    const bot = process.env.TELEGRAM_BOT_ID ?? "controlled";
    await client.query(
      "SELECT telegram_id FROM identity.telegram_link WHERE account_id=$1 AND bot=$2 FOR SHARE",
      [account, bot],
    );
    return run(await supportContacts(account, client));
  });
}
export async function withOwnerRecipient(
  run: (recipient: string | undefined) => Promise<string>,
) {
  return identityTransaction(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `SELECT l.telegram_id AS id FROM identity.author a JOIN identity.telegram_link l ON l.account_id=a.user_id AND l.bot=$1 FOR SHARE OF a,l`,
      [process.env.TELEGRAM_BOT_ID ?? "controlled"],
    );
    return run(rows[0]?.id);
  });
}

const hasContact = '(u."emailVerified" OR l.telegram_id IS NOT NULL)';

// Hold the same row used by merge/recovery until this write commits.
// A request can have resolved its session before losing the source ID.
export async function lockCurrentAccount(
  query: TransactionQuery,
  account: string,
) {
  const { rows } = await query(
    `SELECT u.id FROM identity."user" u LEFT JOIN identity.telegram_link l ON u.id=l.account_id AND l.bot=$1
     WHERE u.id=$2 AND ${hasContact} FOR SHARE OF u`,
    [process.env.TELEGRAM_BOT_ID ?? "controlled", account],
  );
  return rows.length === 1;
}

export async function searchStudents(query: string, cursor?: string) {
  const { rows } = await database.query<{
    accountId: string;
    email: string | null;
    telegram: string | null;
  }>(
    `
 SELECT u.id AS "accountId", CASE WHEN u."emailVerified" THEN u.email END AS email,l.telegram_id AS telegram
 FROM identity."user" u LEFT JOIN identity.telegram_link l ON u.id=l.account_id AND l.bot=$1
 WHERE ${hasContact} AND ($3::text IS NULL OR u.id>$3)
 AND ($2='' OR u.id=$2 OR l.telegram_id=$2 OR (u."emailVerified" AND strpos(lower(u.email),lower($2))>0))
 ORDER BY u.id LIMIT 26`,
    [process.env.TELEGRAM_BOT_ID ?? "controlled", query, cursor ?? null],
  );
  const students = rows.slice(0, 25);
  return {
    students,
    nextCursor: rows.length > 25 ? students.at(-1)!.accountId : null,
  };
}

export async function grantRecipients(
  query: TransactionQuery,
  list: string[],
  filter?: { query: string; contact: string },
) {
  return (
    await query<{
      accountId: string;
      email: string | null;
      telegram: string | null;
      entry: string;
    }>(
      `SELECT u.id AS "accountId", CASE WHEN u."emailVerified" THEN u.email END AS email,l.telegram_id AS telegram,entry
 FROM identity."user" u LEFT JOIN identity.telegram_link l ON u.id=l.account_id AND l.bot=$1
 CROSS JOIN unnest($2::text[]) entry
 WHERE ${hasContact}
 AND ($3::text IS NULL OR $3='any' OR ($3='email' AND u."emailVerified") OR ($3='telegram' AND l.telegram_id IS NOT NULL))
 AND (u.id=entry OR l.telegram_id=entry OR (u."emailVerified" AND
 CASE WHEN $3 IS NULL THEN lower(u.email)=lower(entry) ELSE strpos(lower(u.email),lower(entry))>0 END))
 ORDER BY u.id LIMIT 51 FOR SHARE OF u`,
      [
        process.env.TELEGRAM_BOT_ID ?? "controlled",
        list,
        filter?.contact ?? null,
      ],
    )
  ).rows;
}

// The local stand panel signs in whoever is the assigned author. A stand
// without an author gets the synthetic one, never a promoted account. The learner is a synthetic
// account in the same database and never an author.
export async function demoAccount(role: "author" | "buyer") {
  if (role === "author") {
    await database.query(`WITH created AS (
      INSERT INTO identity."user"(id,name,email,"emailVerified","createdAt","updatedAt")
      SELECT 'local-author','Автор','author@example.test',true,now(),now()
      WHERE NOT EXISTS (SELECT FROM identity.author)
      ON CONFLICT DO NOTHING RETURNING id
    ) INSERT INTO identity.author(user_id) SELECT id FROM created ON CONFLICT DO NOTHING`);
    const result = await database.query<{ id: string }>(
      `SELECT id FROM identity."user" JOIN identity.author ON user_id=id LIMIT 1`,
    );
    return result.rows[0]?.id;
  }
  await database.query(
    `INSERT INTO identity."user"(id,name,email,"emailVerified","createdAt","updatedAt")
    VALUES ('local-learner','Ученик',$1,true,now(),now())
    ON CONFLICT DO NOTHING`,
    [localLearner],
  );
  const result = await database.query<{ id: string }>(
    `SELECT id FROM identity."user" WHERE id='local-learner' AND email=$1
      AND "emailVerified" AND NOT EXISTS (SELECT FROM identity.author WHERE user_id=id)`,
    [localLearner],
  );
  return result.rows[0]?.id;
}

// A situation of the stand panel. An account whose email or Telegram was changed
// by hand no longer shows that situation, so the caller takes the next copy.
export async function demoState(
  id: string,
  email: string | null,
  telegram: boolean,
) {
  const bot = process.env.TELEGRAM_BOT_ID ?? "controlled";
  return identityTransaction(async (db) => {
    const created = await db.query(
      `INSERT INTO identity."user"(id,name,email,"emailVerified","createdAt","updatedAt")
       VALUES ($1,'Ученик',$2,$3,now(),now()) ON CONFLICT DO NOTHING`,
      [id, email, email !== null],
    );
    // Telegram has not issued numbers of this length, so no person can receive a message.
    const number = "(9000000000000+abs(hashtext($2::text)::bigint))::text";
    if (created.rowCount && telegram)
      await db.query(
        `INSERT INTO identity.telegram_link(bot,telegram_id,account_id) VALUES ($1,${number},$2)`,
        [bot, id],
      );
    const kept = await db.query(
      `SELECT FROM identity."user" u WHERE id=$2 AND email IS NOT DISTINCT FROM $3
         AND (SELECT telegram_id FROM identity.telegram_link WHERE account_id=u.id AND bot=$1)
           IS NOT DISTINCT FROM CASE WHEN $4 THEN ${number} END
         AND NOT EXISTS(SELECT FROM identity.author WHERE user_id=u.id)`,
      [bot, id, email, telegram],
    );
    return kept.rowCount === 1;
  });
}

export async function historyOwners(
  query: TransactionQuery,
  account: string | string[] | null = null,
) {
  // A merged buyer may later replace Telegram with email and then combine
  // accounts again. Keep the chain of IDs without rewriting prior events.
  const { rows } = await query<{ former: string; owner: string }>(
    `WITH RECURSIVE subjects(former,owner) AS (
      SELECT source_id,destination_id FROM identity.account_merge m
      WHERE destination_id=ANY($1::text[]) OR ($1::text[] IS NULL AND NOT EXISTS (
        SELECT FROM identity.account_merge next WHERE next.source_id=m.destination_id))
      UNION
      SELECT m.source_id,s.owner FROM identity.account_merge m JOIN subjects s ON s.former=m.destination_id
    ) SELECT former,owner FROM subjects`,
    [typeof account === "string" ? [account] : account],
  );
  return new Map(rows.map(({ former, owner }) => [former, owner]));
}

export async function historySubjects(account: string) {
  const prior = await historyOwners(database.query.bind(database), account);
  return [account, ...prior.keys()];
}

export function withCurrentAccount(
  account: string,
  run: (query: TransactionQuery) => Promise<unknown>,
) {
  return identityTransaction(async (client) => {
    const query: TransactionQuery = client.query.bind(client);
    if (!(await lockCurrentAccount(query, account))) return false;
    await query("SET LOCAL search_path=public,identity");
    await run(query);
    return true;
  });
}

export async function audience() {
  const [{ rows }, author, owners, imports] = await Promise.all([
    database.query<{
      id: string;
      email: string | null;
      telegram: string | null;
      registered: Date;
    }>(
      `SELECT u.id,CASE WHEN u."emailVerified" THEN u.email END AS email,l.telegram_id AS telegram,
         u."createdAt" AS registered
       FROM identity."user" u LEFT JOIN identity.telegram_link l ON u.id=l.account_id AND l.bot=$1 WHERE ${hasContact}`,
      [process.env.TELEGRAM_BOT_ID ?? "controlled"],
    ),
    database.query<{ id: string }>("SELECT user_id AS id FROM identity.author"),
    historyOwners(database.query.bind(database)),
    database.query<{ id: string }>(
      "SELECT account_id AS id FROM identity.imported_buyer",
    ),
  ]);
  const imported = new Set(imports.rows.map((r) => owners.get(r.id) ?? r.id));
  return {
    accounts: rows.map((a) => ({ ...a, imported: imported.has(a.id) })),
    author: author.rows[0]?.id ?? null,
    owners,
  };
}
