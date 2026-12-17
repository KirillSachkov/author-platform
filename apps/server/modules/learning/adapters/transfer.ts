import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import type { TransferSnapshot } from "../../../../../packages/contracts/transfer.js";
import type { ProgressHandle } from "../transfer.js";

const targets = {
  read: {
    select:
      "SELECT coalesce(transfer_stamp::text,'local') AS stamp FROM learning_lessons WHERE account_id=$1 AND material=$2",
    remove:
      "DELETE FROM learning_lessons WHERE account_id=$1 AND material=$2 AND transfer_stamp=$3 RETURNING material",
    insert:
      "INSERT INTO learning_lessons(account_id,material,completed,updated_at,transfer_stamp) VALUES($1,$2,$3,$4,gen_random_uuid()) RETURNING transfer_stamp AS stamp",
  },
  bookmark: {
    select:
      "SELECT coalesce(transfer_stamp::text,'local') AS stamp FROM learning_bookmarks WHERE account_id=$1 AND material_id=$2",
    remove:
      "DELETE FROM learning_bookmarks WHERE account_id=$1 AND material_id=$2 AND transfer_stamp=$3 RETURNING material_id",
    insert:
      "INSERT INTO learning_bookmarks(account_id,material_id,saved_at,transfer_stamp) VALUES($1,$2,$3,gen_random_uuid()) RETURNING transfer_stamp AS stamp",
  },
  position: {
    select:
      "SELECT coalesce(transfer_stamp::text,'local') AS stamp FROM learning_positions WHERE account_id=$1 AND recording=$2",
    remove:
      "DELETE FROM learning_positions WHERE account_id=$1 AND recording=$2 AND transfer_stamp=$3 RETURNING recording",
    insert:
      "INSERT INTO learning_positions(account_id,recording,seconds,transfer_stamp) VALUES($1,$2,$3,gen_random_uuid()) RETURNING transfer_stamp AS stamp",
  },
} as const;

export async function progressStamp(
  query: TransactionQuery,
  key: ProgressHandle,
) {
  const { rows } = await query<{ stamp: string }>(targets[key.kind].select, [
    key.account,
    key.target,
  ]);
  return rows[0]?.stamp ?? null;
}
export async function removeImportedProgress(
  query: TransactionQuery,
  key: ProgressHandle,
  stamp: string,
) {
  const { rows } = await query(targets[key.kind].remove, [
    key.account,
    key.target,
    stamp,
  ]);
  if (!rows.length) throw new Error("Progress changed");
}
export async function importProgress(
  query: TransactionQuery,
  key: ProgressHandle,
  item: TransferSnapshot["progress"][number],
) {
  if (key.kind !== item.kind) throw new Error("Progress kind mismatch");
  const args =
    item.kind === "read"
      ? [item.completed, item.at]
      : [item.kind === "bookmark" ? item.at : item.seconds];
  const { rows } = await query<{ stamp: string }>(targets[key.kind].insert, [
    key.account,
    key.target,
    ...args,
  ]);
  return rows[0]!.stamp;
}
