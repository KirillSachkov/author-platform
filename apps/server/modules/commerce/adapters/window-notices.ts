import type { PoolClient } from "pg";
import type { FunnelOutcome } from "../../../../../packages/contracts/funnels.js";
import type { WindowMessage } from "../../../../../packages/contracts/club-windows.js";
import { relayDelivery } from "../../../../../packages/runtime/telegram-relay.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { activeClubAccounts, clubRights } from "../../access/index.js";
import { withSupportContacts } from "../../identity/index.js";
import { messageTime, sinceOf } from "../enrollment.js";
import {
  endPlace,
  readPlan,
  salesAuthorized,
  salesWindow,
  type Connection,
  type WindowRow,
} from "./enrollment.js";
import { db, transaction } from "./database.js";
import { renderMessage } from "./window-messages.js";

const attempts = 3;
type Approved = WindowRow & { messages: WindowMessage[] };
interface Job {
  id: string;
  subject: string;
  /** The bot may have the message, so it is never sent again without its answer. */
  handed?: boolean;
}

const approvedWindows = `SELECT w.*,m.messages FROM commerce_club_windows w JOIN commerce_club_messages m ON m.window_id=w.id
  WHERE w.cancelled_at IS NULL AND w.mode='open' AND w.ends_at>clock_timestamp() AND m.approved_at IS NOT NULL`;
function dueMessages(row: Approved, now: number) {
  const window = salesWindow(row);
  return row.messages.flatMap((message) => {
    const time = message.enabled ? messageTime(message, window) : null;
    return time && time.at <= now && now < time.until
      ? [{ message, window, at: time.at }]
      : [];
  });
}

async function claim(): Promise<
  (Job & { window: string; key: string }) | undefined
> {
  const now = Date.now();
  const { rows } = await db.query<Approved>(approvedWindows);
  for (const { message, window, at } of rows.flatMap((row) =>
    dueMessages(row, now),
  )) {
    // Claim durably before transport. An interrupted attempt stays unknown, never repeated.
    const claimed = await db.query<Job>(
      `INSERT INTO commerce_club_notices AS n(window_id,message,subject)
       SELECT $1,$2,w.account_id FROM commerce_club_waitlist w
       WHERE greatest(w.joined_at,w.consented_at)<=$3 AND w.stopped_at IS NULL
         AND (w.resumed_at IS NULL OR w.resumed_at<=$4) AND NOT EXISTS (
         SELECT FROM commerce_club_notices o WHERE o.window_id=$1 AND o.message=$2 AND o.subject=w.account_id
           AND (o.state NOT IN ('waiting','rejected') OR o.retry_at IS NULL OR o.retry_at>clock_timestamp()))
       ORDER BY w.joined_at LIMIT 1
       ON CONFLICT(window_id,message,subject) DO UPDATE SET state='sending',claimed_at=clock_timestamp(),retry_at=NULL,
         attempts=n.attempts+(n.state='rejected')::int
       WHERE n.state IN ('waiting','rejected') AND n.retry_at<=clock_timestamp()
       RETURNING id,subject`,
      [
        window.id,
        message.key,
        new Date(sinceOf(message, window, at)),
        new Date(at),
      ],
    );
    const job = claimed.rows[0];
    if (job) return { ...job, window: window.id, key: message.key };
  }
  return undefined;
}

/** Whether the person stopped the bot after this moment. The chat may have been unknown to the
 *  list then, or the previous release may have answered. */
export type StoppedBot = (
  query: TransactionQuery,
  telegram: string,
  since: Date,
) => Promise<boolean>;

type Decision =
  | { state: "suppressed" }
  | { state: "waiting"; minutes: number }
  | { outcome: Promise<FunnelOutcome>; unsent?: true };

/** Decides again under locks: the person, their rights and the window may have changed. */
async function decide(
  c: PoolClient,
  job: Job & { window: string; key: string },
  telegram: string | null,
  secret: string,
  stoppedBot: StoppedBot,
): Promise<Decision> {
  const { subject } = job;
  if (!subject.startsWith("bot:")) {
    const buying = await c.query(
      `SELECT FROM commerce_purchases p JOIN commerce_orders o ON o.id=p.order_id
       WHERE o.account_id=$1 AND NOT p.issued AND p.revoked_at IS NULL AND o.parts @> '[{"kind":"club"}]' LIMIT 1`,
      [subject],
    );
    if (buying.rowCount || (await clubRights(subject, c)).active)
      return { state: "suppressed" };
  }
  const {
    rows: [place],
  } = await c.query<{ consented_at: Date | null }>(
    `SELECT consented_at FROM commerce_club_waitlist WHERE account_id=$1 AND stopped_at IS NULL FOR UPDATE`,
    [subject],
  );
  if (!place) {
    // Linking a cabinet moves the place together with this record. The next round finds both.
    const moved = await c.query(
      "SELECT FROM commerce_club_notices WHERE id=$1 AND subject<>$2",
      [job.id, subject],
    );
    return moved.rowCount
      ? { state: "waiting", minutes: 0 }
      : { state: "suppressed" };
  }
  // Only joining under the text about the messages undoes an earlier /stop.
  const since = place.consented_at ?? new Date(0);
  if (telegram && (await stoppedBot(c.query.bind(c), telegram, since))) {
    await c.query(
      "UPDATE commerce_club_waitlist SET stopped_at=clock_timestamp() WHERE account_id=$1",
      [subject],
    );
    return { state: "suppressed" };
  }
  await c.query("SELECT FROM commerce_club_windows WHERE id=$1 FOR SHARE", [
    job.window,
  ]);
  const { rows } = await c.query<Approved>(approvedWindows + " AND w.id=$1", [
    job.window,
  ]);
  const due = rows
    .flatMap((row) => dueMessages(row, Date.now()))
    .find(({ message }) => message.key === job.key);
  // The window has moved or the plan is withdrawn. A new plan takes the record up again.
  if (!due) return { state: "waiting", minutes: 0 };
  if (!telegram) return { state: "waiting", minutes: 10 };
  const { timeZone } = await readPlan(c);
  const { delivery } = renderMessage(due.message, due.window, timeZone, job.id);
  job.handed = true;
  return relayDelivery({ id: job.id, chat: telegram, ...delivery }, secret);
}

/** Sends one message of a window. False when nothing is due. */
export async function dispatchNotice(stoppedBot: StoppedBot) {
  const secret = process.env.TELEGRAM_INTERNAL_SECRET;
  // A message about sales that cannot open would mislead.
  if (!secret || !salesAuthorized()) return false;
  await db.query(
    `UPDATE commerce_club_notices SET state='unknown',settled_at=clock_timestamp()
     WHERE state='sending' AND claimed_at<clock_timestamp()-interval '5 minutes'`,
  );
  const job = await claim();
  if (!job) return false;
  const run = (telegram: string | null) =>
    transaction((c) => decide(c, job, telegram, secret, stoppedBot));
  let decision: Decision;
  try {
    decision = await (job.subject.startsWith("bot:")
      ? run(job.subject.slice(4))
      : withSupportContacts(job.subject, ({ telegram }) => run(telegram)));
    if ("unsent" in decision) decision = { state: "waiting", minutes: 1 };
  } catch (error) {
    if (job.handed) throw error;
    decision = { state: "waiting", minutes: 1 };
  }
  // Telegram answers outside the locks, so a person or the author never waits for it.
  if (!("outcome" in decision)) {
    await db.query(
      `UPDATE commerce_club_notices SET state=$2,settled_at=CASE WHEN $2='suppressed' THEN clock_timestamp() END,
        retry_at=CASE WHEN $2='waiting' THEN clock_timestamp()+make_interval(mins=>$3) END WHERE id=$1 AND state='sending'`,
      [
        job.id,
        decision.state,
        decision.state === "waiting" ? decision.minutes : 0,
      ],
    );
    return true;
  }
  const outcome = await decision.outcome;
  await db.query(
    `UPDATE commerce_club_notices SET state=$2,settled_at=clock_timestamp(),
      retry_at=CASE WHEN $2='rejected' AND attempts<$3 THEN clock_timestamp()+attempts*interval '10 minutes' END
     WHERE id=$1 AND state='sending'`,
    [job.id, outcome, attempts],
  );
  return true;
}

/** The list is for those outside the club. A purchase ends a place by itself. Linking a chat to
 *  the cabinet of a member, or a place given by the author, leaves one behind. */
export async function releaseMembers() {
  const { rows } = await db.query<{ subject: string }>(
    "SELECT account_id AS subject FROM commerce_club_waitlist WHERE account_id NOT LIKE 'bot:%'",
  );
  if (!rows.length) return;
  const members = await activeClubAccounts(db.query.bind(db));
  for (const { subject } of rows)
    if (members.has(subject)) await endPlace(db, subject, "member");
}

export async function recordOpened(c: Connection, notice: string) {
  await c.query(
    "UPDATE commerce_club_notices SET opened_at=clock_timestamp() WHERE id=$1 AND opened_at IS NULL",
    [notice],
  );
}
