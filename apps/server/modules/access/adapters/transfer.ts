import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { clubId } from "../../../../../packages/contracts/club-id.js";
import { lockClub } from "./club.js";

const rosterTitle = "Клуб участнику на дату переезда";
// Always its own right: a later correction of the list must not take it away.
export async function issueRosterPlace(
  query: TransactionQuery,
  account: string,
  basis: string,
  communities: string[],
) {
  await lockClub({ query }, account);
  await query(
    `INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,starts_at,migration_title)
     SELECT $1,$2,kind,id,now(),$4 FROM jsonb_to_recordset($3) AS p(kind text,id uuid)`,
    [
      basis,
      account,
      JSON.stringify([
        { kind: "club", id: clubId },
        ...communities.map((id) => ({ kind: "community", id })),
      ]),
      rosterTitle,
    ],
  );
}

export async function rosterPlaceHolder(
  query: TransactionQuery,
  basis: string,
) {
  const { rows } = await query<{ account_id: string }>(
    "SELECT account_id FROM access_purchase_rights WHERE purchase_id=$1 AND kind='club' AND revoked_at IS NULL",
    [basis],
  );
  return rows[0]?.account_id;
}

export async function withdrawRosterPlace(
  query: TransactionQuery,
  basis: string,
) {
  // Like issueRosterPlace, take the account lock after the roster lock,
  // before locking rights rows. A concurrent merge can move the grant.
  const owner = await rosterPlaceHolder(query, basis);
  if (owner) {
    await lockClub({ query }, owner);
    const current = await rosterPlaceHolder(query, basis);
    if (current && current !== owner) throw new Error("Roster holder changed");
  }
  await query(
    "UPDATE access_purchase_rights SET revoked_at=now() WHERE purchase_id=$1 AND revoked_at IS NULL",
    [basis],
  );
}

// A place released by «Это не я» is not a decision about the cabinet.
export async function clubRevoked(query: TransactionQuery, account: string) {
  const { rows } = await query(
    `SELECT FROM access_purchase_rights WHERE account_id=$1 AND kind='club' AND revoked_at IS NOT NULL
      AND migration_title IS DISTINCT FROM $2
      AND NOT EXISTS(SELECT FROM access_purchase_rights WHERE account_id=$1 AND kind='club' AND revoked_at IS NULL
        AND (expires_at IS NULL OR expires_at>access_term_now())) LIMIT 1`,
    [account, rosterTitle],
  );
  return rows.length > 0;
}
