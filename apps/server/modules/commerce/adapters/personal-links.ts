import type { PoolClient } from "pg";
import type {
  LinkStatus,
  Part,
  PurchaseQuote,
  purchaseTerms,
} from "../../../../../packages/contracts/commerce.js";
import type {
  PersonalLink,
  PersonalLinkCommand,
} from "../../../../../packages/contracts/personal-links.js";
import type { z } from "zod";
import { Refusal } from "../enrollment.js";
import { quotePurchase } from "../purchase-terms.js";

type Connection = Pick<PoolClient, "query">;

/** Offers known only by their address. Everyone who shows one or takes money by it asks here
 *  whether it may be paid, so no caller repeats the rules. */
export interface LinkOffer {
  id: string;
  title: string;
  amount: number;
  currency: "RUB";
  parts: Part[];
  /** The conditions of a course purchase. */
  purchaseQuote?: PurchaseQuote;
}

/** The terms stored with a link are its only edition. */
export const linkEditions = `SELECT offer_id,1 AS edition,purchase_terms AS terms
  FROM commerce_personal_links WHERE purchase_terms IS NOT NULL`;

// The orders that hold a place of the link `l`: bought, refunded or not, or with an attempt whose
// outcome the bank has not settled. A form opened earlier can still be paid, so it keeps its place.
// Renewals and restorations carry the same offer under the agreed terms and take none.
const places = `SELECT o.id,o.account_id,o.created_at,p.paid_at,p.revoked_at
  FROM commerce_orders o LEFT JOIN commerce_purchases p ON p.order_id=o.id
  WHERE o.offer_id=l.offer_id AND o.restore_parent IS NULL
    AND NOT EXISTS(SELECT FROM commerce_attempts r WHERE r.order_id=o.id AND r.method='card-renewal')
    AND (p.order_id IS NOT NULL OR EXISTS(SELECT FROM commerce_attempts a
      WHERE a.order_id=o.id AND commerce_needs_recheck(a.status,a.recheck_order)))`;
const state = `CASE WHEN l.disabled_at IS NOT NULL THEN 'disabled'
  WHEN t.paid>=l.purchase_limit THEN 'used'
  WHEN l.expires_at<=clock_timestamp() THEN 'expired'
  WHEN t.taken>=l.purchase_limit THEN 'busy' ELSE 'open' END`;

export async function readLink(
  c: Connection,
  offer: string,
): Promise<LinkOffer | undefined> {
  const { rows } = await c.query<
    LinkOffer & { edition: number | null; terms: unknown }
  >(
    `SELECT l.offer_id AS id,title,amount,currency,parts,e.edition,e.terms
     FROM commerce_personal_links l LEFT JOIN (${linkEditions}) e USING(offer_id) WHERE offer_id=$1`,
    [offer],
  );
  if (!rows[0]) return undefined;
  const { edition, terms, ...sale } = rows[0];
  const purchaseQuote = quotePurchase(sale.id, sale, edition, terms);
  return { ...sale, ...(purchaseQuote ? { purchaseQuote } : {}) };
}

/** The answer of each link to this person. An order does not compete with itself.
 *  An offer that is not a link has no answer. */
export async function linkStatuses(
  c: Connection,
  account: string | undefined,
  targets: { offer: string; order?: string }[],
): Promise<(LinkStatus | undefined)[]> {
  const answers = targets.map((): LinkStatus | undefined => undefined);
  if (!targets.length) return answers;
  const { rows } = await c.query<{
    at: number;
    state: LinkStatus["state"];
    mine: string | null;
  }>(
    `SELECT target.at::int AS at,${state} AS state,t.mine
     FROM unnest($1::uuid[],$2::uuid[]) WITH ORDINALITY target(offer,own,at)
     JOIN commerce_personal_links l ON l.offer_id=target.offer
     CROSS JOIN LATERAL (SELECT count(*) AS taken,count(paid_at) AS paid,
       (array_agg(id ORDER BY created_at DESC) FILTER(WHERE account_id=$3))[1] AS mine
       FROM (${places}) held WHERE id IS DISTINCT FROM target.own) t`,
    [
      targets.map((t) => t.offer),
      targets.map((t) => t.order ?? null),
      account ?? null,
    ],
  );
  for (const row of rows)
    answers[row.at - 1] = {
      state: row.state,
      ...(row.mine && row.state !== "open" ? { order: row.mine } : {}),
    };
  return answers;
}

export async function linkStatus(
  c: Connection,
  offer: string,
  account?: string,
  order?: string,
) {
  const target = order ? { offer, order } : { offer };
  return (await linkStatuses(c, account, [target]))[0];
}

/** Two buyers never count the same free place: each new attempt is counted and written alone.
 *  Held only while the attempt is recorded, never while the bank answers. */
export async function lockPlaces(c: Connection, offer: string) {
  await c.query(
    `SELECT pg_advisory_xact_lock(hashtextextended(offer_id::text,294))
     FROM commerce_personal_links WHERE offer_id=$1 AND purchase_limit IS NOT NULL`,
    [offer],
  );
}

/** The decision under the locks of a checkout, undefined for an ordinary offer. The shared lock
 *  makes disabling wait for a form that is being created. The clock is read after the wait. */
export async function admitsLink(
  c: Connection,
  offer: string,
  account: string,
  order: string,
) {
  const link = await c.query(
    "SELECT FROM commerce_personal_links WHERE offer_id=$1 FOR SHARE",
    [offer],
  );
  if (!link.rowCount) return undefined;
  return (await linkStatus(c, offer, account, order))?.state === "open";
}

/** The link of an earlier command with this number. Commands with one number go in turn. */
export async function repeatedLink(
  c: Connection,
  author: string,
  command: PersonalLinkCommand,
) {
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,2940))", [
    command.id,
  ]);
  const prior = (
    await c.query<{ id: string; same: boolean }>(
      `SELECT offer_id AS id,command=$2::jsonb AND author_id=$3 AS same
       FROM commerce_personal_links WHERE request_id=$1`,
      [command.id, JSON.stringify(command), author],
    )
  ).rows[0];
  if (prior && !prior.same) throw new Refusal(409, "request_changed");
  return prior?.id;
}

export async function insertLink(
  c: Connection,
  author: string,
  command: PersonalLinkCommand,
  offer: Pick<LinkOffer, "title" | "amount" | "parts">,
  terms?: z.infer<typeof purchaseTerms>,
) {
  const { rows } = await c.query<{ id: string }>(
    `INSERT INTO commerce_personal_links(request_id,command,title,amount,parts,purchase_limit,expires_at,note,author_id,purchase_terms)
     SELECT $1,$2,$3,$4,$5,$6,$7::timestamptz,$8,$9,$10
     WHERE $7::timestamptz IS NULL OR $7::timestamptz>clock_timestamp()
     RETURNING offer_id AS id`,
    [
      command.id,
      JSON.stringify(command),
      offer.title,
      offer.amount,
      JSON.stringify(offer.parts),
      command.limit,
      command.expiresAt ?? null,
      command.note ?? null,
      author,
      terms ? JSON.stringify(terms) : null,
    ],
  );
  if (!rows[0]) throw new Refusal(422, "expiry_in_past");
  return rows[0].id;
}

export async function disableLink(c: Connection, link: string) {
  const { rowCount } = await c.query(
    `UPDATE commerce_personal_links SET disabled_at=coalesce(disabled_at,clock_timestamp())
     WHERE offer_id=$1`,
    [link],
  );
  if (!rowCount) throw new Refusal(404, "link_not_found");
}

type Buyer = Omit<PersonalLink["buyers"][number], "email" | "telegram">;
export type StoredLink = Omit<PersonalLink, "url" | "buyers"> & {
  buyers: Buyer[];
};
/** The links as the author sees them, the latest first. */
export async function authorLinks(c: Connection, link?: string) {
  const { rows } = await c.query<
    Omit<StoredLink, "expiresAt" | "createdAt" | "disabledAt"> & {
      expiresAt: Date | null;
      createdAt: Date;
      disabledAt: Date | null;
    }
  >(
    `SELECT l.offer_id AS id,l.request_id AS request,l.title,CASE WHEN l.purchase_terms IS NULL THEN l.command->'product'
         ELSE jsonb_build_object('kind','courses','parts',l.parts,'terms',l.purchase_terms-'text') END AS product,l.amount,l.currency,
       l.note,l.purchase_limit AS "limit",l.expires_at AS "expiresAt",l.created_at AS "createdAt",
       l.disabled_at AS "disabledAt",${state} AS state,t.paid::int AS purchases,t.buyers
     FROM commerce_personal_links l
     CROSS JOIN LATERAL (SELECT count(*) AS taken,count(paid_at) AS paid,
       coalesce(jsonb_agg(jsonb_build_object('order',id,'account',account_id,'paidAt',paid_at,
         'refunded',revoked_at IS NOT NULL) ORDER BY paid_at) FILTER(WHERE paid_at IS NOT NULL),'[]') AS buyers
       FROM (${places}) held) t
     WHERE $1::uuid IS NULL OR l.offer_id=$1 ORDER BY l.created_at DESC,l.offer_id`,
    [link ?? null],
  );
  return rows.map((row): StoredLink => {
    const { expiresAt, createdAt, disabledAt, buyers } = row;
    return {
      ...row,
      expiresAt: expiresAt?.toISOString() ?? null,
      createdAt: createdAt.toISOString(),
      disabledAt: disabledAt?.toISOString() ?? null,
      buyers: buyers.map((b) => ({
        ...b,
        paidAt: new Date(b.paidAt).toISOString(),
      })),
    };
  });
}
