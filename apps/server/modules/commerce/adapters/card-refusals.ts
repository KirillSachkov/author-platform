import type { PoolClient } from "pg";
import { chargePending } from "./renewal-state.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";

export type BoundCard = { key: string; last4?: string };

// Use the original mandate for both a checkout and its later charges.
export const bindingForAttempt = `(SELECT jsonb_build_object('parent',cc.parent_attempt,'prohibited',commerce_refused_at(cc) IS NOT NULL,'last4',cc.last_four)
 FROM commerce_club_consents cc WHERE cc.parent_attempt=coalesce(
 (SELECT r.parent_attempt FROM commerce_club_renewals r WHERE r.attempt_id=a.id),a.id)
 AND NOT cc.checkout_aborted)`;
// An attempt that took no money has saved no card, so the order says nothing about it.
export const orderControls = `CASE WHEN o.parts @> '[{"kind":"club"}]'::jsonb THEN
 jsonb_build_object('bindings',coalesce(
 (SELECT jsonb_agg(binding ORDER BY created_at DESC) FROM
   (SELECT a.created_at,${bindingForAttempt} AS binding FROM commerce_attempts a WHERE a.order_id=o.id
     AND EXISTS(SELECT FROM commerce_payments m WHERE m.attempt_id=a.id)) entries
 WHERE binding IS NOT NULL),'[]'::jsonb))
 END`;
/** Two refusals can share a millisecond, so their time travels as text. */
export const exactTime = (at: string) =>
  `to_char(${at} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
/** The refusals that would stop a new consent of this account, and the time of the last one.
 *  The terms show them, and only a consent given after that lifts them for the new subscription. */
export async function standingRefusals(
  c: Pick<PoolClient, "query">,
  account: string,
) {
  return (
    await c.query<{ at: string | null; parents: string[] | null }>(
      `SELECT ${exactTime("max(coalesce(r.repeated_at,r.refused_at))")} AS at,array_agg(r.parent_attempt) AS parents
 FROM commerce_card_refusals r JOIN commerce_club_consents previous USING(parent_attempt)
 WHERE previous.terminal=$2 AND (previous.account_id=$1 OR EXISTS(SELECT FROM commerce_club_consents mine
   WHERE mine.account_id=$1 AND mine.terminal=previous.terminal
     AND (mine.card_key=previous.card_key OR mine.rebill_id=previous.rebill_id)))`,
      [account, process.env.TBANK_TERMINAL ?? null],
    )
  ).rows[0]!;
}
// Hold through the provider call. The exclusive writer waits for a charge
// already sent, while a later worker must observe the committed refusal.
export async function chargeAllowed(c: PoolClient, parent: string) {
  if (!(await tryRefusals(c))) return false;
  return !!(
    await c.query(
      `SELECT FROM commerce_club_consents s WHERE parent_attempt=$1 AND s.state='active'
    AND commerce_refused_at(s) IS NULL`,
      [parent],
    )
  ).rowCount;
}
/** Keeps refusals still until the end of the transaction. It never waits: a refusal on its way
 *  may be about the very mandate in hand. */
export async function tryRefusals(c: PoolClient) {
  const guard = await c.query<{ available: boolean }>(
    "SELECT pg_try_advisory_xact_lock_shared(159,2) AS available",
  );
  return !!guard.rows[0]?.available;
}
async function stopBlocked(c: PoolClient, terminal: string) {
  await c.query(
    `UPDATE commerce_club_consents s SET state='cancelled',stopped_at=coalesce(stopped_at,clock_timestamp())
  WHERE s.terminal=$1 AND state IN ('pending','active') AND commerce_refused_at(s) IS NOT NULL`,
    [terminal],
  );
}
// Read the mandate in a separate statement after any concurrent refusal
// has committed, even when the previous mandate was already cancelled.
export async function lockRefusals(query: TransactionQuery) {
  await query("SELECT pg_advisory_xact_lock_shared(159,2)");
}
export async function attachBinding(
  c: PoolClient,
  parent: string,
  external: string,
  rebill: string | undefined,
  card?: BoundCard,
) {
  // The account and order are already locked. Do not lose a refusal received
  // while the first payment was pending or as a separate authorization.
  await lockRefusals(c.query.bind(c));
  const row = (
    await c.query<{ terminal: string }>(
      `UPDATE commerce_club_consents SET
  rebill_id=coalesce(rebill_id,$2),parent_payment=coalesce(parent_payment,$3),
  card_key=coalesce(card_key,$4),last_four=coalesce(last_four,$5)
  WHERE parent_attempt=$1 AND (parent_payment IS NULL OR parent_payment=$3)
  AND (rebill_id IS NULL OR $2::text IS NULL OR rebill_id=$2) AND (card_key IS NULL OR $4::text IS NULL OR card_key=$4)
  RETURNING terminal`,
      [parent, rebill, external, card?.key ?? null, card?.last4 ?? null],
    )
  ).rows[0];
  if (row) return stopBlocked(c, row.terminal);
  // A second bank identity for the same payment invalidates the mandate.
  // Leave the paid period and the original evidence intact.
  await c.query(
    `UPDATE commerce_club_consents SET buyer_paused=false,state='cancelled',stopped_at=coalesce(stopped_at,clock_timestamp())
    WHERE parent_attempt=$1 AND parent_payment=$2 AND state IN ('pending','active','cancelled')`,
    [parent, external],
  );
}
type Refusal = { parent: string } & (
  { account: string } | { order: string; author: string }
);
export async function refuseCharges(c: PoolClient, request: Refusal) {
  const direct = "account" in request;
  await c.query("SELECT pg_advisory_xact_lock(159,2)");
  const item = (
    await c.query<{ terminal: string }>(
      `SELECT s.terminal FROM commerce_club_consents s
 JOIN commerce_attempts a ON a.id=s.parent_attempt
 WHERE parent_attempt=$1 AND NOT checkout_aborted AND
   (($2::text IS NOT NULL AND s.account_id=$2) OR ($3::uuid IS NOT NULL AND (a.order_id=$3 OR EXISTS(
   SELECT FROM commerce_club_renewals r JOIN commerce_attempts child ON child.id=r.attempt_id
   WHERE r.parent_attempt=s.parent_attempt AND child.order_id=$3))))
 FOR UPDATE OF s`,
      [
        request.parent,
        direct ? request.account : null,
        direct ? null : request.order,
      ],
    )
  ).rows[0];
  if (!item) return;
  // A trigger turns a repeated refusal into its new time, for the previous release as well.
  await c.query(
    `INSERT INTO commerce_card_refusals(parent_attempt,source,author_id) VALUES($1,$2,$3)
  ON CONFLICT(parent_attempt) DO NOTHING`,
    [
      request.parent,
      direct ? "cabinet" : "email",
      direct ? null : request.author,
    ],
  );
  await stopBlocked(c, item.terminal);
  const refusal = (
    await c.query<{ refused_at: Date; reconciling: boolean }>(
      `SELECT commerce_refused_at(s) AS refused_at,${chargePending} AS reconciling FROM commerce_club_consents s WHERE parent_attempt=$1`,
      [request.parent],
    )
  ).rows[0]!;
  return {
    prohibited: true,
    refusedAt: refusal.refused_at.toISOString(),
    reconciling: refusal.reconciling,
  };
}
