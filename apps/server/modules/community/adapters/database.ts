import { Pool } from "pg";
import { createHash } from "node:crypto";
const db = new Pool({ allowExitOnIdle: true });
const digest = (url: string) => createHash("sha256").update(url).digest("hex");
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
export async function lookupInvitation(bot: string, chat: string, url: string) {
  return (
    await db.query<{
      account_id: string;
      target: string;
      person: string;
      active: boolean;
    }>(
      "SELECT account_id,target,person,expires>now() AS active FROM community_invitations WHERE digest=$1 AND bot=$2 AND chat=$3",
      [digest(url), bot, chat],
    )
  ).rows[0];
}
export async function markRequested(url: string) {
  await db.query(
    "UPDATE community_invitations SET requested=true WHERE digest=$1",
    [digest(url)],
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
        "SELECT 1 FROM community_invitations WHERE bot=$1 AND chat=$2 AND person=$3 AND account_id=$4 AND requested AND expires>now() LIMIT 1",
        [bot, chat, person, account],
      )
    ).rowCount === 1
  );
}
export async function clearRequests(
  bot: string,
  chat: string,
  person: string,
  account: string,
) {
  await db.query(
    "UPDATE community_invitations SET requested=false WHERE bot=$1 AND chat=$2 AND person=$3 AND account_id=$4 AND requested",
    [bot, chat, person, account],
  );
}
