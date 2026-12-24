import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import type {
  RosterCommand,
  RosterPlace,
  TransferRoster,
} from "../../../../../packages/contracts/transfer-roster.js";
import {
  confirmedTelegramAccount,
  ensureTelegramBuyer,
  lockTelegram,
  transferBot,
} from "../../identity/index.js";
import {
  clubRevoked,
  clubRights,
  issueRosterPlace,
  rosterPlaceHolder,
  withdrawRosterPlace,
} from "../../access/index.js";
import { inspectTransferBilling } from "../../commerce/index.js";
import { clubMember, transferCommunities } from "../../community/index.js";
import type { TransferSnapshot } from "../../../../../packages/contracts/transfer.js";
import { planRoster, snapshotRefusals } from "../roster.js";
import { privateHash, TransferError } from "../snapshot.js";

const database = guarded(new Pool(poolSettings(2)));

async function transaction<T>(
  begin: string,
  work: (query: TransactionQuery) => Promise<T>,
) {
  const db = await database.connect();
  try {
    await db.query(begin);
    const result = await work((sql, args) => db.query(sql, args));
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}

type State = {
  revision: number;
  digest: string | null;
  cutover: Date | null;
  clock: Date;
  seed: string;
  transferred: boolean;
  source: string | null;
};
async function change(
  query: TransactionQuery,
  roster: TransferRoster,
  snapshot: TransferSnapshot,
  confirmation: string | undefined,
) {
  const state = (
    await query<State>(
      `SELECT r.revision,r.digest,r.cutover,transaction_timestamp() AS clock,t.seed,
         t.revision>0 AND NOT t.reversed AS transferred,t.digest AS source
       FROM transfer_roster_state r CROSS JOIN transfer_state t${confirmation ? " FOR UPDATE OF r" : ""}`,
    )
  ).rows[0]!;
  // Cabinets of the previous platform come first. Otherwise a visitor would
  // open a second cabinet and block the import of the real one.
  if (!state.transferred) throw new TransferError("transfer_required_first");
  if (privateHash(state.seed, [snapshot.series, snapshot]) !== state.source)
    throw new TransferError("transfer_snapshot_changed");
  const club = new Set(
    transferCommunities()
      .filter((c) => c.club)
      .map((c) => c.chat),
  );
  if (roster.groups.some((g) => (g.kind === "community") !== club.has(g.chat)))
    throw new TransferError("wrong_transfer_chat");
  const digest = privateHash(state.seed, roster);
  const entries = planRoster(roster, snapshotRefusals(snapshot));
  if (
    new Date(roster.cutover) > state.clock ||
    roster.revision < state.revision ||
    (roster.revision === state.revision && digest !== state.digest) ||
    // The day of the move is decided once. A correction cannot shift it.
    (state.cutover && state.cutover.toISOString() !== roster.cutover)
  )
    throw new TransferError("stale_roster");
  const bot = transferBot().id;
  const previous = new Map(
    (
      await query<{ telegram_id: string; state: string; claimed: boolean }>(
        "SELECT telegram_id,state,claimed_at IS NOT NULL AS claimed FROM transfer_roster WHERE bot=$1",
        [bot],
      )
    ).rows.map((row) => [row.telegram_id, row]),
  );
  const next = new Map(entries.map((e) => [e.telegram, e]));
  const eligible = entries.filter((e) => e.state === "eligible");
  const reasons: Record<string, number> = {};
  for (const { reason } of entries)
    if (reason) reasons[reason] = (reasons[reason] ?? 0) + 1;
  const report = {
    eligible: eligible.length,
    excluded: reasons,
    added: eligible
      .filter((e) => previous.get(e.telegram)?.state !== "eligible")
      .map((e) => e.telegram),
    withdrawn: [...previous.values()]
      .filter(
        (row) =>
          row.state === "eligible" &&
          next.get(row.telegram_id)?.state !== "eligible",
      )
      .map((row) => row.telegram_id),
    // A correction never takes back access that somebody already received.
    alreadyClaimed: [...previous.values()]
      .filter(
        (row) => row.claimed && next.get(row.telegram_id)?.state !== "eligible",
      )
      .map((row) => row.telegram_id),
    review: entries
      .filter((e) => e.reason === "monthly-in-course")
      .map((e) => e.telegram),
  };
  const expected = privateHash(state.seed, [
    state.revision,
    state.digest,
    digest,
    state.source,
    report,
  ]);
  if (confirmation !== undefined) {
    if (confirmation !== expected)
      throw new TransferError("transfer_confirmation_changed");
    // Repeat even an unchanged list: a newer transfer may refuse more people.
    // A received place stays, and its row follows the list in case of a release.
    await query("DELETE FROM transfer_roster WHERE bot=$1 AND basis IS NULL", [
      bot,
    ]);
    await query(
      "UPDATE transfer_roster SET state='excluded',reason='withdrawn' WHERE bot=$1",
      [bot],
    );
    await query(
      `INSERT INTO transfer_roster(bot,telegram_id,state,reason)
       SELECT $1,telegram,state,reason FROM jsonb_to_recordset($2) AS e(telegram text,state text,reason text)
       ON CONFLICT(bot,telegram_id) DO UPDATE SET state=excluded.state,reason=excluded.reason`,
      [bot, JSON.stringify(entries)],
    );
    await query(
      "UPDATE transfer_roster_state SET revision=$1,digest=$2,cutover=$3,applied_at=now()",
      [roster.revision, digest, roster.cutover],
    );
  }
  return { ...report, confirmation: expected };
}

async function status(query: TransactionQuery) {
  const bot = transferBot().id;
  const totals = (
    await query(
      `SELECT revision,cutover,
        (SELECT count(*)::int FROM transfer_roster WHERE bot=$1 AND state='eligible') AS eligible,
        (SELECT count(*)::int FROM transfer_roster WHERE bot=$1 AND claimed_at IS NOT NULL) AS claimed
       FROM transfer_roster_state`,
      [bot],
    )
  ).rows[0]!;
  const review = await query<{ telegram: string; reason: string }>(
    `SELECT telegram_id AS telegram,reason FROM transfer_roster_review WHERE bot=$1 ORDER BY seen_at,telegram_id`,
    [bot],
  );
  return { ...totals, review: review.rows };
}

export function executeRoster(command: RosterCommand) {
  return transaction(
    command.action === "apply"
      ? "BEGIN ISOLATION LEVEL SERIALIZABLE"
      : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
    async (query): Promise<object> =>
      command.action === "status"
        ? status(query)
        : change(
            query,
            command.roster,
            command.snapshot,
            command.action === "apply" ? command.confirmation : undefined,
          ),
  );
}

function review(query: TransactionQuery, telegram: string, reason: string) {
  return query(
    `INSERT INTO transfer_roster_review(bot,telegram_id,reason) VALUES($1,$2,$3)
     ON CONFLICT(bot,telegram_id) DO UPDATE SET reason=excluded.reason`,
    [transferBot().id, telegram, reason],
  );
}

type Place = { state: string; reason: string | null; basis: string | null };
async function readPlace(query: TransactionQuery, telegram: string, lock = "") {
  const { rows } = await query<Place>(
    `SELECT state,reason,basis FROM transfer_roster WHERE bot=$1 AND telegram_id=$2${lock}`,
    [transferBot().id, telegram],
  );
  return rows[0];
}
const direct: TransactionQuery = (sql, args) => database.query(sql, args);

// The sender of a private message or a completed sign-in proves the Telegram ID.
export async function claimRosterPlace(telegram: string): Promise<RosterPlace> {
  const bot = transferBot().id;
  const known = await readPlace(direct, telegram);
  if (!known) return null;
  if (known.reason && !known.basis) {
    await review(direct, telegram, known.reason);
    return null;
  }
  return transaction("BEGIN", async (query) => {
    // Unlinking takes the same two locks in the same order.
    await lockTelegram(query, telegram);
    const row = await readPlace(query, telegram, " FOR UPDATE");
    if (!row) return null;
    if (row.basis) {
      const holder = await rosterPlaceHolder(query, row.basis);
      const linked = await confirmedTelegramAccount(query, bot, telegram);
      if (holder && holder === linked) return "open";
      // The right stayed in another cabinet, or somebody revoked it.
      await review(query, telegram, holder ? "other-cabinet" : "revoked");
      return null;
    }
    if (row.state !== "eligible") return null;
    const account = await ensureTelegramBuyer(query, telegram);
    const obstacle = (await clubRevoked(query, account))
      ? "revoked"
      : // A lifetime place does not stop somebody's automatic payments.
        (await inspectTransferBilling(query, account)).blocking
        ? "active-billing"
        : null;
    if (obstacle) {
      await review(query, telegram, obstacle);
      return null;
    }
    const basis = randomUUID();
    await issueRosterPlace(
      query,
      account,
      basis,
      transferCommunities()
        .filter((c) => c.club)
        .map((c) => c.target),
    );
    await query(
      "UPDATE transfer_roster SET basis=$3,claimed_at=now() WHERE bot=$1 AND telegram_id=$2",
      [bot, telegram, basis],
    );
    await query(
      "DELETE FROM transfer_roster_review WHERE bot=$1 AND telegram_id=$2",
      [bot, telegram],
    );
    return "granted";
  });
}

// «Это не я» proves that a stranger's cabinet received this Telegram by deceit.
// The place leaves that cabinet and waits for its owner again.
export async function releaseRosterPlace(
  query: TransactionQuery,
  accounts: string[],
  telegram: string,
) {
  const row = await readPlace(query, telegram, " FOR UPDATE");
  const holder = row?.basis && (await rosterPlaceHolder(query, row.basis));
  if (!row?.basis || !holder || !accounts.includes(holder)) return false;
  await withdrawRosterPlace(query, row.basis);
  await query(
    "UPDATE transfer_roster SET basis=NULL,claimed_at=NULL WHERE bot=$1 AND telegram_id=$2",
    [transferBot().id, telegram],
  );
  return true;
}

// Somebody in the club chat without a place or any club right may have been
// missed by the export. Ask Telegram, remember them, grant nothing.
export async function noteUnlisted(telegram: string) {
  const bot = transferBot().id;
  const { rows } = await direct(
    `SELECT FROM transfer_roster_state WHERE revision>0
      AND NOT EXISTS(SELECT FROM transfer_roster WHERE bot=$1 AND telegram_id=$2)
      AND NOT EXISTS(SELECT FROM transfer_roster_review WHERE bot=$1 AND telegram_id=$2)`,
    [bot, telegram],
  );
  if (!rows.length) return;
  const account = await confirmedTelegramAccount(direct, bot, telegram);
  if (account && (await clubRights(account)).active) return;
  if (await clubMember(telegram)) await review(direct, telegram, "unlisted");
}
