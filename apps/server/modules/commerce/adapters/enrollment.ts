import type { PoolClient } from "pg";
import {
  clubEnrollmentPlan,
  type ClubEnrollmentPlan,
  type WaitlistChange,
} from "../../../../../packages/contracts/club-enrollment.js";
import { clubTerm } from "../../access/index.js";
import { lockCurrentAccount } from "../../identity/index.js";
import { decideEnrollment } from "../enrollment.js";

type Connection = Pick<PoolClient, "query">;

export const salesAuthorized = () => process.env.CLUB_SALES_AUTHORIZED === "1";

async function readPlan(c: Connection, lock = false) {
  const result = await c.query<ClubEnrollmentPlan>(
    'SELECT revision,mode,schedule AS "window" FROM commerce_club_enrollment WHERE singleton' +
      (lock ? " FOR SHARE" : ""),
  );
  return clubEnrollmentPlan.parse(result.rows[0]);
}

function mode(plan: ClubEnrollmentPlan, member: boolean) {
  return decideEnrollment(plan, Date.now(), salesAuthorized(), member);
}

export async function enrollmentSettings(
  c: Connection,
  edit?: { plan: ClubEnrollmentPlan; author: string },
) {
  if (edit) {
    const { plan, author } = edit;
    const updated = await c.query(
      `UPDATE commerce_club_enrollment SET revision=revision+1,mode=$2,schedule=$3,
       author_id=$4,changed_at=clock_timestamp() WHERE singleton AND revision=$1`,
      [plan.revision, plan.mode, plan.window, author],
    );
    if (!updated.rowCount) return null;
  }
  const plan = await readPlan(c);
  const counts = await c.query<{ waiting: number }>(
    "SELECT count(*)::int AS waiting FROM commerce_club_waitlist",
  );
  return {
    ...plan,
    authorized: salesAuthorized(),
    effective: mode(plan, false),
    waiting: counts.rows[0]!.waiting,
  };
}

export async function enrollmentFor(
  c: Connection,
  account: string | undefined,
  member: boolean,
) {
  const plan = await readPlan(c);
  const waiting =
    !!account &&
    !!(
      await c.query("SELECT FROM commerce_club_waitlist WHERE account_id=$1", [
        account,
      ])
    ).rowCount;
  return { revision: plan.revision, mode: mode(plan, member), waiting };
}

// The account lock is always acquired before the shared enrollment lock.
// An author closing the offer waits for any bank initialization in flight.
export async function admitsPayment(c: PoolClient, term: { active: boolean }) {
  return mode(await readPlan(c, true), term.active) === "open";
}

export async function updateWaitlist(
  c: PoolClient,
  account: string,
  change: WaitlistChange,
) {
  if (!(await lockCurrentAccount(c.query.bind(c), account))) return null;
  const term = await clubTerm(c, account);
  if (change.action === "leave") {
    await c.query("DELETE FROM commerce_club_waitlist WHERE account_id=$1", [
      account,
    ]);
    return { waiting: false };
  }
  const plan = await readPlan(c, true);
  if (
    plan.revision !== change.revision ||
    mode(plan, term.active) !== "waitlist"
  )
    return null;
  await c.query(
    "INSERT INTO commerce_club_waitlist(account_id) VALUES($1) ON CONFLICT DO NOTHING",
    [account],
  );
  return { waiting: true };
}
