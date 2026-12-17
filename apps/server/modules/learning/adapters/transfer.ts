import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import type { TransferSnapshot } from "../../../../../packages/contracts/transfer.js";
import type { ProgressHandle } from "../transfer.js";

// SQL identifiers and parameter positions come only from this closed table.
const targets = {
  read: {
    table: "learning_lessons",
    target: "material",
    fields: "completed,updated_at",
    values: "$3,$4",
  },
  bookmark: {
    table: "learning_bookmarks",
    target: "material_id",
    fields: "saved_at",
    values: "$3",
  },
  position: {
    table: "learning_positions",
    target: "recording",
    fields: "seconds",
    values: "$3",
  },
} as const;

export async function progressStamp(
  query: TransactionQuery,
  key: ProgressHandle,
) {
  const { table, target } = targets[key.kind];
  const { rows } = await query<{ stamp: string }>(
    `SELECT coalesce(transfer_stamp::text,'local') AS stamp FROM ${table} WHERE account_id=$1 AND ${target}=$2`,
    [key.account, key.target],
  );
  return rows[0]?.stamp ?? null;
}
export async function removeImportedProgress(
  query: TransactionQuery,
  key: ProgressHandle,
  stamp: string,
) {
  const { table, target } = targets[key.kind];
  const { rows } = await query(
    `DELETE FROM ${table} WHERE account_id=$1 AND ${target}=$2 AND transfer_stamp=$3 RETURNING ${target}`,
    [key.account, key.target, stamp],
  );
  if (!rows.length) throw new Error("Progress changed");
}
export async function importProgress(
  query: TransactionQuery,
  key: ProgressHandle,
  item: TransferSnapshot["progress"][number],
) {
  if (key.kind !== item.kind) throw new Error("Progress kind mismatch");
  const { table, target, fields, values } = targets[key.kind];
  const args =
    item.kind === "read"
      ? [item.completed, item.at]
      : [item.kind === "bookmark" ? item.at : item.seconds];
  const { rows } = await query<{ stamp: string }>(
    `INSERT INTO ${table}(account_id,${target},${fields},transfer_stamp)
      VALUES($1,$2,${values},gen_random_uuid()) RETURNING transfer_stamp AS stamp`,
    [key.account, key.target, ...args],
  );
  return rows[0]!.stamp;
}
