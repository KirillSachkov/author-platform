import type { PoolClient } from "pg";
import { waitlistNotice } from "../../../../../packages/contracts/club-windows.js";
import { clubRights } from "../../access/index.js";
import type { WaitlistPlace, WaitlistStep } from "../enrollment.js";
import {
  endPlace,
  modeFor,
  readPlan,
  takePlace,
  waitingFor,
} from "./enrollment.js";

/** Everything the chat does with a place in the list. The person is the Telegram one, or the
 *  cabinet it is linked to: both have one place. The caller asks for the linked cabinet
 *  first, before it writes to the journal: that order is the one of linking a cabinet. */
export async function waitlistInChat(
  c: PoolClient,
  telegram: string,
  account: string | undefined,
  step: WaitlistStep,
): Promise<WaitlistPlace> {
  const subject = account ?? "bot:" + telegram;
  const member = !!account && !!(await clubRights(account, c)).active;
  const plan = await readPlan(c);
  const before = await waitingFor(c, subject);
  switch (step.action) {
    case "leave":
      await endPlace(c, subject, "left");
      break;
    case "stop":
      await c.query(
        "UPDATE commerce_club_waitlist SET stopped_at=coalesce(stopped_at,clock_timestamp()) WHERE account_id=$1",
        [subject],
      );
      break;
    case "resume":
      await c.query(
        "UPDATE commerce_club_waitlist SET stopped_at=NULL,consented_at=clock_timestamp() WHERE account_id=$1 AND stopped_at IS NOT NULL",
        [subject],
      );
      break;
    case "join":
      if (
        step.edition === waitlistNotice.edition &&
        (before || modeFor(plan, member) === "waitlist")
      )
        await takePlace(c, subject, "bot", step);
  }
  const waiting = await waitingFor(c, subject);
  return {
    mode: modeFor(plan, member, waiting),
    member,
    waiting: !!waiting,
    notices: !!waiting?.notices,
    invitation: plan.invitation,
  };
}
