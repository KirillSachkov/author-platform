import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import {
  permissionParts,
  renewalCalendar,
  type ClubPresentation,
} from "../../../../../packages/contracts/club-agreement.js";
import { clubRights, tryLockClub } from "../../access/index.js";
import { tryRefusals } from "./card-refusals.js";
import { currentPresentation } from "./club-agreements.js";
import { inspectTransferBilling } from "./renewal-state.js";
import { transaction } from "./database.js";

// The same locks and quote for display, acknowledgement and acceptance.
// Never select another mandate or re-price from the current catalogue.
async function quote(c: PoolClient, account: string, parent: string) {
  if (!(await tryLockClub(c, account)) || !(await tryRefusals(c))) return;
  const rights = await clubRights(account, c);
  if (
    !rights.expires ||
    rights.hasLifetimeGrant ||
    (await inspectTransferBilling(c.query.bind(c), account)).blocking
  )
    return;
  const s = (
    await c.query<{
      due: Date;
      stopped: string;
      amount: number;
      regular: number | null;
      remaining: number | null;
      last4: string;
      binding: string;
      original: ClubPresentation;
    }>(
      `SELECT s.next_due due,s.stopped_at::text stopped,s.amount,s.regular_amount regular,s.discounted_remaining remaining,s.last_four last4,
 s.rebill_id binding,(SELECT p.snapshot ${currentPresentation}) original
 FROM commerce_club_consents s JOIN commerce_attempts a ON a.id=s.parent_attempt
 JOIN commerce_purchases u ON u.order_id=a.order_id
 WHERE s.account_id=$1 AND s.parent_attempt=$2 AND s.terminal=$3
 AND s.buyer_paused AND s.state='cancelled' AND s.stopped_at IS NOT NULL AND NOT s.date_moved AND NOT s.checkout_aborted
 AND s.next_due>clock_timestamp() AND s.rebill_id IS NOT NULL AND s.last_four IS NOT NULL
 AND commerce_refused_at(s) IS NULL AND a.terminal=s.terminal AND a.connection='tbank'
 AND EXISTS(SELECT FROM commerce_payments m WHERE m.attempt_id=a.id AND m.connection=a.connection AND m.external_id=s.parent_payment)
 AND NOT a.recheck_order AND a.status='paid' AND u.issued AND u.revoked_at IS NULL
 AND NOT EXISTS(SELECT FROM commerce_club_consents later WHERE later.account_id=$1 AND (later.agreed_on,later.parent_attempt)>(s.agreed_on,s.parent_attempt) AND NOT later.checkout_aborted
   AND (later.state<>'declined' OR later.next_due IS NOT NULL)
   AND NOT (later.state='cancelled' AND NOT EXISTS(SELECT FROM commerce_payments WHERE attempt_id=later.parent_attempt)))
 AND NOT EXISTS(SELECT FROM commerce_club_renewals r WHERE r.parent_attempt=s.parent_attempt AND (r.stage NOT IN ('closed','deferred') OR r.due=s.next_due))

 FOR UPDATE OF s SKIP LOCKED`,
      [account, parent, process.env.TBANK_TERMINAL],
    )
  ).rows[0];
  if (!s || s.due.getTime() !== rights.expires.getTime()) return;
  // Refunds take purchase locks before recording their decision. Skip a busy
  // purchase, then check committed refunds in a fresh statement.
  const lineage =
    "SELECT $1::uuid AS id UNION ALL SELECT attempt_id FROM commerce_club_renewals WHERE parent_attempt=$1";
  const locked = await c.query<{ complete: boolean }>(
    `WITH purchases AS (
    SELECT a.order_id FROM commerce_attempts a JOIN commerce_purchases u USING(order_id)
    WHERE a.id IN (${lineage})
  ), held AS (SELECT FROM commerce_purchases WHERE order_id IN (SELECT order_id FROM purchases) FOR UPDATE SKIP LOCKED)
  SELECT (SELECT count(*) FROM held)=(SELECT count(*) FROM purchases) AS complete`,
    [parent],
  );
  if (
    !locked.rows[0]?.complete ||
    (
      await c.query(
        `SELECT FROM commerce_refunds WHERE attempt_id IN (${lineage}) AND status IN ('pending','confirmed')`,
        [parent],
      )
    ).rowCount
  )
    return;
  const part = s.original?.parts.find((p) => p.kind === "club");
  if (!part || !s.original.reminder) return;
  const club = {
    ...part,
    discount:
      s.regular && s.regular > s.amount
        ? { regularAmount: s.regular, periods: s.remaining }
        : undefined,
  };
  const due = s.due.toISOString();
  const calendar = renewalCalendar(club, s.amount, due.slice(0, 10), true);
  if (!calendar) return;
  const words = permissionParts(club, calendar, due, true, s.last4);
  if (!words) return;
  const terms = {
    permission: words.main,
    next: words.next,
    limits: words.limits,
    reminder:
      s.due.getTime() - Date.now() <= 3 * 86400000
        ? "До списания осталось не больше трёх дней. Проверь дату сейчас – отдельного напоминания может не быть."
        : s.original.reminder.text,
    edition: s.original.edition,
  };
  const snapshot = {
    terms,
    due,
    calendar,
    stopped: s.stopped,
    agreement: s.original.id,
    binding: createHash("sha256").update(s.binding).digest("hex"),
  };
  return {
    terms,
    snapshot,
    digest: createHash("sha256").update(JSON.stringify(snapshot)).digest("hex"),
  };
}
export function resumeTerms(account: string, parent: string) {
  return transaction(async (c) => {
    const q = await quote(c, account, parent);
    return q && { ...q.terms, digest: q.digest };
  });
}
export function recordDisplay(account: string, parent: string, digest: string) {
  return transaction(async (c) => {
    const q = await quote(c, account, parent);
    if (!q || q.digest !== digest) return;
    const id = randomUUID();
    await c.query(
      "INSERT INTO commerce_resumptions(id,account_id,parent_attempt,snapshot) VALUES($1,$2,$3,$4)",
      [id, account, parent, q.snapshot],
    );
    return { id };
  });
}
export function resume(account: string, id: string) {
  return transaction(async (c) => {
    const parent = (
      await c.query<{ parent_attempt: string }>(
        "SELECT parent_attempt FROM commerce_resumptions WHERE id=$1 AND account_id=$2 AND accepted_at IS NULL",
        [id, account],
      )
    ).rows[0]?.parent_attempt;
    if (!parent) return false;
    const q = await quote(c, account, parent);
    if (!q) return false;
    const result = await c.query(
      `WITH accepted AS (
 UPDATE commerce_resumptions SET accepted_at=clock_timestamp()
 WHERE id=$1 AND account_id=$2 AND snapshot=$3 AND accepted_at IS NULL
 AND shown_at>clock_timestamp()-interval '30 minutes' AND (snapshot->>'due')::timestamptz>clock_timestamp()
 RETURNING parent_attempt)
 UPDATE commerce_club_consents SET state='active', buyer_paused=false, stopped_at=NULL
 WHERE parent_attempt IN (SELECT parent_attempt FROM accepted)`,
      [id, account, q.snapshot],
    );
    return result.rowCount === 1;
  });
}
