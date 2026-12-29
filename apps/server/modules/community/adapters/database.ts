import { Pool } from "pg";
import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { createHash } from "node:crypto";
import { confirmedTelegramAccount } from "../../identity/index.js";
// An observation holds its connection while Telegram answers, up to twelve seconds.
const db = guarded(
  new Pool({ ...poolSettings(5), connectionTimeoutMillis: 15000 }),
);
const digest = (url: string) => createHash("sha256").update(url).digest("hex");
export interface Admission {
  account: string;
  target: string;
  bot: string;
  person: string;
  chat: string;
}
export async function observeMembership<T extends { state: string }>(
  { account, target, bot, person, chat }: Admission,
  observe: (query: TransactionQuery) => Promise<T>,
) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    // Telegram observations have no provider revision. Serialize the observation itself
    // for this recipient and community, as well as writing its result.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1,3902))",
      [JSON.stringify([bot, person, target])],
    );
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1,3903))",
      [JSON.stringify([bot, person, chat])],
    );
    const result = await observe((statement, parameters) =>
      client.query(statement, parameters),
    );
    if (["member", "outside", "restricted"].includes(result.state)) {
      await client.query(
        `INSERT INTO community_membership_observations(account_id,target,contact,member)
        VALUES($1,$2,activity.contact_ref($3,$4),$5)
        ON CONFLICT(account_id,target,contact) DO UPDATE SET member=excluded.member
        WHERE community_membership_observations.member<>excluded.member`,
        [account, target, bot, person, result.state === "member"],
      );
    }
    if (result.state === "member") {
      await client.query(
        `UPDATE community_join_requests r SET finished=true,settle_after=CASE WHEN r.approved THEN NULL ELSE r.settle_after END FROM community_invitations i
         WHERE r.digest=i.digest AND r.bot=$1 AND r.person=$2 AND i.person=r.person AND i.chat=$5
           AND ((i.account_id=$3 AND i.target=$4 AND NOT r.finished AND (r.managed_by IS NOT NULL OR r.approved)) OR (r.managed_by=$3 AND r.managed_target=$4 AND NOT r.released AND r.settle_after IS NOT NULL))`,
        [bot, person, account, target, chat],
      );
    }
    if (result.state === "outside" || result.state === "restricted") {
      await client.query(
        `UPDATE community_join_requests r SET released=true FROM community_invitations i
        WHERE i.digest=r.digest AND r.bot=$1 AND r.person=$2 AND i.person=r.person AND i.chat=$5 AND r.managed_by=$3 AND r.managed_target=$4
          AND r.approved AND r.finished AND NOT r.released AND r.settle_after IS NULL`,
        [bot, person, account, target, chat],
      );
    }
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
export async function saveInvitation(
  url: string,
  bot: string,
  chat: string,
  person: string,
  account: string,
  target: string,
  expires: number,
) {
  await db.query(
    "INSERT INTO community_invitations(digest,bot,chat,person,account_id,target,expires) VALUES($1,$2,$3,$4,$5,$6,to_timestamp($7))",
    [digest(url), bot, chat, person, account, target, expires],
  );
}
// Telegram sends updates in order. A replay must not revive an earlier invitation.
export async function ingestAdmission(
  bot: string,
  chat: string,
  person: string,
  update: number,
  date: number | undefined,
  apply: (query: TransactionQuery) => Promise<boolean>,
) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const accepted = await client.query(
      `WITH received AS (
      INSERT INTO community_received_updates(bot,update_id) VALUES($1,$5)
      ON CONFLICT DO NOTHING RETURNING bot,update_id
    )
    INSERT INTO community_source_cursor(bot,chat,person,occurred_at,update_id)
    SELECT bot,$2,$3,coalesce($4::bigint,0),update_id FROM received
    ON CONFLICT(bot,chat,person) DO UPDATE SET occurred_at=coalesce($4,community_source_cursor.occurred_at),update_id=excluded.update_id
    WHERE CASE WHEN $4 IS NULL THEN community_source_cursor.update_id<excluded.update_id
      ELSE (community_source_cursor.occurred_at,community_source_cursor.update_id)<(excluded.occurred_at,excluded.update_id) END`,
      [bot, chat, person, date, update],
    );
    const handled =
      !!accepted.rowCount &&
      (await apply((stmt, args) => client.query(stmt, args)));
    await client.query("COMMIT");
    return handled;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
export async function acceptRequest(
  query: TransactionQuery,
  bot: string,
  chat: string,
  person: string,
  update: number,
  url: string | undefined,
  eligible: (account: string, target: string) => Promise<boolean>,
) {
  await query("SELECT pg_advisory_xact_lock(hashtextextended($1,3903))", [
    JSON.stringify([bot, person, chat]),
  ]);
  const key = url ? digest(url) : null;
  // A newer application for this recipient replaces its predecessor. A worker must not moderate the replacement using old authority.
  await query(
    `UPDATE community_join_requests r SET finished=true,released=true FROM community_invitations i
 WHERE i.digest=r.digest AND r.bot=$1 AND i.chat=$2 AND r.person=$3 AND NOT r.released`,
    [bot, chat, person],
  );
  const {
    rows: [invite],
  } = await query<{ account_id: string; target: string; valid: boolean }>(
    "SELECT account_id,target,person=$3 AND expires>now() AS valid FROM community_invitations WHERE bot=$1 AND chat=$2 AND digest=$4",
    [bot, chat, person, key],
  );
  if (!invite) return false;
  const managed =
    invite.valid && (await eligible(invite.account_id, invite.target));
  const inserted = await query(
    `INSERT INTO community_join_requests(bot,update_id,digest,person,managed_by,managed_target)
 VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING update_id`,
    [
      bot,
      update,
      key,
      person,
      managed ? invite.account_id : null,
      managed ? invite.target : null,
    ],
  );
  return inserted.rows.length === 1;
}
export async function applyMembershipSource(
  query: TransactionQuery,
  bot: string,
  chat: string,
  person: string,
  member: boolean,
  url: string | undefined,
  independent: boolean,
) {
  await query("SELECT pg_advisory_xact_lock(hashtextextended($1,3903))", [
    JSON.stringify([bot, person, chat]),
  ]);
  if (member && !url && !independent) return false;
  const key = url ? digest(url) : null;
  const { rows } = await query<{
    managed_by: string;
    managed_target: string;
    confirmed: boolean;
  }>(
    `WITH facts AS (UPDATE community_join_requests r SET
    approved=($4 AND r.digest IS NOT DISTINCT FROM $5),released=NOT ($4 AND r.digest IS NOT DISTINCT FROM $5),settle_after=NULL,finished=true
    FROM community_invitations i WHERE i.digest=r.digest AND r.bot=$1 AND i.chat=$2 AND r.person=$3 AND r.managed_by IS NOT NULL AND NOT r.released
    RETURNING r.managed_by,r.managed_target,r.approved AS confirmed) SELECT managed_by,managed_target,bool_or(confirmed) AS confirmed FROM facts GROUP BY managed_by,managed_target`,
    [bot, chat, person, member, key],
  );
  for (const row of rows)
    await query(
      `INSERT INTO community_membership_observations(account_id,target,contact,member) VALUES($1,$2,activity.contact_ref($3,$4),$5)
   ON CONFLICT(account_id,target,contact) DO UPDATE SET member=excluded.member WHERE community_membership_observations.member<>excluded.member`,
      [row.managed_by, row.managed_target, bot, person, row.confirmed],
    );
  return true;
}
export async function requestOpen(
  query: TransactionQuery,
  bot: string,
  update: string,
) {
  return (
    (
      await query(
        "SELECT 1 FROM community_join_requests WHERE bot=$1 AND update_id=$2 AND NOT finished AND NOT released",
        [bot, update],
      )
    ).rows.length === 1
  );
}
export async function nextRequest(bot: string) {
  const row = await db.query<{
    update_id: string;
    person: string;
    recipient: string;
    account_id: string;
    chat: string;
    active: boolean;
    approved: boolean;
    managed: boolean;
    target: string;
    expires: number;
  }>(
    `
    WITH claimed AS (
      UPDATE community_join_requests SET retry_after=now()+interval '45 seconds'
      WHERE (bot,update_id)=(SELECT bot,update_id FROM community_open_requests WHERE bot=$1 AND retry_after<=now() ORDER BY update_id LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING *
    )
    SELECT r.update_id,r.person,r.approved,r.managed_by IS NOT NULL AS managed,i.person AS recipient,i.account_id,i.chat,i.expires>now() AS active,i.target,extract(epoch FROM i.expires)::float8 AS expires
    FROM claimed r JOIN community_invitations i USING(digest)`,
    [bot],
  );
  return row.rows[0];
}
export async function awaitMembership(
  query: TransactionQuery,
  bot: string,
  update: string,
) {
  await query(
    "UPDATE community_join_requests SET approved=true,retry_after=now()+interval '3 seconds' WHERE bot=$1 AND update_id=$2",
    [bot, update],
  );
}
export async function finishRequest(bot: string, update: string) {
  await db.query(
    "UPDATE community_join_requests SET finished=true WHERE bot=$1 AND update_id=$2",
    [bot, update],
  );
}
export async function pending(
  bot: string,
  chat: string,
  person: string,
  account: string,
) {
  return (
    (
      await db.query(
        "SELECT 1 FROM community_invitations i JOIN community_join_requests r ON i.digest=r.digest AND r.person=i.person WHERE i.bot=$1 AND i.chat=$2 AND i.person=$3 AND i.account_id=$4 AND NOT r.finished AND i.expires>now() LIMIT 1",
        [bot, chat, person, account],
      )
    ).rowCount === 1
  );
}

export async function managedAdmissions(
  account: string,
  bot: string,
  person: string,
  query: TransactionQuery = (statement, parameters) =>
    db.query(statement, parameters),
  confirmedUpdate?: string,
) {
  return (
    await query<{
      target: string;
      chat: string;
      unsettled: boolean;
      confirmed: boolean;
    }>(
      `SELECT r.managed_target AS target,i.chat,bool_or(r.settle_after IS NOT NULL) AS unsettled,bool_or(r.approved) AS confirmed FROM community_join_requests r JOIN community_invitations i USING(digest)
      WHERE r.managed_by=$1 AND r.bot=$2 AND r.person=$3 AND r.person=i.person AND NOT r.released
        AND ($4::bigint IS NULL OR (r.update_id=$4 AND r.approved AND r.finished AND r.settle_after IS NULL))
      GROUP BY i.chat,r.managed_target ORDER BY i.chat,target`,
      [account, bot, person, confirmedUpdate],
    )
  ).rows;
}
export async function hasManagedAdmission(
  bot: string,
  chat: string,
  person: string,
) {
  return (
    (
      await db.query(
        `SELECT 1 FROM community_join_requests r JOIN community_invitations i USING(digest)
    WHERE r.bot=$1 AND i.bot=r.bot AND i.chat=$2 AND i.person=$3 AND r.person=i.person
    AND r.approved AND r.managed_by IS NOT NULL AND NOT r.released LIMIT 1`,
        [bot, chat, person],
      )
    ).rowCount === 1
  );
}
// Finished requests no longer use retry_after for approval. Lease them in due order
// so an unavailable chat cannot block other recipients, including across restarts.
export async function nextManagedAdmission(bot: string) {
  const { rows } = await db.query<{
    account: string;
    update_id: string;
    person: string;
    target: string;
    chat: string;
  }>(
    `WITH due AS (
      SELECT r.update_id,i.chat FROM community_managed_reviews r
      JOIN community_invitations i USING(digest,person)
      WHERE r.bot=$1 AND r.retry_after<=now()
      ORDER BY r.retry_after,r.update_id LIMIT 1 FOR UPDATE OF r SKIP LOCKED
    ) UPDATE community_join_requests r SET retry_after=now()+interval '10 seconds' FROM due
      WHERE r.bot=$1 AND r.update_id=due.update_id
      RETURNING r.update_id,r.managed_by AS account,r.managed_target AS target,r.person,due.chat`,
    [bot],
  );
  return rows[0];
}
export async function releaseAdmission(
  query: TransactionQuery,
  { account, target, bot, person, chat }: Admission,
) {
  await query(
    `UPDATE community_join_requests r SET released=true,finished=true FROM community_invitations i
    WHERE i.digest=r.digest AND r.managed_by=$1 AND r.managed_target=$2 AND r.bot=$3 AND r.person=$4 AND r.person=i.person AND i.chat=$5
     AND NOT r.released`,
    [account, target, bot, person, chat],
  );
}

export async function dispatchApproval(
  bot: string,
  update: string,
  account: string,
  target: string,
) {
  // Persist before the provider call, independently of its response or the observation transaction.
  await db.query(
    "UPDATE community_join_requests SET managed_by=$3,managed_target=$4,settle_after=clock_timestamp()+interval '45 seconds' WHERE bot=$1 AND update_id=$2",
    [bot, update, account, target],
  );
}
export async function transferAdmission(
  query: TransactionQuery,
  { account, target, bot, person, chat }: Admission,
  next: string,
  nextTarget: string,
) {
  await query(
    "UPDATE community_join_requests r SET managed_by=$5,managed_target=$6 FROM community_invitations i WHERE i.digest=r.digest AND i.chat=$7 AND r.managed_by=$1 AND r.managed_target=$2 AND r.bot=$3 AND r.person=$4 AND r.person=i.person AND NOT r.released",
    [account, target, bot, person, next, nextTarget, chat],
  );
}

/** Accounts Telegram has confirmed in a closed group. */
export async function confirmedMembers() {
  const { rows } = await db.query<{ account: string }>(
    "SELECT DISTINCT account_id AS account FROM community_membership_observations WHERE member",
  );
  return rows.map((r) => r.account);
}

/** The cabinet a person of the bot has linked. */
export function accountOf(bot: string, person: string) {
  return confirmedTelegramAccount(
    (statement, parameters) => db.query(statement, parameters),
    bot,
    person,
  );
}

// Leaving clears the approval and releases the admission, so either mark tells of an entry.
// After two cabinets are joined, the person still names the entry through the other one.
export async function enteredTargets(
  account: string,
  person: string | null,
  targets: string[],
  since: Date,
) {
  const { rows } = await db.query<{ target: string }>(
    `SELECT DISTINCT i.target FROM community_join_requests r JOIN community_invitations i USING(digest,person)
     JOIN community_source_cursor e ON e.bot=r.bot AND e.chat=i.chat AND e.person=r.person
     WHERE (r.approved OR r.released) AND (i.account_id=$1 OR r.person=$2) AND i.target=ANY($3::uuid[])
       AND to_timestamp(e.occurred_at)>=date_trunc('second',$4::timestamptz)`,
    [account, person, targets, since],
  );
  return new Set(rows.map((row) => row.target));
}
// Late is counted from the admission in Telegram, however long the worker was away.
export async function queueGreetings(bot: string, targets: string[]) {
  await db.query(
    `INSERT INTO community_greetings(bot,chat,person,created_at)
     SELECT DISTINCT r.bot,i.chat,r.person,coalesce(to_timestamp(nullif(e.occurred_at,0)),now())
     FROM community_managed_reviews r JOIN community_invitations i USING(digest,person)
     LEFT JOIN community_source_cursor e ON e.bot=r.bot AND e.chat=i.chat AND e.person=r.person
     WHERE r.bot=$1 AND r.managed_target=ANY($2::uuid[])
       AND NOT EXISTS(SELECT FROM community_greetings g WHERE g.bot=r.bot AND g.chat=i.chat AND g.person=r.person)
     ON CONFLICT DO NOTHING`,
    [bot, targets],
  );
}
export async function nextGreeting(bot: string) {
  const { rows } = await db.query<{
    chat: string;
    person: string;
    attempts: number;
    late: boolean;
  }>(
    `UPDATE community_greetings SET retry_after=now()+(attempts+1)*interval '30 seconds'
     WHERE (bot,chat,person)=(SELECT bot,chat,person FROM community_greetings
       WHERE bot=$1 AND state='pending' AND retry_after<=now() ORDER BY retry_after LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING chat,person,attempts,created_at<now()-interval '1 day' AS late`,
    [bot],
  );
  return rows[0];
}
export async function claimGreeting(bot: string, chat: string, person: string) {
  const { rowCount } = await db.query(
    "UPDATE community_greetings SET state='sending',attempts=attempts+1 WHERE bot=$1 AND chat=$2 AND person=$3 AND state='pending'",
    [bot, chat, person],
  );
  return rowCount === 1;
}
export async function settleGreeting(
  bot: string,
  chat: string,
  person: string,
  state: "pending" | "delivered" | "rejected" | "unknown" | "skipped",
) {
  await db.query(
    "UPDATE community_greetings SET state=$4 WHERE bot=$1 AND chat=$2 AND person=$3 AND state IN ('pending','sending')",
    [bot, chat, person, state],
  );
}
