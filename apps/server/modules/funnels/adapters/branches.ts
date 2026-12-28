import type { PoolClient } from "pg";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import type { FunnelBranch } from "../../../../../packages/contracts/funnels.js";
import { telegramSnapshot } from "../../identity/index.js";
import { inWaitlist, purchaseSnapshot } from "../../commerce/index.js";
import { hasOpened } from "../../activity/index.js";
import { eligible } from "./audience.js";

// Settlement already holds the activity journal lock. Read committed facts here.
// The send gate still serializes each offer reminder with link and payment writes.
export async function matchesBranch(
  db: PoolClient,
  bot: string,
  chat: string,
  branch: FunnelBranch,
) {
  if (branch.kind === "entered") {
    const rows = await db.query(
      "SELECT 1 FROM funnels.event WHERE bot=$1 AND contact_id=$2 AND action='entry' AND source_tag=$3 LIMIT 1",
      [bot, chat, branch.target],
    );
    return rows.rows.length > 0;
  }
  const query: TransactionQuery = (sql, args) => db.query(sql, args);
  const account = await telegramSnapshot(query, bot, chat);
  if (branch.kind === "waiting")
    return inWaitlist(db, account ?? "bot:" + chat);
  if (!account) return false;
  const target = branch.target.toLowerCase();
  switch (branch.kind) {
    case "access":
      return eligible(account, target === "club" ? null : target);
    case "purchased":
      return purchaseSnapshot(query, account, target);
    case "lessonOpened":
    case "offerOpened":
      return hasOpened(account, branch.kind, target);
  }
}
