import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { Pool } from "pg";
import { createHash } from "node:crypto";
const db = new Pool({ allowExitOnIdle: true });
const digest = (url: string) => createHash("sha256").update(url).digest("hex");
export async function observeMembership<T extends { state: string }>(
  account: string,
  target: string,
  bot: string,
  person: string,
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
        `UPDATE community_join_requests r SET finished=true,settle_after=NULL,approved=(r.approved OR r.managed_by=$3) IS TRUE FROM community_invitations i
         WHERE r.digest=i.digest AND r.bot=$1 AND r.person=$2 AND i.person=r.person
           AND ((i.account_id=$3 AND i.target=$4 AND NOT r.finished AND (r.managed_by IS NOT NULL OR r.approved)) OR (r.managed_by=$3 AND r.managed_target=$4 AND NOT r.released AND r.settle_after IS NOT NULL))`,
        [bot, person, account, target],
      );
    }
    if (result.state === "outside" || result.state === "restricted") {
      await client.query(
        `UPDATE community_join_requests r SET released=true FROM community_invitations i
        WHERE i.digest=r.digest AND r.bot=$1 AND r.person=$2 AND i.person=r.person AND r.managed_by=$3 AND r.managed_target=$4
          AND r.finished AND NOT r.released AND r.settle_after IS NULL`,
        [bot, person, account, target],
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
export async function queueRequest(
  bot: string,
  update: number,
  chat: string,
  person: string,
  url: string,
) {
  return (
    (
      await db.query(
        `INSERT INTO community_join_requests(bot, update_id,digest,person)
    SELECT bot,$2,digest,$4 FROM community_invitations WHERE bot=$1 AND chat=$3 AND digest=$5
    ON CONFLICT DO NOTHING`,
        [bot, update, chat, person, digest(url)],
      )
    ).rowCount === 1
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
    unsettled: boolean;
    target: string;
    expires: number;
  }>(
    `
    WITH claimed AS (
      UPDATE community_join_requests SET retry_after=now()+interval '45 seconds'
      WHERE (bot,update_id)=(SELECT bot,update_id FROM community_join_requests WHERE bot=$1 AND NOT finished AND retry_after<=now() ORDER BY update_id LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING *
    )
    SELECT r.update_id,r.person,r.approved,r.settle_after IS NOT NULL AS unsettled,i.person AS recipient,i.account_id,i.chat,i.expires>now() AS active,i.target,extract(epoch FROM i.expires)::float8 AS expires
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
) {
  return (
    await query<{
      target: string;
      chat: string;
      unsettled: boolean;
      can_cancel: boolean;
    }>(
      `SELECT r.managed_target AS target,i.chat,bool_or(r.settle_after IS NOT NULL) AS unsettled,coalesce(max(r.settle_after)<=clock_timestamp(),false) AS can_cancel FROM community_join_requests r JOIN community_invitations i USING(digest)
      WHERE r.managed_by=$1 AND r.bot=$2 AND r.person=$3 AND r.person=i.person AND NOT r.released
      GROUP BY i.chat,r.managed_target ORDER BY i.chat,target`,
      [account, bot, person],
    )
  ).rows;
}
export async function releaseAdmission(
  query: TransactionQuery,
  account: string,
  target: string,
  bot: string,
  person: string,
) {
  await query(
    `UPDATE community_join_requests r SET released=true,finished=true FROM community_invitations i
    WHERE i.digest=r.digest AND r.managed_by=$1 AND r.managed_target=$2 AND r.bot=$3 AND r.person=$4 AND r.person=i.person
     AND NOT r.released`,
    [account, target, bot, person],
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
  account: string,
  target: string,
  bot: string,
  person: string,
  next: string,
  nextTarget: string,
) {
  await query(
    "UPDATE community_join_requests SET managed_by=$5,managed_target=$6 WHERE managed_by=$1 AND managed_target=$2 AND bot=$3 AND person=$4 AND NOT released",
    [account, target, bot, person, next, nextTarget],
  );
}

export async function clearDispatch(
  query: TransactionQuery,
  bot: string,
  update: string,
) {
  await query(
    "UPDATE community_join_requests SET managed_by=NULL,managed_target=NULL WHERE bot=$1 AND update_id=$2",
    [bot, update],
  );
}
