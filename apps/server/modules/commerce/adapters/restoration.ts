import type { PoolClient } from "pg";
import { expiredSubscription, type DeclinedRenewal } from "../restoration.js";
import { salesAuthorized } from "./enrollment.js";
import { enabledMethods } from "./methods.js";
import { chargePending, unsettledRecheck } from "./renewal-state.js";

type Offer = DeclinedRenewal & { offer: string; title: string; now: Date };
type Membership = { active: boolean; hasLifetimeGrant: boolean };

// Use the exact failed renewal. An order that restores it and was never paid does not take its
// place, even with its own charges turned off before the payment. A declined first purchase, a
// voluntary cancellation, a refunded parent or a charge still under review cannot qualify.
export async function restoreOffer(
  c: Pick<PoolClient, "query">,
  account: string,
  term: Membership,
  parent?: string,
  order?: string,
  writing = false,
) {
  if (!salesAuthorized() || term.active || term.hasLifetimeGrant) return null;
  const result = await c.query<Offer>(
    `
 SELECT s.parent_attempt AS parent,r.due,s.amount,s.months,s.regular_amount AS regular,
        s.discounted_remaining AS remaining,o.offer_id AS offer,o.title,o.parts,statement_timestamp() AS now
 FROM commerce_club_consents s
 JOIN commerce_attempts initial ON initial.id=s.parent_attempt
 JOIN commerce_purchases paid ON paid.order_id=initial.order_id AND paid.revoked_at IS NULL
 JOIN commerce_club_renewals r ON r.parent_attempt=s.parent_attempt AND r.due=s.next_due
 JOIN commerce_attempts a ON a.id=r.attempt_id
 JOIN commerce_orders o ON o.id=a.order_id
 WHERE s.account_id=$1 AND s.state='declined' AND ($2::uuid IS NULL OR s.parent_attempt=$2)
   AND initial.status='paid' AND NOT initial.recheck_order AND r.stage='closed'
   AND a.method='card-renewal' AND a.status='failed' AND NOT a.recheck_order AND o.account_id=$1
   AND s.amount=o.amount AND NOT EXISTS(SELECT FROM commerce_payments WHERE attempt_id=a.id)
   AND NOT EXISTS(SELECT FROM commerce_refunds WHERE attempt_id=a.id)
   AND NOT EXISTS(SELECT FROM commerce_refunds WHERE attempt_id=s.parent_attempt AND status IN ('pending','confirmed'))
   AND NOT ${chargePending}
   AND NOT EXISTS(SELECT FROM commerce_club_consents later JOIN commerce_attempts parent ON parent.id=later.parent_attempt
      WHERE later.account_id=$1 AND NOT later.checkout_aborted AND later.agreed_on>s.agreed_on
      AND (later.state<>'declined' OR later.next_due IS NOT NULL)
      AND NOT (parent.order_id IS NOT DISTINCT FROM $3::uuid AND later.state='pending')
      AND NOT (later.state='cancelled' AND NOT EXISTS(SELECT FROM commerce_payments WHERE attempt_id=parent.id)
        AND (parent.order_id IS NOT DISTINCT FROM $3::uuid OR EXISTS(SELECT FROM commerce_orders own
          WHERE own.id=parent.order_id AND own.restore_parent=s.parent_attempt))))
   AND NOT EXISTS(SELECT FROM commerce_orders other JOIN commerce_attempts attempt ON attempt.order_id=other.id
      WHERE other.account_id=$1 AND other.parts @> '[{"kind":"club"}]'::jsonb
      AND other.id IS DISTINCT FROM $3::uuid AND (${unsettledRecheck("attempt")} OR attempt.status IN ('authorized','unknown','pending'))
      AND NOT (attempt.status='unknown' AND attempt.external_id IS NULL AND cardinality(attempt.discovered)=0
        AND NOT attempt.recheck_order AND EXISTS(SELECT FROM commerce_club_renewals shifted
          JOIN commerce_club_consents origin ON origin.parent_attempt=shifted.parent_attempt
          WHERE shifted.attempt_id=attempt.id AND ((shifted.stage='deferred' AND shifted.due<>origin.next_due)
            OR (shifted.stage='created' AND origin.state NOT IN ('active','pending'))))))
 ORDER BY s.agreed_on DESC LIMIT 1` +
      (writing ? " FOR SHARE OF s,r,a,initial,paid SKIP LOCKED" : ""),
    [account, parent ?? null, order ?? null],
  );
  const row = result.rows[0];
  if (!row) return null;
  // A concurrent bank notification can hold the attempt before taking
  // the club lock. Never wait for it in the opposite order. Use the actual
  // database clock after acquiring the rows, including at the final Init.
  const now = writing
    ? (await c.query<{ now: Date }>("SELECT clock_timestamp() AS now")).rows[0]!
        .now
    : row.now;
  const terms = expiredSubscription(row, now);
  if (!terms || !enabledMethods(terms.parts).includes("tbank")) return null;
  return {
    id: row.offer,
    title: row.title,
    amount: row.amount,
    currency: "RUB" as const,
    parts: terms.parts,
    restoration: { parent: row.parent, until: terms.until },
  };
}
