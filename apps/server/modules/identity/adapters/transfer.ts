import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { botIdentity } from "./telegram.js";

type Login = { email: string | null; telegram: string | null };

export function transferBot() {
  return {
    id: botIdentity(),
    name:
      botIdentity() === "controlled"
        ? "controlled_club_bot"
        : process.env.TELEGRAM_BOT_USERNAME,
  };
}

export async function inspectImportedBuyer(
  query: TransactionQuery,
  id: string,
  login?: Login,
) {
  const result = await query<{
    stamp: string | null;
    used: boolean;
    occupied: boolean;
  }>(
    `SELECT
    (SELECT concat_ws('/',coalesce(u.transfer_stamp::text,'local'),
                  CASE WHEN l.bot IS NOT NULL THEN coalesce(l.transfer_stamp::text,'local') END)
       FROM identity."user" u LEFT JOIN identity.telegram_link l ON l.account_id=u.id AND l.bot=$2
      WHERE u.id=$1) AS stamp,
    EXISTS(SELECT FROM identity.imported_buyer WHERE account_id=$1 AND used)
     OR EXISTS(SELECT FROM identity.session WHERE "userId"=$1)
     OR EXISTS(SELECT FROM identity.account_recovery WHERE account_id=$1)
     OR EXISTS(SELECT FROM identity.contact_change WHERE account_id=$1)
     OR EXISTS(SELECT FROM identity.membership_reconciliation WHERE account_id=$1)
     AS used,
    EXISTS(SELECT FROM identity."user" WHERE id<>$1 AND lower(email)=$3)
     OR EXISTS(SELECT FROM identity.telegram_link WHERE account_id<>$1 AND bot=$2 AND telegram_id=$4)
     OR EXISTS(SELECT FROM identity.author WHERE user_id=$1)
     OR EXISTS(SELECT FROM identity.legacy_demo_author WHERE user_id=$1)
     OR EXISTS(SELECT FROM identity.account WHERE "userId"=$1)
     OR EXISTS(SELECT FROM identity.account_merge WHERE source_id=$1 OR destination_id=$1)
     OR EXISTS(SELECT FROM identity.telegram_link WHERE account_id=$1 AND bot<>$2)
     AS occupied`,
    [id, botIdentity(), login?.email ?? null, login?.telegram ?? null],
  );
  return result.rows[0]!;
}

export async function importBuyer(
  query: TransactionQuery,
  id: string,
  login: Login,
) {
  await query(
    `INSERT INTO identity."user"(id,name,email,"emailVerified","createdAt","updatedAt",transfer_stamp)
              VALUES ($1,'',$2,$2::text IS NOT NULL,now(),now(),gen_random_uuid())`,
    [id, login.email],
  );
  await query("INSERT INTO identity.imported_buyer(account_id) VALUES($1)", [
    id,
  ]);
  if (login.telegram)
    await query(
      "INSERT INTO identity.telegram_link(bot,telegram_id,account_id,transfer_stamp) VALUES($1,$2,$3,gen_random_uuid())",
      [botIdentity(), login.telegram, id],
    );
  return (await inspectImportedBuyer(query, id)).stamp!;
}

export async function removeImportedBuyer(query: TransactionQuery, id: string) {
  const removed = await query(
    `DELETE FROM identity."user" u USING identity.imported_buyer i
   WHERE u.id=$1 AND i.account_id=u.id AND NOT i.used RETURNING u.id`,
    [id],
  );
  if (!removed.rows.length) throw new Error("Buyer changed");
}

// A login transferred from a previous installation (including a merged login)
// cannot serve as a local opt-in to optional messages.
export async function importedAccounts(query: TransactionQuery, ids: string[]) {
  const rows = await query<{ id: string }>(
    `
 SELECT account_id AS id FROM identity.imported_buyer WHERE account_id=ANY($1::text[])
 UNION SELECT m.destination_id FROM identity.account_merge m
   JOIN identity.imported_buyer i ON i.account_id=m.source_id
   WHERE m.destination_id=ANY($1::text[])`,
    [ids],
  );
  return new Set(rows.rows.map((row) => row.id));
}
