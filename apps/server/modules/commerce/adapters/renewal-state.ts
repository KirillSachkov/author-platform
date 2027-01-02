import type { PoolClient } from "pg";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { lifetimeBlocks, pendingClubForms } from "./offer-sale.js";
import {
  renewsAutomatically,
  type Part,
  type OrderView,
} from "../../../../../packages/contracts/commerce.js";

export const blockingStates = ["unknown", "authorized"];
const unsettledPrepayments = `SELECT o.account_id,a.order_id,a.created_at
  FROM commerce_orders o JOIN commerce_attempts a ON a.order_id=o.id
  WHERE o.parts @> '[{"kind":"club"}]'::jsonb
    AND a.method NOT IN ('card-parent','card-renewal')
    AND (a.recheck_order OR a.status=ANY($2::text[]))`;

const pendingClubIssues = `SELECT o.account_id,p.order_id,p.paid_at
  FROM commerce_purchases p JOIN commerce_orders o ON o.id=p.order_id
  WHERE NOT p.issued AND p.revoked_at IS NULL AND o.parts @> '[{"kind":"club"}]'::jsonb`;

export const pendingForeignOrder = `SELECT o2.account_id,o2.id FROM commerce_attempts a JOIN commerce_orders o2 ON o2.id=a.order_id
      WHERE a.connection='prodamus' AND a.status IN ('pending','unknown') AND o2.parts @> '[{"kind":"club"}]'`;
export function noUnsettledPrepayment(
  account: "o.account_id" | "s.account_id",
) {
  return `NOT EXISTS (SELECT FROM (${unsettledPrepayments}) u WHERE u.account_id=${account})
    AND NOT EXISTS (SELECT FROM (${pendingClubIssues}) w WHERE w.account_id=${account})
    AND NOT EXISTS (SELECT FROM (${pendingForeignOrder}) f WHERE f.account_id=${account})`;
}

// A reservation is itself an unsettled payment. Just before Init, check
// separately for completed purchases still waiting for their first grant.
export async function waitingForClubIssue(c: PoolClient, account: string) {
  return !!(
    await c.query(
      `SELECT FROM (${pendingClubIssues}) w WHERE w.account_id=$1 LIMIT 1`,
      [account],
    )
  ).rowCount;
}

export const subscriptionState = `CASE WHEN s.state='pending' AND s.rebill_id IS NULL AND EXISTS(
  SELECT FROM commerce_payments m WHERE m.attempt_id=s.parent_attempt
) THEN 'binding_missing' ELSE s.state END`;
export const displayedSubscriptionState = `CASE WHEN s.state='pending' AND EXISTS (
 SELECT FROM (${pendingClubIssues}) w JOIN commerce_attempts a ON a.order_id=w.order_id WHERE a.id=s.parent_attempt
) THEN 'issuing' ELSE ${subscriptionState} END`;
// A duplicate notification can set recheck_order after settlement. Only a
// closed charge with one confirmed bank identifier is safe to disregard.
export function unsettledRecheck(a: "charge" | "attempt") {
  return `(${a}.recheck_order AND NOT (
    ${a}.method='card-renewal' AND ${a}.status IN ('paid','refunded')
    AND ${a}.external_id IS NOT NULL AND ${a}.discovered=ARRAY[${a}.external_id]
    AND EXISTS(SELECT FROM commerce_club_renewals done WHERE done.attempt_id=${a}.id AND done.stage='closed')
  ))`;
}
export const chargePending = `EXISTS(SELECT FROM commerce_club_renewals r
  JOIN commerce_attempts charge ON charge.id=r.attempt_id
  WHERE r.parent_attempt=s.parent_attempt AND (r.stage='charging'
    OR (r.stage='closed' AND (charge.status IN ('unknown','authorized')
      OR ${unsettledRecheck("charge")}))))`;

export function clubPaymentBlock(
  term: { lifetime: boolean; hasLifetimeGrant: boolean },
  club: Extract<Part, { kind: "club" }>,
  block: Awaited<ReturnType<typeof renewalBlock>>,
  resumeOrder?: string,
) {
  if (lifetimeBlocks(term, club)) return "lifetime";
  if (block?.reason === "reconciling") return block.reason;
  if (block?.reason === "pending")
    return block.order_id === resumeOrder ? undefined : block.reason;
  return renewsAutomatically(club) ? block?.reason : undefined;
}

// A club payment can outlive a cancelled agreement or have no agreement
// at all. Read the same account-wide set for quotes and under the checkout lock.
const blockers = `FROM (
        SELECT parent.order_id,false AS prepayment,${chargePending} AS charging,s.state<>'pending' AS stopped,s.agreed_on,CASE
          WHEN ${chargePending} OR parent.status=ANY($2::text[])
            OR (parent.recheck_order AND parent.status NOT IN ('paid','refunded')) THEN 'reconciling'
          -- The renewal was turned off before the first payment, and the bank form is still open.
          WHEN parent.status='pending' AND s.state<>'pending' THEN 'pending'
          WHEN s.state IN ('pending','active') THEN ${subscriptionState}
        END AS reason
        FROM commerce_club_consents s JOIN commerce_attempts parent ON parent.id=s.parent_attempt
        WHERE s.account_id=$1
        UNION ALL
        SELECT order_id,true,false,true,created_at,'reconciling'
        FROM (${unsettledPrepayments}) u WHERE u.account_id=$1
        UNION ALL
        SELECT order_id,true,false,true,paid_at,'reconciling'
        FROM (${pendingClubIssues}) w WHERE w.account_id=$1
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
      /** The bank decides on a renewal, not on the first payment of the order. */
      charging: boolean;
      /** Nothing is left to turn off. */
      stopped: boolean;
    }>(
      `SELECT reason,order_id,charging,stopped ${blockers} ORDER BY (reason='reconciling') DESC,agreed_on DESC LIMIT 1`,
      [account, blockingStates],
    )
  ).rows[0];
}

export async function inspectTransferBilling(
  query: TransactionQuery,
  account: string,
) {
  const block = await renewalBlock({ query }, account);
  // The person can end a renewal; a payment closes only with its result.
  if (block && block.reason !== "reconciling" && !block.stopped)
    return { blocking: "renewal" as const };
  return {
    blocking:
      block || (await pendingClubForms({ query }, account)).length
        ? ("payment" as const)
        : null,
  };
}
