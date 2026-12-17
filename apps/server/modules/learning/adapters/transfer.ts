import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import type { TransferSnapshot } from "../../../../../packages/contracts/transfer.js";
import type { ProgressHandle } from "../transfer.js";

export async function progressStamp(
  query: TransactionQuery,
  key: ProgressHandle,
) {
  const { rows } = await query<{ stamp: string }>(
    key.kind === "read"
      ? "SELECT xmin::text AS stamp FROM learning_lessons WHERE account_id=$1 AND material=$2"
      : key.kind === "bookmark"
        ? "SELECT xmin::text AS stamp FROM learning_bookmarks WHERE account_id=$1 AND material_id=$2"
        : "SELECT xmin::text AS stamp FROM learning_positions WHERE account_id=$1 AND recording=$2",
    [key.account, key.target],
  );
  return rows[0]?.stamp ?? null;
}
export async function removeImportedProgress(
  query: TransactionQuery,
  key: ProgressHandle,
  stamp: string,
) {
  const { rows } = await query(
    key.kind === "read"
      ? "DELETE FROM learning_lessons WHERE account_id=$1 AND material=$2 AND xmin::text=$3 RETURNING material"
      : key.kind === "bookmark"
        ? "DELETE FROM learning_bookmarks WHERE account_id=$1 AND material_id=$2 AND xmin::text=$3 RETURNING material_id"
        : "DELETE FROM learning_positions WHERE account_id=$1 AND recording=$2 AND xmin::text=$3 RETURNING recording",
    [key.account, key.target, stamp],
  );
  if (!rows.length) throw new Error("Progress changed");
}
export async function importProgress(
  query: TransactionQuery,
  key: ProgressHandle,
  item: TransferSnapshot["progress"][number],
) {
  const params = [key.account, key.target];
  const { rows } = await query<{ stamp: string }>(
    item.kind === "read"
      ? "INSERT INTO learning_lessons(account_id,material,completed,updated_at) VALUES($1,$2,$3,$4) RETURNING xmin::text AS stamp"
      : item.kind === "bookmark"
        ? "INSERT INTO learning_bookmarks(account_id,material_id,saved_at) VALUES($1,$2,$3) RETURNING xmin::text AS stamp"
        : "INSERT INTO learning_positions(account_id,recording,seconds) VALUES($1,$2,$3) RETURNING xmin::text AS stamp",
    [
      ...params,
      ...(item.kind === "read"
        ? [item.completed, item.at]
        : [item.kind === "bookmark" ? item.at : item.seconds]),
    ],
  );
  return rows[0]!.stamp;
}
