import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { lockClub } from "./club.js";

export type GrantHandle = {
  kind: "grant";
  account: string;
  basis: string;
  right: "club" | "course" | "material" | "community";
  target: string;
};
export type GrantWindow = {
  startsAt: string;
  expiresAt: string | null;
  cohort: boolean;
};

export async function inspectTransferAccess(
  query: TransactionQuery,
  account: string,
  membership: string,
  previous: string[],
  writing: boolean,
) {
  if (writing) await lockClub({ query }, account);
  const { rows } = await query<{ lifetime: boolean; other: boolean }>(
    `SELECT EXISTS(SELECT FROM access_purchase_rights WHERE account_id=$1 AND kind='club' AND revoked_at IS NULL
    AND expires_at IS NULL AND purchase_id<>$2) AS lifetime,
    EXISTS(SELECT FROM access_purchase_rights WHERE account_id=$1 AND purchase_id<>ALL($3::uuid[]))
    OR EXISTS(SELECT FROM access_course_grants WHERE account_id=$1)
    OR EXISTS(SELECT FROM access_material_grants WHERE account_id=$1) AS other`,
    [account, membership, previous],
  );
  return rows[0]!;
}

function coordinates(key: GrantHandle) {
  return [key.basis, key.right, key.target, key.account];
}
export async function grantStamp(query: TransactionQuery, key: GrantHandle) {
  const { rows } = await query<{ stamp: string; account_id: string }>(
    "SELECT xmin::text AS stamp,account_id FROM access_purchase_rights WHERE purchase_id=$1 AND kind=$2 AND target_id=$3",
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
    "DELETE FROM access_purchase_rights WHERE purchase_id=$1 AND kind=$2 AND target_id=$3 AND account_id=$4 AND xmin::text=$5 RETURNING purchase_id",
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
    `INSERT INTO access_purchase_rights(purchase_id,kind,target_id,account_id,starts_at,expires_at,cohort_cutover,migration_title)
 VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $7 THEN $5::timestamptz END,CASE $2::text WHEN 'club' THEN 'Клуб по праву на курс' WHEN 'community' THEN 'Сообщество по прежним условиям' WHEN 'material' THEN 'Материал по прежним условиям' ELSE 'Курс по прежним условиям' END)
 RETURNING xmin::text AS stamp`,
    [...coordinates(key), window.startsAt, window.expiresAt, window.cohort],
  );
  return result.rows[0]!.stamp;
}
