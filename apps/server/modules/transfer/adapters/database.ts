import { Pool } from "pg";
import type { TransferCommand } from "../../../../../packages/contracts/transfer.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { scenarioPool } from "../../../../../packages/runtime/scenario-pool.js";
import { removeImportedBuyer } from "../../identity/index.js";
import { removeImportedGrant } from "../../access/index.js";
import type { Change, RecordEntry } from "../changes.js";
import { prepareSnapshot, TransferError, type State } from "../snapshot.js";
import { removeAlias } from "./library.js";
import { removeImportedProgress } from "../../learning/index.js";
import { planImport } from "./plan.js";

const database = new Pool({ allowExitOnIdle: true, ...scenarioPool() });

async function applyChange(query: TransactionQuery, row: Change) {
  const { id, handle, decision, insert, digest, stamp } = row;
  if (decision === "preserve" || decision === "same") return;
  if (decision !== "add") {
    if (!stamp) throw new Error("Missing transfer stamp");
    if (handle.kind === "grant")
      await removeImportedGrant(query, handle, stamp);
    else if (handle.kind === "buyer")
      await removeImportedBuyer(query, handle.account);
    else if (handle.kind === "alias")
      await removeAlias(query, handle.slug, stamp);
    else await removeImportedProgress(query, handle, stamp);
    await query("DELETE FROM transfer_ledger WHERE id=$1", [id]);
  }
  if (decision !== "remove") {
    if (!insert || !digest) throw new Error("Missing transfer proposal");
    const actual = await insert();
    await query(
      "INSERT INTO transfer_ledger(id,handle,digest,stamp) VALUES($1,$2,$3,$4)",
      [id, handle, digest, actual],
    );
  }
}

async function run(
  query: TransactionQuery,
  command: TransferCommand,
  writing: boolean,
) {
  const { action, snapshot } = command;
  const reverse = action === "undo" || action === "preview-rollback";
  const state = (
    await query<State>(
      writing
        ? "SELECT *,transaction_timestamp() AS clock FROM transfer_state FOR UPDATE"
        : "SELECT *,transaction_timestamp() AS clock FROM transfer_state",
    )
  ).rows[0]!;
  const prepared = prepareSnapshot(state, snapshot, reverse);
  const records = (
    await query<RecordEntry>("SELECT * FROM transfer_ledger ORDER BY id")
  ).rows;
  const { report, rows } = await planImport(
    query,
    snapshot,
    prepared,
    records,
    reverse,
    writing,
  );
  const confirmation = prepared.hash([
    state.revision,
    state.digest,
    state.reversed,
    reverse,
    prepared.digest,
    rows,
    report,
  ]);
  if ("confirmation" in command) {
    if (command.confirmation !== confirmation)
      throw new TransferError("transfer_confirmation_changed");
    if (!report.canApply) throw new TransferError("transfer_review_required");
    if (!prepared.same) {
      for (const row of rows) await applyChange(query, row);
      await query(
        `UPDATE transfer_state SET series=$1,revision=$2,boundary=$3,digest=$4,inventory=$5,as_of=$6,reversed=$7`,
        [
          snapshot.series,
          snapshot.revision,
          prepared.boundary,
          prepared.digest,
          JSON.stringify(prepared.inventory),
          snapshot.asOf,
          reverse,
        ],
      );
      await query(
        "INSERT INTO transfer_history(revision,reversed,confirmation,counts) VALUES($1,$2,$3,$4)",
        [snapshot.revision, reverse, confirmation, report.changes],
      );
    } else if (
      report.changes.add ||
      report.changes.remove ||
      report.changes.replace
    )
      throw new TransferError("new_transfer_revision_required");
  }
  return { ...report, confirmation };
}

export async function executeTransfer(command: TransferCommand) {
  const db = await database.connect();
  const writing = "confirmation" in command;
  try {
    await db.query(
      writing
        ? "BEGIN ISOLATION LEVEL SERIALIZABLE"
        : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    const result = await run(
      (sql, args) => db.query(sql, args),
      command,
      writing,
    );
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}

export async function resolveFormerLesson(slug: string) {
  const { rows } = await database.query<{ material: string }>(
    "SELECT material FROM transfer_alias WHERE slug=$1",
    [slug],
  );
  return rows[0] ?? null;
}
