import type { PoolClient } from "pg";
import { admitsPayment } from "./enrollment.js";
import {
  clubSales,
  type ClubSales,
  type Part,
} from "../../../../../packages/contracts/commerce.js";

type Connection = Pick<PoolClient, "query">;

// Historical orders and consents keep their prices. A new checkout must
// still be admitted at reservation, attempt creation and contact with the bank.
export const sellingOffer = `commerce_selling(commerce_offers.parts) AND commerce_tariff_available(commerce_offers.id, commerce_offers.parts)`;

export async function saleSettings(
  c: Connection,
  edit?: { plan: ClubSales; author: string },
) {
  if (edit) {
    const { plan, author } = edit;
    const result = await c.query(
      `UPDATE commerce_club_sales SET revision=revision+1,month=$2,half_year=$3,year=$4,lifetime=$5,author_id=$6,changed_at=clock_timestamp()
      WHERE singleton AND revision=$1`,
      [
        plan.revision,
        plan.month,
        plan.halfYear,
        plan.year,
        plan.lifetime,
        author,
      ],
    );
    if (!result.rowCount) return null;
  }
  const result = await c.query(
    'SELECT revision,month,half_year AS "halfYear",year,lifetime FROM commerce_club_sales WHERE singleton',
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

export async function admitClubCheckout(
  c: PoolClient,
  term: { lifetime: boolean; hasLifetimeGrant: boolean; active: boolean },
  offer: string,
  club: Extract<Part, { kind: "club" }>,
) {
  if (
    term.lifetime ||
    (club.months === null && term.hasLifetimeGrant) ||
    !(await admitsPayment(c, term))
  )
    return false;
  // Publishing takes the exclusive form of the same term lock.
  await c.query("SELECT pg_advisory_xact_lock_shared(117,$1)", [
    club.months ?? 0,
  ]);
  await c.query("SELECT FROM commerce_club_sales WHERE singleton FOR SHARE");
  return !!(
    await c.query(
      "SELECT FROM commerce_offers WHERE id=$1 AND commerce_tariff_available(id,parts)",
      [offer],
    )
  ).rowCount;
}
