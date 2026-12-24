import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { clubId } from "../../../../../packages/contracts/club-id.js";
import { lockClub } from "./club.js";

import type { GrantHandle, GrantWindow } from "../transfer.js";

export async function inspectTransferAccess(
  query: TransactionQuery,
  account: string,
  membership: string,
  previous: string[],
  writing: boolean,
  roster: string[] = [],
) {
  if (writing) await lockClub({ query }, account);
  const { rows } = await query<{
    lifetime: boolean;
    future: boolean;
    other: boolean;
  }>(
    `WITH independent AS (
      SELECT starts_at FROM access_purchase_rights WHERE account_id=$1 AND kind='club' AND revoked_at IS NULL
      AND expires_at IS NULL AND purchase_id<>$2 AND purchase_id<>ALL($4::uuid[])
    )
    SELECT EXISTS(SELECT FROM independent WHERE starts_at<=access_term_now()) AS lifetime,
    EXISTS(SELECT FROM independent WHERE starts_at>access_term_now()) AS future,
    EXISTS(SELECT FROM access_purchase_rights WHERE account_id=$1 AND purchase_id<>ALL($3::uuid[]))
    OR EXISTS(SELECT FROM access_course_grants WHERE account_id=$1)
    OR EXISTS(SELECT FROM access_material_grants WHERE account_id=$1) AS other`,
    [account, membership, previous, roster],
  );
  return rows[0]!;
}

function coordinates(key: GrantHandle) {
  return [key.basis, key.right, key.target, key.account];
}
export async function grantStamp(query: TransactionQuery, key: GrantHandle) {
  const { rows } = await query<{ stamp: string; account_id: string }>(
    "SELECT coalesce(transfer_stamp::text,'local') AS stamp,account_id FROM access_purchase_rights WHERE purchase_id=$1 AND kind=$2 AND target_id=$3",
    coordinates(key).slice(0, 3),
  );
  const row = rows[0];
  return row ? (row.account_id === key.account ? row.stamp : "foreign") : null;
}

export async function removeImportedGrant(
  query: TransactionQuery,
  key: GrantHandle,
  stamp: string,
) {
  const { rows } = await query(
    "DELETE FROM access_purchase_rights WHERE purchase_id=$1 AND kind=$2 AND target_id=$3 AND account_id=$4 AND transfer_stamp=$5 RETURNING purchase_id",
    [...coordinates(key), stamp],
  );
  if (!rows.length) throw new Error("Grant changed");
}

export async function importGrant(
  query: TransactionQuery,
  key: GrantHandle,
  window: GrantWindow,
) {
  const result = await query<{ stamp: string }>(
    `INSERT INTO access_purchase_rights(purchase_id,kind,target_id,account_id,starts_at,expires_at,cohort_cutover,migration_title,transfer_stamp)
 VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $7 THEN $5::timestamptz END,CASE $2::text WHEN 'club' THEN 'Клуб по праву на курс' WHEN 'community' THEN 'Сообщество по прежним условиям' WHEN 'material' THEN 'Материал по прежним условиям' ELSE 'Курс по прежним условиям' END,gen_random_uuid())
 RETURNING transfer_stamp AS stamp`,
    [...coordinates(key), window.startsAt, window.expiresAt, window.cohort],
  );
  return result.rows[0]!.stamp;
}

const rosterTitle = "Клуб участнику на дату переезда";
// Always its own right: a later correction or rollback of the import must not
// take the place away.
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
