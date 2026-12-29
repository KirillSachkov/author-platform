import type { PoolClient } from "pg";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { admitsPayment, salesAuthorized } from "./enrollment.js";
import { admitsLink } from "./personal-links.js";
import {
  clubSales,
  type ClubSales,
  type Method,
  type Part,
  renewsAutomatically,
} from "../../../../../packages/contracts/commerce.js";

type Connection = Pick<PoolClient, "query">;

// Historical orders and consents keep their prices. A new checkout must
// still be admitted at reservation, attempt creation and contact with the bank.
function selling(source: "commerce_offers" | "o") {
  const id = source === "commerce_offers" ? "id" : "offer_id";
  return `commerce_selling(${source}.parts) AND commerce_term_on_sale(${source}.${id},${source}.parts)`;
}
export const sellingOffer = selling("commerce_offers");
export const sellingOrder = `o.restore_parent IS NULL AND ${selling("o")}`;

export async function saleSettings(
  c: Connection,
  edit?: { plan: ClubSales; author: string },
) {
  if (edit) {
    const { plan, author } = edit;
    const result = await c.query(
      `UPDATE commerce_club_sales SET revision=revision+1,month=$2,half_year=$3,year=$4,lifetime=$5,author_id=$6,quarter=coalesce($7,quarter),changed_at=clock_timestamp()
      WHERE singleton AND revision=$1`,
      [
        plan.revision,
        plan.month,
        plan.halfYear,
        plan.year,
        plan.lifetime,
        author,
        plan.quarter ?? null,
      ],
    );
    if (!result.rowCount) return null;
  }
  const result = await c.query(
    'SELECT revision,month,half_year AS "halfYear",year,lifetime,quarter FROM commerce_club_sales WHERE singleton',
  );
  return clubSales.parse(result.rows[0]);
}

export async function clubOffer(c: Connection, id: string) {
  return !!(
    await c.query(
      `SELECT FROM commerce_offers WHERE id=$1 AND parts @> '[{"kind":"club"}]'::jsonb`,
      [id],
    )
  ).rowCount;
}

type Club = Extract<Part, { kind: "club" }>;
type Membership = { lifetime: boolean; hasLifetimeGrant: boolean };
export function lifetimeBlocks(term: Membership, club: Club) {
  return (
    term.lifetime ||
    (term.hasLifetimeGrant &&
      (club.months === null || renewsAutomatically(club)))
  );
}

/** Bank forms of the club that can still settle, a perpetual term first, then the latest. */
export async function pendingClubForms(
  c: { query: TransactionQuery },
  account: string,
) {
  return (
    await c.query<{
      order_id: string;
      offer_id: string;
      permanent: boolean;
      connection: Method;
      /** As far as is known, the buyer has not paid. */
      unpaid: boolean;
    }>(
      `
 SELECT o.id AS order_id,o.offer_id,a.connection,a.status='pending' AND NOT a.recheck_order AND a.connection<>'prodamus' AS unpaid,o.parts @> '[{"kind":"club","months":null}]' AS permanent
 FROM commerce_orders o JOIN commerce_attempts a ON a.order_id=o.id
 WHERE o.account_id=$1 AND o.parts @> '[{"kind":"club"}]'
   AND a.method <> 'card-renewal' AND a.status IN ('pending','authorized','unknown')
   AND NOT EXISTS(SELECT FROM commerce_purchases p WHERE p.order_id=o.id)
 ORDER BY permanent DESC,a.created_at DESC`,
      [account],
    )
  ).rows;
}

// A perpetual term cannot be extended by a second payment, even on a different offer or
// connection. The same offer goes on through the form it has: a second one is never meant.
// Two forms of one offer opened before this rule both stay good, so they do not hold each other.
export function conflictingForm(
  lifetime: boolean,
  forms: Awaited<ReturnType<typeof pendingClubForms>>,
  { order, offer }: { order?: string | undefined; offer?: string } = {},
) {
  const others = forms.filter((form) => form.order_id !== order);
  const [first] = forms;
  if (
    first &&
    first === others[0] &&
    (lifetime || first.permanent || first.connection === "prodamus")
  )
    return first;
  return others.length < forms.length
    ? undefined
    : others.find((form) => form.offer_id === offer);
}

export async function admitClubCheckout(
  c: PoolClient,
  term: { lifetime: boolean; hasLifetimeGrant: boolean; active: boolean },
  offer: string,
  club: Club,
  account: string,
  order: string,
  /** A draft charges nothing, so only its payment is held back by a form of the same offer. */
  step: "draft" | "payment",
) {
  if (
    lifetimeBlocks(term, club) ||
    conflictingForm(
      club.months === null,
      await pendingClubForms(c, account),
      step === "payment" ? { order, offer } : { order },
    )
  )
    return false;
  // A personal link sells whatever the enrollment, the switches of terms and the tariffs are.
  const personal = await admitsLink(c, offer, account, order);
  if (personal !== undefined) return personal && salesAuthorized();
  if (!(await admitsPayment(c, term, account))) return false;
  // Publishing takes the exclusive form of the same term lock.
  await c.query("SELECT pg_advisory_xact_lock_shared(117,$1)", [
    club.months ?? 0,
  ]);
  await c.query("SELECT FROM commerce_club_sales WHERE singleton FOR SHARE");
  return !!(
    await c.query(
      `SELECT FROM commerce_offers WHERE id=$1 AND ${sellingOffer}`,
      [offer],
    )
  ).rowCount;
}
