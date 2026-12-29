import type { PoolClient } from "pg";
import type { ClubEdition } from "../../../../../packages/contracts/club-agreement.js";
import { terminalFor } from "./methods.js";
import type { Method } from "../../../../../packages/contracts/commerce.js";

/** The bank form of an unpaid order and what its buyer accepted for it. */
export interface OpenForm {
  connection: Method;
  terminal: string | null;
  /** The edition of the club terms, without one when none was accepted. */
  edition: number | null;
  recurring: boolean;
  /** The date of the next charge, while the buyer still agrees to it. */
  agreed: string | null;
}

export const openForm = `(SELECT jsonb_build_object('connection',a.connection,'terminal',a.terminal,'edition',p.edition,
  'recurring',a.method='card-parent','agreed',CASE WHEN s.state='pending' THEN s.agreed_date END)
 FROM commerce_attempts a
 LEFT JOIN commerce_club_agreements g ON g.attempt_id=a.id
 LEFT JOIN commerce_club_presentations p ON p.id=g.presentation_id
 LEFT JOIN commerce_club_consents s ON s.parent_attempt=a.id
 WHERE a.order_id=o.id AND a.payment_url IS NOT NULL AND commerce_needs_recheck(a.status,a.recheck_order)
 ORDER BY a.created_at DESC LIMIT 1)`;

/**
 * How a club order goes on through the form it already has. The price and the contents of an
 * order never change, so the same payment stays good:
 * - "agreed": everything holds as it was accepted;
 * - "once": the charges were turned off or their date has passed. The payment opens the club
 *   for its term, and no charge follows;
 * - undefined: the terms are another edition now, or the terminal is another one.
 */
export function continuation(
  form: OpenForm,
  document: Pick<ClubEdition, "edition"> | null | undefined,
  nextDate: string | null | undefined,
) {
  if (
    !document ||
    form.edition !== document.edition ||
    (form.terminal !== null && form.terminal !== terminalFor(form.connection))
  )
    return undefined;
  if (!form.recurring || (form.agreed !== null && form.agreed === nextDate))
    return "agreed";
  return "once";
}

/** The buyer goes on without the charges: a late confirmation must not start them. */
export async function endUnpaidRenewal(c: PoolClient, attempt: string) {
  await c.query(
    "UPDATE commerce_club_consents SET state='cancelled',stopped_at=now() WHERE parent_attempt=$1 AND state='pending'",
    [attempt],
  );
}

/**
 * Written before the bank is asked to close the form. A card may still go through first: the bank
 * then returns the money, and the refund counts as asked for, so a late confirmation opens nothing.
 */
export async function requestClose(c: PoolClient, attempt: string) {
  await endUnpaidRenewal(c, attempt);
  await c.query(
    "UPDATE commerce_attempts SET close_requested_at=coalesce(close_requested_at,now()) WHERE id=$1",
    [attempt],
  );
}
