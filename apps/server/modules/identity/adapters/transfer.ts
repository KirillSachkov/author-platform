import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { historyOwners } from "./database.js";
import { botIdentity } from "./telegram.js";

export function transferBot() {
  return {
    id: botIdentity(),
    name:
      botIdentity() === "controlled"
        ? "controlled_club_bot"
        : process.env.TELEGRAM_BOT_USERNAME,
  };
}

// A login transferred from a previous installation (including a merged login)
// cannot serve as a local opt-in to optional messages.
export async function importedAccounts(query: TransactionQuery, ids: string[]) {
  const prior = await historyOwners(query, ids);
  const rows = await query<{ id: string }>(
    `SELECT account_id AS id FROM identity.imported_buyer WHERE account_id=ANY($1::text[])`,
    [[...ids, ...prior.keys()]],
  );
  return new Set(rows.rows.map((row) => prior.get(row.id) ?? row.id));
}
