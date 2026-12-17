import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { MergePreview } from "../../../../../packages/contracts/contact-result.js";
import type { PrepareAccountMerge } from "../../../../../packages/runtime/account-merge.js";
import { emailLock } from "./database.js";

export type ContactSession = {
  accountId: string;
  sessionId: string;
  prepare: PrepareAccountMerge | undefined;
};

export interface MergeChange {
  id: string;
  account_id: string;
  kind: "email" | "telegram" | "unlink";
  bot: string;
  old_email: string | null;
  old_telegram: string | null;
  new_email: string | null;
  next_telegram: string | null;
  initial_version: number;
  target_id: string | null;
  target_version: number | null;
  confirmation: string | null;
  preview: MergePreview | null;
  facts_hash: string | null;
}

export function reviewResponse(row: MergeChange) {
  return Response.json({
    id: row.id,
    state: "review",
    confirmation: row.confirmation,
    preview: row.preview,
  });
}

// Never detach an existing sign-in method to make a pair fit. A buyer with
// only an email and one with only Telegram are the only compatible pair.
function verifiedPair(row: MergeChange) {
  if (
    row.target_id === null ||
    row.target_version === null ||
    row.target_id === row.account_id
  )
    return null;
  if (
    row.kind === "email" &&
    !row.old_email &&
    row.old_telegram &&
    row.new_email
  )
    return {
      source: row.target_id,
      destination: row.account_id,
      email: row.new_email,
      telegramId: row.old_telegram,
    };
  if (
    row.kind === "telegram" &&
    !row.old_telegram &&
    row.next_telegram &&
    row.old_email
  )
    return {
      source: row.account_id,
      destination: row.target_id,
      email: row.old_email,
      telegramId: row.next_telegram,
    };
  return null;
}

async function lockOwners(
  db: PoolClient,
  row: MergeChange,
  actor: ContactSession,
) {
  const pair = verifiedPair(row);
  if (!pair) return null;
  const { source, destination, email, telegramId } = pair;
  await db.query(emailLock, [email]);
  await db.query("LOCK TABLE identity.author IN SHARE MODE");
  // Lock both owners first, in the same order even for competing reviews
  // initiated in opposite browsers. A new role must not attach mid-merge.
  const owners = await db.query(
    `SELECT id FROM identity."user" u
     WHERE ((id=$1 AND contact_version=$2) OR (id=$3 AND contact_version=$4))
       AND ((id=$5 AND email=$6 AND "emailVerified") OR (id=$7 AND email IS NULL))
       AND NOT EXISTS (SELECT FROM identity.author WHERE user_id=u.id)
       AND NOT EXISTS (SELECT FROM identity.legacy_demo_author WHERE user_id=u.id)
       AND NOT EXISTS (SELECT FROM identity.account WHERE "userId"=u.id)
       AND NOT EXISTS (SELECT FROM identity.account_merge WHERE source_id=u.id)
     ORDER BY id FOR UPDATE`,
    [
      row.account_id,
      row.initial_version,
      row.target_id,
      row.target_version,
      source,
      email,
      destination,
    ],
  );
  if (owners.rowCount !== 2) return null;
  const live = await db.query(
    `SELECT FROM identity.session WHERE id=$1 AND "userId"=$2 AND "expiresAt">clock_timestamp() FOR UPDATE`,
    [actor.sessionId, actor.accountId],
  );
  if (!live.rowCount) return null;
  const { rows: links } = await db.query<{
    account_id: string;
    telegram_id: string;
    bot: string;
  }>(
    "SELECT account_id,telegram_id,bot FROM identity.telegram_link WHERE account_id IN ($1,$2) FOR UPDATE",
    [source, destination],
  );
  const [link] = links;
  return links.length === 1 &&
    link?.bot === row.bot &&
    link.account_id === destination &&
    link.telegram_id === telegramId
    ? pair
    : null;
}

// A fresh plan is built twice, once after both proofs and once under lock
// after consent. No move is possible unless the displayed facts still match.
export async function combineBuyers(
  db: PoolClient,
  actor: ContactSession,
  row: MergeChange,
  confirmed: boolean,
) {
  const pair = await lockOwners(db, row, actor);
  if (!pair || !actor.prepare) return null;
  const { source, destination, email, telegramId } = pair;
  await db.query("SET LOCAL search_path=public,identity");
  const plan = await actor.prepare((sql, args) => db.query(sql, args), {
    source,
    destination,
  });
  if (!plan) return null;
  const preview: MergePreview = { email, telegramId, ...plan.summary };
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([preview, plan.facts]))
    .digest("hex");
  if (!confirmed) {
    row.confirmation = randomUUID();
    row.preview = preview;
    await db.query(
      `UPDATE identity.contact_change SET stage='review',otp_hash=NULL,telegram_attempt=NULL,
       target_id=$2,target_version=$3,next_telegram=$4,confirmation=$5,preview=$6,facts_hash=$7
       WHERE id=$1`,
      [
        row.id,
        row.target_id,
        row.target_version,
        row.next_telegram,
        row.confirmation,
        preview,
        fingerprint,
      ],
    );
    return reviewResponse(row);
  }
  if (row.facts_hash !== fingerprint) return null;
  const accepted = await db.query(
    `UPDATE identity.contact_change SET stage='merged',confirmation=NULL,preview=NULL,facts_hash=NULL
     WHERE id=$1 AND stage='review' AND expires>clock_timestamp()`,
    [row.id],
  );
  if (!accepted.rowCount) return null;
  await plan.apply();
  // Retain the former ID for immutable history, with no identity to log in as.
  await db.query(
    `UPDATE identity."user" SET email=NULL,"emailVerified"=false,name='',image=NULL,
     contact_version=contact_version+1, "updatedAt"=now() WHERE id=$1`,
    [source],
  );
  await db.query(
    `UPDATE identity."user" SET email=$2,"emailVerified"=true,contact_version=contact_version+1,
     "updatedAt"=now() WHERE id=$1`,
    [destination, email],
  );
  await db.query(
    "INSERT INTO identity.account_merge(source_id,destination_id,change_id) VALUES($1,$2,$3)",
    [source, destination, row.id],
  );
  await db.query(
    `DELETE FROM identity.verification WHERE identifier='sign-in-otp-' || $1`,
    [email],
  );
  await db.query('DELETE FROM identity.session WHERE "userId" IN ($1,$2)', [
    source,
    destination,
  ]);
  return Response.json({ id: row.id, state: "merged" });
}
