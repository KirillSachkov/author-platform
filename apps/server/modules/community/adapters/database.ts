import { Pool } from "pg";
import { createHash } from "node:crypto";
const db = new Pool({ allowExitOnIdle: true });
const digest = (url: string) => createHash("sha256").update(url).digest("hex");
export async function beginObservation() {
  return (
    await db.query<{ id: string }>(
      "SELECT nextval('community_observation_order')::text AS id",
    )
  ).rows[0]!.id;
}
export async function observeMembership(
  account: string,
  target: string,
  bot: string,
  person: string,
  member: boolean,
  observation: string,
) {
  await db.query(
    `INSERT INTO community_membership_observations(account_id,target,contact,member,observation) VALUES ($1,$2,activity.contact_ref($3,$4),$5,$6)
    ON CONFLICT(account_id,target,contact) DO UPDATE SET member=excluded.member,observation=excluded.observation WHERE community_membership_observations.observation<excluded.observation`,
    [account, target, bot, person, member, observation],
  );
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
    target: string;
    expires: number;
  }>(
    `
    WITH claimed AS (
      UPDATE community_join_requests SET retry_after=now()+interval '45 seconds'
      WHERE (bot,update_id)=(SELECT bot,update_id FROM community_join_requests WHERE bot=$1 AND NOT finished AND retry_after<=now() ORDER BY update_id LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING *
    )
    SELECT r.update_id,r.person,r.approved,i.person AS recipient,i.account_id,i.chat,i.expires>now() AS active,i.target,extract(epoch FROM i.expires)::float8 AS expires
    FROM claimed r JOIN community_invitations i USING(digest)`,
    [bot],
  );
  return row.rows[0];
}
export async function awaitMembership(bot: string, update: string) {
  await db.query(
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
