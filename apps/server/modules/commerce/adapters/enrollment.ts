import type { PoolClient } from "pg";
import {
  clubEnrollmentPlan,
  type ClubEnrollmentPlan,
  type EnrollmentMode,
  type WaitlistChange,
} from "../../../../../packages/contracts/club-enrollment.js";
import { waitlistNotice } from "../../../../../packages/contracts/club-windows.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { clubTerm } from "../../access/index.js";
import { lockCurrentAccount } from "../../identity/index.js";
import {
  decideEnrollment,
  modeBetween,
  type EnrollmentPlan,
  type SalesWindow,
} from "../enrollment.js";

export type Connection = Pick<PoolClient, "query">;

export const salesAuthorized = () => process.env.CLUB_SALES_AUTHORIZED === "1";

export interface WindowRow {
  id: string;
  title: string;
  mode: EnrollmentMode;
  starts_at: Date;
  ends_at: Date;
  early_at: Date | null;
  after_mode: EnrollmentMode;
  cancelled_at: Date | null;
}
export const salesWindow = (row: WindowRow): SalesWindow => ({
  id: row.id,
  title: row.title,
  mode: row.mode,
  starts: row.starts_at.getTime(),
  ends: row.ends_at.getTime(),
  early: row.early_at?.getTime() ?? null,
  after: row.after_mode,
});

export type StoredPlan = EnrollmentPlan & {
  since: number;
  windows: SalesWindow[];
  timeZone: string;
  invitation: string | null;
};

export async function readPlan(
  c: Connection,
  lock?: "SHARE" | "UPDATE",
): Promise<StoredPlan> {
  const {
    rows: [row],
  } = await c.query<
    ClubEnrollmentPlan & {
      since: Date;
      timeZone: string;
      invitation: string | null;
    }
  >(
    `SELECT revision,mode,schedule AS "window",changed_at AS since,time_zone AS "timeZone",invitation
     FROM commerce_club_enrollment WHERE singleton` +
      (lock ? " FOR " + lock : ""),
  );
  const { since, timeZone, invitation, ...plan } = row!;
  // A separate statement: after a wait for the lock it sees the windows just committed.
  const { rows } = await c.query<WindowRow>(
    "SELECT * FROM commerce_club_windows WHERE cancelled_at IS NULL AND ends_at>$1 ORDER BY starts_at",
    [since],
  );
  return {
    ...clubEnrollmentPlan.parse(plan),
    since: since.getTime(),
    timeZone,
    invitation,
    windows: rows.map(salesWindow),
  };
}

export interface Waiting {
  joined_at: Date;
  /** Whoever waits gets the messages about sales until /stop. */
  notices: boolean;
}
export async function waitingFor(c: Connection, subject: string) {
  const { rows } = await c.query<Waiting>(
    `SELECT joined_at,stopped_at IS NULL AS notices
     FROM commerce_club_waitlist WHERE account_id=$1`,
    [subject],
  );
  return rows[0];
}
export function modeFor(plan: StoredPlan, member: boolean, waiting?: Waiting) {
  return decideEnrollment(
    plan,
    Date.now(),
    salesAuthorized(),
    member,
    waiting?.joined_at.getTime(),
  );
}

const hasLiveWindows = (plan: StoredPlan, now = Date.now()) =>
  plan.windows.some((w) => w.ends > now);

export const hasWindowsAhead = async (c: Connection) =>
  hasLiveWindows(await readPlan(c));

/** The settings of the first release: one mode and one schedule. Several windows do not fit
 *  into them, so a change here is refused while any window is ahead. */
export async function enrollmentSettings(
  c: Connection,
  edit?: { plan: ClubEnrollmentPlan; author: string },
) {
  if (edit) {
    const { plan, author } = edit;
    const current = await readPlan(c, "UPDATE");
    if (current.revision !== plan.revision || hasLiveWindows(current))
      return null;
    await c.query(
      `UPDATE commerce_club_enrollment SET revision=revision+1,mode=$1,schedule=$2,
       author_id=$3,changed_at=clock_timestamp() WHERE singleton`,
      [plan.mode, plan.window, author],
    );
  }
  const plan = await readPlan(c);
  const counts = await c.query<{ waiting: number }>(
    "SELECT count(*)::int AS waiting FROM commerce_club_waitlist",
  );
  return {
    revision: plan.revision,
    mode: plan.window ? plan.mode : modeBetween(plan, Date.now()),
    window: plan.window,
    authorized: salesAuthorized(),
    effective: modeFor(plan, false),
    waiting: counts.rows[0]!.waiting,
  };
}

export async function enrollmentFor(
  c: Connection,
  account: string | undefined,
  member: boolean,
) {
  const plan = await readPlan(c);
  const waiting = account ? await waitingFor(c, account) : undefined;
  return {
    revision: plan.revision,
    mode: modeFor(plan, member, waiting),
    waiting: !!waiting,
    notices: !!waiting?.notices,
  };
}

// The account lock is always acquired before the shared enrollment lock.
// An author closing the offer waits for any bank initialization in flight.
export async function admitsPayment(
  c: PoolClient,
  term: { active: boolean },
  account: string,
) {
  const plan = await readPlan(c, "SHARE");
  return modeFor(plan, term.active, await waitingFor(c, account)) === "open";
}

/** Takes a place, or turns the messages on again after /stop. `consented_at` tells when the person
 *  last asked for them, and the edition which text they saw. */
export async function takePlace(
  c: Connection,
  subject: string,
  via: "bot" | "site",
  { source, edition }: { source?: string | null; edition?: number | undefined },
) {
  await c.query(
    `INSERT INTO commerce_club_waitlist AS w(account_id,source,via,consented_at,consent_edition)
     VALUES($1,$2,$3,CASE WHEN $4::integer IS NOT NULL THEN clock_timestamp() END,$4)
     ON CONFLICT(account_id) DO UPDATE SET stopped_at=NULL,
       consented_at=CASE WHEN w.stopped_at IS NULL THEN coalesce(w.consented_at,excluded.consented_at) ELSE excluded.consented_at END,
       consent_edition=CASE WHEN w.stopped_at IS NULL AND w.consented_at IS NOT NULL THEN w.consent_edition ELSE excluded.consent_edition END
     WHERE $4::integer IS NOT NULL`,
    [subject, source ?? null, via, edition ?? null],
  );
}

/** Ends a place and keeps its dates for the statistics of the windows. */
export async function endPlace(
  c: { query: TransactionQuery },
  subject: string,
  reason: "left" | "bought" | "member",
) {
  await c.query(
    `WITH gone AS (DELETE FROM commerce_club_waitlist WHERE account_id=$1 RETURNING *)
     INSERT INTO commerce_club_waitlist_past(subject,source,via,joined_at,reason)
     SELECT account_id,source,via,joined_at,$2 FROM gone`,
    [subject, reason],
  );
}

export async function updateWaitlist(
  c: PoolClient,
  account: string,
  change: WaitlistChange,
) {
  if (!(await lockCurrentAccount(c.query.bind(c), account))) return null;
  const term = await clubTerm(c, account);
  if (change.action === "leave") {
    await endPlace(c, account, "left");
    return { waiting: false };
  }
  const edition = change.notices;
  if (edition !== undefined && edition !== waitlistNotice.edition) return null;
  const plan = await readPlan(c, "SHARE");
  if (plan.revision !== change.revision) return null;
  // A person with a place may turn the messages on in any mode. A new place needs the list.
  const waiting = await waitingFor(c, account);
  if (!waiting && modeFor(plan, term.active) !== "waitlist") return null;
  await takePlace(c, account, "site", { edition });
  return { waiting: true };
}
