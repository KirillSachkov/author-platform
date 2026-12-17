import type { PoolClient } from "pg";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import type { OrderView } from "../../../../../packages/contracts/commerce.js";

export const blockingStates = ["unknown", "authorized"];
const unsettledPrepayments = `SELECT o.account_id,a.order_id,a.created_at
  FROM commerce_orders o JOIN commerce_attempts a ON a.order_id=o.id
  WHERE o.parts @> '[{"kind":"club"}]'::jsonb
    AND a.method NOT IN ('card-parent','card-renewal')
    AND (a.recheck_order OR a.status=ANY($2::text[]))`;

export function noUnsettledPrepayment(
  account: "o.account_id" | "s.account_id",
) {
  return `NOT EXISTS (SELECT FROM (${unsettledPrepayments}) u WHERE u.account_id=${account})`;
}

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

// A club payment can outlive a cancelled agreement or have no agreement
// at all. Read the same account-wide set for quotes and under the checkout lock.
const blockers = `FROM (
        SELECT parent.order_id,false AS prepayment,s.agreed_on,CASE
          WHEN ${chargePending} OR parent.status=ANY($2::text[])
            OR (parent.recheck_order AND parent.status NOT IN ('paid','refunded'))
            OR (parent.status='pending' AND s.state<>'pending') THEN 'reconciling'
          WHEN s.state IN ('pending','active') THEN ${subscriptionState}
        END AS reason
        FROM commerce_club_consents s JOIN commerce_attempts parent ON parent.id=s.parent_attempt
        WHERE s.account_id=$1
        UNION ALL
        SELECT order_id,true,created_at,'reconciling'
        FROM (${unsettledPrepayments}) u WHERE u.account_id=$1
      ) blockers WHERE reason IS NOT NULL`;

// Checkout selects a single action. Reconciliation needs every category.
export async function clubPaymentReviews(
  client: Pick<PoolClient, "query">,
  account: string,
) {
  const { rows } = await client.query<{ prepayment: boolean }>(
    `SELECT DISTINCT prepayment ${blockers} ORDER BY prepayment`,
    [account, blockingStates],
  );
  return rows.map(({ prepayment }) => (prepayment ? "prepayment" : "renewal"));
}

export async function renewalBlock(
  client: { query: TransactionQuery },
  account: string,
) {
  return (
    await client.query<{
      reason: NonNullable<OrderView["renewalBlocked"]>;
      order_id: string;
      prepayment: boolean;
    }>(
      `SELECT reason,order_id,prepayment ${blockers} ORDER BY (reason='reconciling') DESC,agreed_on DESC LIMIT 1`,
      [account, blockingStates],
    )
  ).rows[0];
}

export async function inspectTransferBilling(
  query: TransactionQuery,
  account: string,
) {
  const blocking = await renewalBlock({ query }, account);
  const orders = await query(
    "SELECT 1 FROM commerce_orders WHERE account_id=$1 LIMIT 1",
    [account],
  );
  return { blocking: Boolean(blocking), ordered: Boolean(orders.rows.length) };
}
