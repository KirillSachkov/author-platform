import type { PoolClient } from "pg";
import type { OrderView } from "../../../../../packages/contracts/commerce.js";

export const blockingStates = ["unknown", "authorized"];
export const subscriptionState = `CASE WHEN s.state='pending' AND EXISTS(
  SELECT FROM commerce_payments m WHERE m.attempt_id=s.parent_attempt
) THEN 'binding_missing' ELSE s.state END`;
export const chargePending = `EXISTS(SELECT FROM commerce_club_renewals r
  WHERE r.parent_attempt=s.parent_attempt AND r.stage='charging')`;

export function clubPaymentBlock(
  term: { lifetime: boolean; hasLifetimeGrant: boolean },
  recurring: boolean,
  block: Awaited<ReturnType<typeof renewalBlock>>,
  resumeOrder?: string,
) {
  if (term.lifetime || (recurring && term.hasLifetimeGrant)) return "lifetime";
  if (block?.reason === "reconciling") return block.reason;
  if (block?.reason === "pending")
    return block.order_id === resumeOrder ? undefined : block.reason;
  return recurring ? block?.reason : undefined;
}

// Cancellation does not settle a bank operation. Consider every agreement,
// including earlier ones, both for quotes and under the checkout lock.
export async function renewalBlock(
  client: Pick<PoolClient, "query">,
  account: string,
) {
  return (
    await client.query<{
      reason: NonNullable<OrderView["renewalBlocked"]>;
      order_id: string;
    }>(
      `SELECT reason,order_id FROM (
        SELECT parent.order_id,s.agreed_on,CASE
          WHEN ${chargePending} OR parent.status=ANY($2::text[])
            OR (parent.recheck_order AND parent.status NOT IN ('paid','refunded'))
            OR (parent.status='pending' AND s.state<>'pending') THEN 'reconciling'
          WHEN s.state IN ('pending','active') THEN ${subscriptionState}
        END AS reason
        FROM commerce_club_consents s JOIN commerce_attempts parent ON parent.id=s.parent_attempt
        WHERE s.account_id=$1
      ) blockers WHERE reason IS NOT NULL ORDER BY (reason='reconciling') DESC,agreed_on DESC LIMIT 1`,
      [account, blockingStates],
    )
  ).rows[0];
}
