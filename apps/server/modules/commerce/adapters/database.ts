import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";
import {
  activateParent,
  refreshClubSchedule,
  schedulePurchase,
} from "./club-schedule.js";
import { matchesAmount, type Result, type Review } from "./payment-event.js";
import { attachBinding, orderControls, tryRefusals } from "./card-refusals.js";
import {
  continuation,
  endUnpaidRenewal,
  openForm,
  type OpenForm,
} from "./open-form.js";
import {
  applicable,
  acceptedProof,
  recordAgreement,
  validateAgreement,
} from "./club-agreements.js";
import {
  type ClubAgreement,
  renewalSchedule,
} from "../../../../../packages/contracts/club-agreement.js";
import {
  lockCurrentAccount,
  withSupportContacts,
} from "../../identity/index.js";
import { restoreOffer } from "./restoration.js";
import {
  admitsLink,
  concealed,
  concealedOrder,
  linkEditions,
  linkStatus,
  lockPlaces,
  readLink,
} from "./personal-links.js";
import {
  sellingOffer,
  sellingOrder,
  pendingClubForms,
  admitClubCheckout,
} from "./offer-sale.js";
import {
  clubPaymentBlock,
  waitingForClubIssue,
  renewalBlock,
  blockingStates,
} from "./renewal-state.js";
import { endPlace } from "./enrollment.js";
import { quotePurchase } from "../purchase-terms.js";
import {
  courseDestination,
  lifetimeCourse,
  type LifetimeSale,
} from "../overlap.js";
import { Pool, type PoolClient } from "pg";
import {
  type Part,
  type Method,
  type RenewalConsent,
  offerInput,
  type courseSales,
  type purchaseTerms,
  type PurchaseQuote,
  recurringClub,
} from "../../../../../packages/contracts/commerce.js";
import type { z } from "zod";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import type { ClubTermView } from "../welcome.js";
import {
  clubRights,
  clubTerm,
  offerRights,
  grantPurchase,
  setPurchaseRevocation,
} from "../../access/index.js";
import { configuredCommunityIds } from "../../community/index.js";
import { canResume, enabledMethods, terminalFor } from "./methods.js";
import {
  payformLinkHours,
  payformOlder,
  payformSettledHours,
} from "./prodamus.js";
import {
  receiptDestination,
  type FiscalOrder,
  type OrderContacts,
  type Receipt,
} from "../receipt.js";
// Renewal dispatch holds a transaction while reserving a second connection.
export const db = guarded(new Pool(poolSettings(5, 4)));
// Creating a payment link holds its transaction while the provider answers, up to ten
// seconds. Its own connections keep a slow provider away from offers and orders. A buyer
// whose attempt is already recorded waits for a turn: a refusal would block the next try.
const checkouts = guarded(
  new Pool({ ...poolSettings(5), connectionTimeoutMillis: 15000 }),
);
export async function transaction<T>(
  work: (client: PoolClient) => Promise<T>,
  pool = db,
) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
interface Order extends FiscalOrder {
  id: string;
  account_id: string;
  currency: "RUB";
  parts: Part[];
}
export interface Attempt {
  needs_binding?: boolean;
  binding_customer?: string | null;
  discovered?: string[];
  acceptance_id?: string | null;
  terminal?: string | null;
  recheck_order?: boolean;
  close_requested_at?: Date | null;
  id: string;
  order_id: string;
  connection: Method;
  method: string;
  external_id: string | null;
  status: string;
  payment_url: string | null;
  amount: number;
}
const purchaseKey = (account: string, offer: string) =>
  JSON.stringify([account, offer]);

export async function readConfirmedPurchase(
  query: TransactionQuery,
  account: string,
  offer: string,
) {
  // Read in a new statement after the lock wait so a racing commit is visible.
  await query("SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 39))", [
    purchaseKey(account, offer),
  ]);
  return purchaseSnapshot(query, account, offer);
}

export async function purchaseSnapshot(
  query: TransactionQuery,
  account: string,
  offer: string,
) {
  return (await purchasingAccounts(query, [account], offer)).has(account);
}

export async function purchasingAccounts(
  query: TransactionQuery,
  accounts: string[],
  offer: string,
) {
  const result = await query<{ account_id: string }>(
    `SELECT DISTINCT o.account_id FROM commerce_orders o JOIN commerce_purchases p ON p.order_id=o.id
     WHERE o.account_id=ANY($1::text[]) AND o.offer_id=$2 AND p.revoked_at IS NULL`,
    [accounts, offer],
  );
  return new Set(result.rows.map((row) => row.account_id));
}

async function lockPurchaseChange(
  client: PoolClient,
  account: string,
  offer: string,
  order: string,
) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 39))", [
    purchaseKey(account, offer),
  ]);
  // Issuance also locks the purchase before recording its activity.
  await client.query(
    "SELECT 1 FROM commerce_purchases WHERE order_id = $1 FOR UPDATE",
    [order],
  );
}
const editionJoin = (offer: string) => `LEFT JOIN LATERAL
  (SELECT edition,terms FROM (SELECT offer_id,edition,terms FROM commerce_offer_editions UNION ALL ${linkEditions}) all_editions
   WHERE offer_id=${offer} ORDER BY edition DESC LIMIT 1) e ON true`;
interface Edition {
  edition: number | null;
  terms: unknown;
}
/** The terms an ordinary offer is sold on now. */
export async function latestTerms(c: PoolClient, offer: string) {
  return (
    await c.query<{ terms: Record<string, unknown> }>(
      "SELECT terms FROM commerce_offer_editions WHERE offer_id=$1 ORDER BY edition DESC LIMIT 1",
      [offer],
    )
  ).rows[0]?.terms;
}
/** The offers of courses with their latest terms, whatever is on sale now. */
export async function courseOffers() {
  const { rows } = await db.query<
    Pick<Order, "id" | "title" | "amount" | "parts"> & { terms: unknown }
  >(`
    SELECT o.id,o.title,o.amount,o.parts,e.terms-'text' AS terms
    FROM commerce_offers o JOIN LATERAL (SELECT terms FROM commerce_offer_editions
      WHERE offer_id=o.id ORDER BY edition DESC LIMIT 1) e ON true
    WHERE o.parts @> '[{"kind":"course"}]' ORDER BY o.title,o.id`);
  return rows;
}
export async function memberOffers() {
  return new Set(
    (
      await db.query<{ offer_id: string }>(
        "SELECT offer_id FROM commerce_member_sales",
      )
    ).rows.map((r) => r.offer_id),
  );
}
export async function courseSettings() {
  const { rows } = await db.query<
    Order & {
      course: string;
      course_title: string;
      selling: boolean;
      members: boolean;
    }
  >(`
    SELECT o.id,o.title,o.amount,o.parts,lower(p->>'id') AS course,p->>'title' AS course_title,
      coalesce(s.selling,true) AS selling,m.offer_id IS NOT NULL AS members
    FROM commerce_offers o CROSS JOIN LATERAL jsonb_array_elements(o.parts) p
    LEFT JOIN commerce_course_sales s ON s.course_id::text=lower(p->>'id')
    LEFT JOIN commerce_member_sales m ON m.offer_id=o.id
    WHERE p->>'kind'='course' ORDER BY course_title,o.title,o.id`);
  const settings = new Map<string, z.infer<typeof courseSales>[number]>();
  for (const row of rows) {
    if (!settings.has(row.course))
      settings.set(row.course, {
        course: row.course,
        title: row.course_title,
        selling: row.selling,
        offers: [],
      });
    settings.get(row.course)!.offers.push({
      id: row.id,
      title: row.title,
      amount: row.amount,
      members: lifetimeCourse(row.parts) ? row.members : null,
    });
  }
  return [...settings.values()];
}
export async function setMemberSale(offer: string, members: boolean) {
  const row = (
    await db.query<{ parts: Part[] }>(
      "SELECT parts FROM commerce_offers WHERE id=$1",
      [offer],
    )
  ).rows[0];
  if (!row || !lifetimeCourse(row.parts)) return false;
  await db.query(
    members
      ? "INSERT INTO commerce_member_sales(offer_id) VALUES ($1) ON CONFLICT DO NOTHING"
      : "DELETE FROM commerce_member_sales WHERE offer_id=$1",
    [offer],
  );
  return true;
}
export async function setCourseSale(course: string, selling: boolean) {
  return Boolean(
    (
      await db.query(
        `INSERT INTO commerce_course_sales(course_id,selling)
    SELECT $1::uuid, $2 WHERE EXISTS (SELECT FROM commerce_offers CROSS JOIN LATERAL jsonb_array_elements(parts) part
      WHERE part->>'kind'='course' AND lower(part->>'id')=$1::uuid::text)
    ON CONFLICT(course_id) DO UPDATE SET selling=excluded.selling`,
        [course, selling],
      )
    ).rowCount,
  );
}
export async function offers() {
  const { rows } = await db.query<Order & Edition>(
    `SELECT commerce_offers.*,e.edition,e.terms FROM commerce_offers ${editionJoin("commerce_offers.id")} WHERE ${sellingOffer} ORDER BY title,id`,
  );
  return rows.map(({ edition, terms, ...o }) => ({
    ...o,
    purchaseQuote: quotePurchase(o.id, o, edition, terms),
  }));
}
export async function addEdition(
  id: string,
  edition: number,
  terms: z.infer<typeof purchaseTerms>,
) {
  return transaction(async (c) => {
    const sale = (
      await c.query<Order>(
        "SELECT * FROM commerce_offers WHERE id=$1 FOR UPDATE",
        [id],
      )
    ).rows[0];
    if (
      !sale?.parts.some((p) => p.kind === "course") ||
      !quotePurchase(id, sale, edition, terms)
    )
      return false;
    return Boolean(
      (
        await c.query(
          `INSERT INTO commerce_offer_editions(offer_id,edition,terms)
      SELECT $1,$2,$3 WHERE NOT EXISTS (SELECT FROM commerce_offer_editions WHERE offer_id=$1 AND edition >= $2)
      ON CONFLICT DO NOTHING`,
          [id, edition, JSON.stringify(terms)],
        )
      ).rowCount,
    );
  });
}
export async function publishStandaloneOffer(
  input: z.infer<typeof offerInput>,
) {
  if (input.parts.some((p) => p.kind === "club"))
    throw new Error("Club offers require tariff publication");
  return (
    await db.query<{ id: string }>(
      "INSERT INTO commerce_offers(title,amount,parts) VALUES($1,$2,$3) RETURNING id",
      [input.title, input.amount, JSON.stringify(input.parts)],
    )
  ).rows[0];
}
const editableContact = (
  id: "$1" | "o.id",
) => `NOT EXISTS (SELECT FROM commerce_purchases WHERE order_id=${id})
 AND NOT EXISTS (SELECT FROM commerce_attempts WHERE order_id=${id} AND (status NOT IN ('failed','refunded') OR recheck_order))`;
export async function reserve(
  id: string,
  account: string,
  email: string | null,
  offer: string,
  receiptContact: string,
  restore?: string,
) {
  return transaction(async (c) => {
    if (!(await lockCurrentAccount(c.query.bind(c), account))) return;
    // Same order as startAttempt. A concurrent repeat of reserve cannot
    // hold the club while waiting on this buyer's existing checkout.
    await c.query(
      "SELECT FROM commerce_orders WHERE id=$1 AND account_id=$2 FOR UPDATE",
      [id, account],
    );
    if (restore) {
      const prior = await restoreOffer(
        c,
        account,
        await clubTerm(c, account),
        restore,
        id,
        true,
      );
      if (!prior || prior.id !== offer) return "closed" as const;
      const club = prior.parts.find((p) => p.kind === "club");
      if (!club || !(await applicable(c, club, restore)))
        return "termsChanged" as const;
      await c.query(
        `INSERT INTO commerce_orders(id,account_id,email,offer_id,title,amount,currency,parts,receipt_contact,restore_parent)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING`,
        [
          id,
          account,
          email,
          offer,
          prior.title,
          prior.amount,
          prior.currency,
          JSON.stringify(prior.parts),
          receiptContact,
          restore,
        ],
      );
    } else {
      const link = await readLink(c, offer);
      // Any later refusal would tell a stranger something about the product.
      if (link && concealed(await linkStatus(c, offer, account, id)))
        return "closed" as const;
      const definition =
        link ??
        (
          await c.query<{ parts: Part[] }>(
            "SELECT parts FROM commerce_offers WHERE id=$1",
            [offer],
          )
        ).rows[0];
      if (!definition) return;
      const club = definition.parts.find((p) => p.kind === "club");
      if (club && !(await applicable(c, club))) return "termsChanged" as const;
      if (
        club &&
        !(await admitClubCheckout(
          c,
          await clubTerm(c, account),
          offer,
          club,
          account,
          id,
          "draft",
        ))
      )
        return "closed" as const;
      if (!club && (await admitsLink(c, offer, account, id)) === false)
        return "closed" as const;
      await c.query(
        `INSERT INTO commerce_orders(id,account_id,email,offer_id,title,amount,currency,parts,receipt_contact)
 SELECT $1,$2,$3,sale.id,title,amount,currency,parts,$5 FROM (
   SELECT id,title,amount,currency,parts FROM commerce_offers WHERE id=$4 AND ${sellingOffer}
   UNION ALL SELECT offer_id,title,amount,currency,parts FROM commerce_personal_links WHERE offer_id=$4) sale
 ON CONFLICT DO NOTHING`,
        [id, account, email, offer, receiptContact],
      );
    }
    // startAttempt locks this row too. Every earlier attempt must be
    // conclusively declined before changing the next form's contact.
    const order = (
      await c.query<OrderContacts>(
        "SELECT email,receipt_contact FROM commerce_orders WHERE id=$1 AND account_id=$2 AND offer_id=$3 AND restore_parent IS NOT DISTINCT FROM $4::uuid FOR UPDATE",
        [id, account, offer, restore ?? null],
      )
    ).rows[0];
    if (!order) return;
    if (receiptDestination(order) !== receiptContact) {
      const updated = await c.query(
        `UPDATE commerce_orders SET receipt_contact=$2 WHERE id=$1
         AND ${editableContact("$1")}`,
        [id, receiptContact],
      );
      if (!updated.rowCount) return "receiptChanged" as const;
    }
    return { id };
  });
}
export async function orders(account: string, order?: string) {
  return (
    await db.query<
      Order &
        Edition & {
          selling: boolean;
          editable: boolean;
          form: OpenForm | null;
          expired: boolean;
          formEnd: "closed" | "returned" | "lapsed" | "unsent" | null;
          restore_parent: string | null;
          automatic: boolean;
          acceptedTerms: unknown;
          clubControls: unknown;
          pendingQuote: PurchaseQuote | null;
          pendingMethods: Method[];
          issued: boolean;
          paid: boolean;
          payments: number;
          receipt: "pending" | "issued" | "unavailable" | null;
          state: string;
          offer: string;
          placed: Date;
          paidAt: Date | null;
        }
    >(
      `SELECT ${orderControls} AS "clubControls",${editableContact("o.id")} AS editable,
 ${openForm} AS form,coalesce((SELECT a.status='failed' AND a.expired AND a.connection<>'prodamus' FROM commerce_attempts a WHERE a.order_id=o.id ORDER BY a.created_at DESC LIMIT 1),false) AS expired,
 (SELECT CASE WHEN a.status='refunded' THEN 'returned'
  WHEN a.status='failed' AND a.connection='prodamus' THEN CASE WHEN a.expired THEN 'lapsed' WHEN a.payment_url IS NULL THEN 'unsent' ELSE 'closed' END
  WHEN a.status='failed' AND NOT a.expired AND a.close_requested_at IS NOT NULL THEN 'closed' END
  FROM commerce_attempts a WHERE a.order_id=o.id ORDER BY a.created_at DESC LIMIT 1) AS "formEnd",o.restore_parent,${sellingOrder} AS selling,e.edition,e.terms,
 ARRAY(SELECT a.connection FROM commerce_attempts a WHERE a.order_id=o.id AND commerce_needs_recheck(a.status,a.recheck_order)) AS "pendingMethods",
 (SELECT s.snapshot->'quote' FROM commerce_attempts a JOIN commerce_purchase_acceptances s ON s.id=a.acceptance_id
 WHERE a.order_id=o.id AND commerce_needs_recheck(a.status,a.recheck_order) ORDER BY a.created_at DESC LIMIT 1) AS "pendingQuote",
 coalesce((SELECT jsonb_agg((s.snapshot->'quote') || jsonb_build_object('acceptedAt',s.accepted_at) ORDER BY s.accepted_at)
 FROM commerce_purchase_acceptances s WHERE s.order_id=o.id),'[]'::jsonb) AS "acceptedTerms",
 o.id,o.offer_id AS offer,o.created_at AS placed,p.paid_at AS "paidAt",o.title,o.amount,o.currency,o.parts,EXISTS(SELECT FROM commerce_club_renewals r JOIN commerce_attempts a ON a.id=r.attempt_id WHERE a.order_id=o.id) AS automatic,p.order_id IS NOT NULL AS paid,(coalesce(p.issued,false) AND p.revoked_at IS NULL) AS issued,
 (SELECT CASE WHEN bool_or(r.status='issued') THEN 'issued'
 WHEN bool_or(r.status IN ('unknown','pending')) THEN 'pending'
 WHEN count(*)>0 THEN 'unavailable' END
 FROM commerce_support_receipts r JOIN commerce_attempts a ON a.id=r.attempt_id
 WHERE a.order_id=o.id AND r.kind=CASE WHEN p.revoked_at IS NULL THEN 'payment' ELSE 'refund' END) AS receipt,
 (SELECT count(*)::int FROM commerce_payments m JOIN commerce_attempts a ON a.id=m.attempt_id WHERE a.order_id=o.id) AS payments,
 CASE WHEN p.revoked_at IS NOT NULL THEN 'refunded' WHEN p.issued THEN 'issued' WHEN p.order_id IS NOT NULL THEN 'paid' WHEN EXISTS(SELECT FROM commerce_club_renewals r JOIN commerce_attempts a ON a.id=r.attempt_id WHERE a.order_id=o.id AND r.stage='charging') THEN 'unknown' WHEN EXISTS(SELECT FROM commerce_attempts WHERE order_id=o.id AND (${payformOlder("commerce_attempts", payformLinkHours)} OR recheck_order OR status=ANY($2::text[]) OR (status='pending' AND acceptance_id IS NULL
 AND o.parts @> '[{"kind":"course"}]'::jsonb))) THEN 'unknown' ELSE coalesce((SELECT CASE status WHEN 'unknown' THEN 'unknown' WHEN 'failed' THEN 'failed' WHEN 'refunded' THEN 'failed' ELSE 'awaiting' END FROM commerce_attempts WHERE order_id=o.id ORDER BY created_at DESC LIMIT 1),'awaiting') END AS state
 FROM commerce_orders o ${editionJoin("o.offer_id")} LEFT JOIN commerce_purchases p ON p.order_id=o.id WHERE o.account_id=$1 AND ($3::uuid IS NULL OR o.id=$3) ORDER BY o.created_at DESC`,
      [account, blockingStates, order ?? null],
    )
  ).rows.map(({ edition, terms, pendingQuote, ...o }) => ({
    ...o,
    purchaseQuote: o.paid
      ? undefined
      : (pendingQuote ?? quotePurchase(o.offer, o, edition, terms)),
  }));
}
/** The payment whose form this person can still open for the order. */
export async function formAttempt(account: string, order: string) {
  return (
    await db.query<{ id: string }>(
      `SELECT a.id FROM commerce_attempts a JOIN commerce_orders o ON o.id=a.order_id
       WHERE o.id=$1 AND o.account_id=$2 AND a.payment_url IS NOT NULL
         AND commerce_needs_recheck(a.status,a.recheck_order)
       ORDER BY a.created_at DESC LIMIT 1`,
      [order, account],
    )
  ).rows[0]?.id;
}
export type CheckCourses = (
  query: TransactionQuery,
  ids: string[],
) => Promise<boolean>;

export function groupsAvailable(parts: Part[]) {
  const targets = new Set(configuredCommunityIds());
  return parts.every(
    (p) => p.kind !== "community" || targets.has(p.id.toLowerCase()),
  );
}
// Keep a paid order pending if a course or group disappears while the buyer
// is at the bank. Pricing and enrollment rules only apply before the sale.
async function coursesIfDeliverable(
  client: PoolClient,
  order: Order,
  checkCourses: CheckCourses,
) {
  if (!order.parts.length || !groupsAvailable(order.parts)) return null;
  const courses = order.parts
    .filter((p) => p.kind === "course")
    .map((p) => p.id.toLowerCase());
  if (
    courses.length &&
    !(await checkCourses(client.query.bind(client), courses))
  )
    return null;
  return courses;
}

// Re-evaluate the exact order snapshot both when reserving an attempt and
// under the same locks as the bank request. A bundle must be deliverable in full.
async function checkoutAccess(
  client: PoolClient,
  order: CheckoutOrder,
  lifetimePurchase: boolean,
  checkCourses: CheckCourses,
  /** The attempt is written in this transaction, so its place is counted alone. */
  reserving = false,
) {
  const courses = await coursesIfDeliverable(client, order, checkCourses);
  if (!courses) return "closed";
  if (!courses.length) return "pay";
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,85))", [
    order.account_id,
  ]);
  if (reserving) await lockPlaces(client, order.offer_id);
  // A personal link sells whatever the course sales are, to members too: the author has given it.
  const personal = await admitsLink(
    client,
    order.offer_id,
    order.account_id,
    order.id,
  );
  if (personal === false) return "linkClosed";
  const sale = personal
    ? { lifetime: "link" as const }
    : (
        await client.query<{ lifetime: LifetimeSale }>(
          `SELECT CASE WHEN m.offer_id IS NOT NULL THEN 'members' END AS lifetime FROM commerce_orders o
    LEFT JOIN commerce_member_sales m ON m.offer_id=o.offer_id
    WHERE o.id=$1 AND ${sellingOrder}`,
          [order.id],
        )
      ).rows[0];
  if (!sale) return "closed";
  // Check in-flight money first: a worker may issue its rights between the two reads.
  const pending = await client.query<{ id: string }>(
    `SELECT DISTINCT lower(part->>'id') AS id FROM commerce_orders o LEFT JOIN commerce_purchases p ON p.order_id=o.id
     CROSS JOIN LATERAL jsonb_array_elements(o.parts) part
     WHERE o.account_id=$1 AND o.id<>$2
       AND part->>'kind'='course' AND lower(part->>'id')=ANY($3::text[])
       AND ((p.order_id IS NULL AND EXISTS (SELECT FROM commerce_attempts a WHERE a.order_id=o.id AND commerce_needs_recheck(a.status,a.recheck_order)))
         OR (p.revoked_at IS NULL AND p.issued=false))`,
    [order.account_id, order.id, courses],
  );
  const rights = await offerRights(order.account_id, client);
  const destination = courseDestination(order.parts, rights, sale.lifetime);
  if (destination?.lifetimePurchase && lifetimePurchase)
    return pending.rows.length ? "pending" : "pay";
  if (destination?.openCourse) return "owned";
  const covered = new Set([
    ...rights.direct,
    ...rights.clubCourses,
    ...pending.rows.map((row) => row.id),
  ]);
  return courses.every((id) => covered.has(id)) ? "pending" : "pay";
}

type CheckoutOrder = Order & {
  offer_id: string;
  restore_parent: string | null;
};
async function admitOrder(
  c: PoolClient,
  o: CheckoutOrder,
  term: Awaited<ReturnType<typeof clubTerm>>,
  club: Extract<Part, { kind: "club" }>,
) {
  if (!o.restore_parent)
    return admitClubCheckout(
      c,
      term,
      o.offer_id,
      club,
      o.account_id,
      o.id,
      "payment",
    );
  const renewed = await restoreOffer(
    c,
    o.account_id,
    term,
    o.restore_parent,
    o.id,
    true,
  );
  return !!renewed && renewed.id === o.offer_id && renewed.amount === o.amount;
}
/** What the buyer accepted for the bank form that is still open. */
async function acceptedForm(c: PoolClient, order: string, connection: Method) {
  const found = (
    await c.query<{ form: OpenForm | null; token: string | null }>(
      `SELECT ${openForm} AS form,(SELECT s.token FROM commerce_attempts t
         JOIN commerce_purchase_acceptances s ON s.id=t.acceptance_id
         WHERE t.order_id=o.id AND t.connection=$2 AND t.payment_url IS NOT NULL
           AND commerce_needs_recheck(t.status,t.recheck_order) ORDER BY t.created_at DESC LIMIT 1) AS token
       FROM commerce_orders o WHERE o.id=$1`,
      [order, connection],
    )
  ).rows[0];
  return found?.form?.connection === connection
    ? { ...found.form, token: found.token }
    : undefined;
}
export async function startAttempt(
  order: string,
  account: string,
  connection: Method,
  checkCourses: CheckCourses,
  consent?: RenewalConsent,
  purchaseAcceptance?: string,
  lifetimePurchase = false,
  expectedContact?: string,
  agreement?: ClubAgreement,
  /** Return to the open bank form by what was accepted for it, never to a new one. */
  resume = false,
  /** The buyer has seen that this payment starts no automatic charges. */
  payOnce = false,
) {
  return transaction(async (c) => {
    const o = (
      await c.query<CheckoutOrder & Edition>(
        `SELECT o.*,e.edition,e.terms FROM commerce_orders o ${editionJoin("o.offer_id")} WHERE o.id=$1 AND account_id=$2 FOR UPDATE OF o`,
        [order, account],
      )
    ).rows[0];
    if (!o) return null;
    if (await concealedOrder(c, account, order))
      return { enrollmentChanged: true } as const;
    const form = resume ? await acceptedForm(c, order, connection) : undefined;
    if (resume) {
      if (!form) return { termsChanged: true } as const;
      purchaseAcceptance = form.token ?? undefined;
    }
    if (
      expectedContact !== undefined &&
      expectedContact !== receiptDestination(o)
    )
      return { receiptChanged: true } as const;
    const checkout = await checkoutAccess(
      c,
      o,
      lifetimePurchase,
      checkCourses,
      true,
    );
    if (checkout === "owned") return { existingAccess: true } as const;
    if (checkout === "linkClosed") return { enrollmentChanged: true } as const;
    if (checkout !== "pay") return null;
    if (
      (
        await c.query("SELECT FROM commerce_purchases WHERE order_id=$1", [
          order,
        ])
      ).rowCount
    )
      return null;
    if (
      (
        await c.query(
          "SELECT FROM commerce_club_renewals r JOIN commerce_attempts a ON a.id=r.attempt_id WHERE a.order_id=$1",
          [order],
        )
      ).rowCount
    )
      return null;
    const course = o.parts.some((p) => p.kind === "course");
    const quote = course
      ? quotePurchase(o.offer_id, o, o.edition, o.terms)
      : undefined;
    if (!course && purchaseAcceptance !== undefined) return null;
    const recurring = recurringClub(o.parts);
    if (!enabledMethods(o.parts, o.amount).includes(connection)) return null;
    const club = o.parts.find((p) => p.kind === "club");
    const schedule = club ? renewalSchedule(club, o.amount) : undefined;
    const term = club
      ? await clubTerm(c, account, club.months ?? undefined)
      : null;
    // A purchase with a course has taken this lock in checkoutAccess. It never holds the club.
    if (club && !o.restore_parent) await lockPlaces(c, o.offer_id);
    if (club && term && !(await admitOrder(c, o, term, club)))
      return { enrollmentChanged: true } as const;
    if (form && club && term) {
      const way = continuation(
        form,
        await applicable(c, club, o.restore_parent),
        term.next_date,
      );
      if (!way || (way === "once" && !payOnce))
        return { termsChanged: true } as const;
    } else if (recurring && club && schedule && term) {
      if (
        !consent ||
        (consent.mode === "monthly-card"
          ? club.months !== 1 || !!club.discount
          : consent.offer !== o.offer_id)
      )
        return null;
      if (
        consent.amount !== schedule.amount ||
        consent.nextDate !== term.next_date
      )
        return { termsChanged: true } as const;
    } else if (consent) return null;
    const attempts = (
      await c.query<Attempt>(
        "SELECT * FROM commerce_attempts WHERE order_id=$1 AND commerce_needs_recheck(status,recheck_order) ORDER BY created_at DESC",
        [order],
      )
    ).rows;
    if (
      attempts.some((a) => a.recheck_order || blockingStates.includes(a.status))
    )
      return null;
    const previous = attempts.find(
      (a) => a.connection === connection && a.payment_url,
    );
    // The bank may have closed the form while this request waited for its locks.
    if (resume && !previous) return { termsChanged: true } as const;
    if (
      term &&
      club &&
      clubPaymentBlock(
        term,
        club,
        await renewalBlock(c, account),
        previous ? order : undefined,
      )
    )
      return null;
    if (!previous && club?.months === null && attempts.length) return null;
    if (
      club &&
      !previous &&
      connection === "prodamus" &&
      (await pendingClubForms(c, account)).length
    )
      return null;
    if (
      !previous &&
      !canResume(
        connection,
        attempts.map((a) => a.connection),
        course,
      )
    )
      return null;
    // The agreement names the refusals it follows, so none may slip in before it is written.
    if (recurring && !previous && !(await tryRefusals(c)))
      return { termsChanged: true } as const;
    if (club && term) {
      // The form answers for itself: what was accepted for it has been compared above.
      if (
        !form &&
        !(await validateAgreement(c, o, term, agreement, previous?.id))
      )
        return { termsChanged: true } as const;
    } else if (agreement) return null;
    if (previous && course && !previous.acceptance_id) return null;
    if (
      previous &&
      course &&
      !(
        await c.query(
          "SELECT FROM commerce_purchase_acceptances s JOIN commerce_attempts a ON a.acceptance_id=s.id WHERE a.id=$1 AND s.token=$2",
          [previous.id, purchaseAcceptance ?? null],
        )
      ).rowCount
    )
      return { termsChanged: true } as const;
    const { amount, email, receipt_contact, title } = o;
    const sale: FiscalOrder = { amount, email, receipt_contact, title };
    if (previous?.terminal && previous.terminal !== terminalFor(connection))
      return null;
    if (previous && payOnce) await endUnpaidRenewal(c, previous.id);
    if (previous) return { attempt: { ...previous, ...sale }, fresh: false };
    if (course && (!quote || quote.token !== purchaseAcceptance))
      return { termsChanged: true } as const;
    if (attempts.length && o.parts.some((part) => part.kind === "course"))
      return null;
    const a = (
      await c.query<Attempt>(
        "INSERT INTO commerce_attempts(order_id,connection,method,terminal,receipt_contact,binding_customer) VALUES($1,$2,$3,$4,$5,CASE WHEN $3='card-parent' THEN gen_random_uuid() END) RETURNING *",
        [
          order,
          connection,
          recurring
            ? "card-parent"
            : connection === "tbank"
              ? "card"
              : connection === "prodamus"
                ? "foreign-card"
                : "test-once",
          terminalFor(connection) ?? null,
          receiptDestination(sale),
        ],
      )
    ).rows[0]!;
    if (quote) {
      const snapshot = {
        offer: o.offer_id,
        account,
        title: o.title,
        amount: o.amount,
        currency: o.currency,
        parts: o.parts,
        quote,
      };
      await c.query(
        `INSERT INTO commerce_purchase_acceptances(order_id,token,snapshot) VALUES($1,$2,$3)
        ON CONFLICT (order_id,token) DO NOTHING`,
        [order, quote.token, JSON.stringify(snapshot)],
      );
      await c.query(
        `UPDATE commerce_attempts SET acceptance_id=(SELECT id FROM commerce_purchase_acceptances WHERE order_id=$1 AND token=$2)
        WHERE id=$3`,
        [order, quote.token, a.id],
      );
    }
    if (agreement) await recordAgreement(c, agreement, a.id, consent);
    if (recurring && consent && club && schedule)
      await c.query(
        "INSERT INTO commerce_club_consents(parent_attempt,account_id,terminal,amount,agreed_date,mode,months,regular_amount,discounted_remaining) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
        [
          a.id,
          account,
          process.env.TBANK_TERMINAL,
          consent.amount,
          consent.nextDate,
          consent.mode,
          club.months,
          club.discount?.regularAmount,
          schedule.remaining,
        ],
      );
    return {
      attempt: { ...a, ...sale },
      fresh: true,
    };
  });
}
export async function initializeCheckout(
  attempt: Attempt,
  init: () => Promise<{ external: string | null; url: string }>,
  checkCourses: CheckCourses,
  lifetimePurchase = false,
) {
  return transaction(async (c) => {
    const order = (
      await c.query<CheckoutOrder>(
        "SELECT * FROM commerce_orders WHERE id=$1 FOR UPDATE",
        [attempt.order_id],
      )
    ).rows[0];
    const ready = await c.query(
      "SELECT FROM commerce_attempts WHERE id=$1 AND status='unknown' AND external_id IS NULL FOR UPDATE",
      [attempt.id],
    );
    if (!ready.rowCount || !order) return;
    const checkout = await checkoutAccess(
      c,
      order,
      lifetimePurchase,
      checkCourses,
    );
    const club = order.parts.find((part) => part.kind === "club");
    if (club) {
      const term = await clubTerm(
        c,
        order.account_id,
        club.months ?? undefined,
      );
      if (
        (await waitingForClubIssue(c, order.account_id)) ||
        !(await admitOrder(c, order, term, club))
      ) {
        await failUnsent(c, attempt.id);
        return { enrollmentChanged: true } as const;
      }
      const proof = await acceptedProof(c, attempt.id);
      if (!(await validateAgreement(c, order, term, proof, attempt.id))) {
        await failUnsent(c, attempt.id);
        return { termsChanged: true } as const;
      }
    }
    if (
      checkout !== "pay" ||
      (
        await c.query("SELECT FROM commerce_purchases WHERE order_id=$1", [
          order.id,
        ])
      ).rowCount
    ) {
      await failUnsent(c, attempt.id);
      if (checkout === "linkClosed")
        return { enrollmentChanged: true } as const;
      return checkout === "owned"
        ? ({ existingAccess: true } as const)
        : undefined;
    }
    const result = await init().catch((error: unknown) => {
      // Creating a link does not charge a customer. We have not released any URL.
      if (attempt.connection !== "prodamus") throw error;
      return null;
    });
    if (!result) {
      await failUnsent(c, attempt.id);
      return;
    }
    if (result.external === null) {
      if (attempt.connection !== "prodamus")
        throw new Error("Missing bank reference");
      await c.query(
        "UPDATE commerce_attempts SET status='pending',payment_url=$2,checked_at=now() WHERE id=$1",
        [attempt.id, result.url],
      );
      return { url: result.url };
    }
    if (
      await recordPayment(
        c,
        attempt.connection,
        {
          id: attempt.id,
          external: result.external,
          amount: attempt.amount,
          status: "pending",
        },
        { url: result.url },
      )
    )
      return { url: result.url };
    return undefined;
  }, checkouts);
}
interface Recording {
  url?: string;
  additionalConfirmed?: boolean;
  adoptReference?: boolean;
}
export async function record(
  connection: Method,
  event: Result,
  options: Recording & { observedRefund?: boolean } = {},
) {
  return transaction(async (c) => {
    const accepted = await recordPayment(c, connection, event, options);
    if (accepted && options.observedRefund && event.status !== "refunded")
      await recordPayment(
        c,
        connection,
        { ...event, status: "refunded" },
        options,
      );
    return accepted;
  });
}

export async function recordReconciliation(
  attempt: Attempt,
  states: Result[],
  retry: boolean,
  unavailable: string[] = [],
) {
  return transaction(async (c) => {
    await c.query("SELECT FROM commerce_orders WHERE id=$1 FOR UPDATE", [
      attempt.order_id,
    ]);
    const current = (
      await c.query<Attempt>(
        "SELECT * FROM commerce_attempts WHERE id=$1 FOR UPDATE",
        [attempt.id],
      )
    ).rows[0];
    if (!current) return;
    const checked = states.map((s) => s.external);
    const discovered = [
      ...new Set([
        ...(current.discovered ?? []),
        ...(current.external_id ? [current.external_id] : []),
        ...checked,
        ...unavailable,
      ]),
    ];
    const stale =
      current.external_id !== attempt.external_id ||
      current.status !== attempt.status;
    await c.query("UPDATE commerce_attempts SET discovered=$2 WHERE id=$1", [
      attempt.id,
      discovered,
    ]);
    retry ||= discovered.some((id) => !checked.includes(id));
    retry ||= stale;
    const open = states.some(
      (s) => s.status === "authorized" || s.status === "pending",
    );
    const unresolved = retry || open;
    const paid = states.some((s) => s.status === "paid");
    for (const state of states) {
      if (stale && state.status !== "paid" && state.status !== "refunded")
        continue;
      if (
        (attempt.method === "card-renewal" ||
          attempt.method === "card-parent") &&
        state.status === "failed" &&
        (unresolved ||
          paid ||
          (attempt.external_id !== null &&
            state.external !== attempt.external_id))
      )
        continue;
      if (
        state.id !== attempt.id ||
        !(await recordPayment(c, attempt.connection, state, {
          additionalConfirmed: true,
          adoptReference:
            !stale &&
            (state.external === current.external_id ||
              (!current.external_id && !retry && states.length === 1)),
        }))
      )
        retry = true;
    }

    if (!retry && !open && states.length) {
      const facts = (
        await c.query<{ paid: boolean; refunded: boolean }>(
          `
        SELECT EXISTS(SELECT FROM commerce_payments p WHERE p.attempt_id=$1 AND NOT EXISTS
          (SELECT FROM commerce_refunds f WHERE (f.connection,f.external_id)=(p.connection,p.external_id) AND f.status='confirmed')) AS paid,
          EXISTS(SELECT FROM commerce_refunds WHERE attempt_id=$1 AND status='confirmed') AS refunded`,
          [attempt.id],
        )
      ).rows[0]!;
      const outcome = facts.paid
        ? "paid"
        : facts.refunded
          ? "refunded"
          : "failed";
      await c.query("UPDATE commerce_attempts SET status=$2 WHERE id=$1", [
        attempt.id,
        outcome,
      ]);
      if (attempt.method === "card-parent" && outcome !== "paid") {
        await c.query(
          "UPDATE commerce_club_consents SET state=$2,stopped_at=now() WHERE parent_attempt=$1 AND state='pending'",
          [attempt.id, outcome === "refunded" ? "refunded" : "declined"],
        );
      }
      if (attempt.method === "card-renewal") {
        const closed = await c.query<{ parent_attempt: string }>(
          `UPDATE commerce_club_renewals SET stage='closed' WHERE attempt_id=$1
            AND (stage IN ('charging','initializing','created') OR (stage='deferred' AND $2='paid')) RETURNING parent_attempt`,
          [attempt.id, outcome],
        );
        if (closed.rows[0] && outcome !== "paid") {
          await c.query(
            "UPDATE commerce_club_consents SET state=$2,stopped_at=now() WHERE parent_attempt=$1 AND state='active'",
            [
              closed.rows[0].parent_attempt,
              outcome === "refunded" ? "refunded" : "declined",
            ],
          );
        }
      }
    }
    const prepared =
      attempt.method === "card-renewal" &&
      !paid &&
      states.some(
        (s) => s.external === current.external_id && s.status === "pending",
      ) &&
      states.every(
        (s) =>
          s.external === current.external_id ||
          s.status === "failed" ||
          s.status === "refunded",
      );
    await c.query(
      "UPDATE commerce_attempts SET recheck_order=$2,status=CASE WHEN status NOT IN ('paid','refunded') AND $2 AND NOT $3 THEN 'unknown' ELSE status END WHERE id=$1",
      [attempt.id, retry || (states.length > 1 && open && !prepared), stale],
    );
  });
}

// A bank observation includes the complete CheckOrder/GetState sequence and
// committing its consequences. Keep its lock independent of business rows.
const observations = guarded(
  new Pool({ ...poolSettings(3), connectionTimeoutMillis: 15000 }),
);
export async function tryBankLock(client: PoolClient, id: string) {
  return (
    await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_xact_lock(hashtextextended($1,42)) AS locked",
      [id],
    )
  ).rows[0]!.locked;
}
export async function observeAttempt<T>(
  id: string,
  work: (a: Attempt) => Promise<T>,
  waitForObservation = false,
) {
  const client = await observations.connect();
  try {
    await client.query("BEGIN");
    if (waitForObservation)
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,42))",
        [id],
      );
    if (waitForObservation || (await tryBankLock(client, id))) {
      const a = (
        await db.query<Attempt>(
          `SELECT a.*,o.amount,EXISTS(SELECT FROM commerce_club_consents s WHERE s.parent_attempt=a.id
          AND s.state='pending' AND s.rebill_id IS NULL AND s.terminal=a.terminal AND NOT s.checkout_aborted) AS needs_binding
          FROM commerce_attempts a JOIN commerce_orders o ON o.id=a.order_id WHERE a.id=$1`,
          [id],
        )
      ).rows[0];
      if (a) return await work(a);
    }
    return undefined;
  } finally {
    try {
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
  }
}
export async function rememberReferences(id: string, refs: string[]) {
  await db.query(
    "UPDATE commerce_attempts SET discovered=ARRAY(SELECT DISTINCT unnest(discovered || $2::text[])),recheck_order=true WHERE id=$1 AND NOT discovered @> $2::text[]",
    [id, refs],
  );
}

// Register a signed notice before the first remote verification. Its
// reference must belong to this local order and terminal before it can fence Init.
export async function registerNotice(
  a: Attempt,
  connection: Method,
  event: Result | Review,
) {
  const { external, status } = event;
  if (
    a.connection !== connection ||
    (a.terminal && a.terminal !== terminalFor(connection)) ||
    !matchesAmount(connection, a.amount, event)
  )
    return;
  return transaction(async (c) => {
    const current = (
      await c.query<Attempt>(
        "SELECT * FROM commerce_attempts WHERE id=$1 FOR NO KEY UPDATE",
        [a.id],
      )
    ).rows[0];
    if (!current) return undefined;
    if (
      connection === "prodamus" &&
      (current.method !== "foreign-card" ||
        !current.payment_url ||
        status !== "paid")
    )
      return undefined;
    const supplemental = current.external_id
      ? current.external_id !== external
      : current.discovered?.some((id) => id !== external);
    if (supplemental && connection !== "tbank") return undefined;
    if (!(await availableReference(c, connection, external, a.id)))
      return undefined;
    const returned =
      !!current.close_requested_at &&
      !!(
        await c.query(
          "SELECT FROM commerce_refunds WHERE connection=$1 AND external_id=$2 AND attempt_id=$3 AND status='confirmed'",
          [connection, external, a.id],
        )
      ).rowCount;
    // The money of a closed form is back. What the bank said about it earlier changes nothing.
    if (returned && status !== "refunded") return "original";
    if (
      (connection !== "prodamus" && external !== current.external_id) ||
      (connection === "tbank" &&
        (status === "review" ||
          (current.close_requested_at &&
            status !== "refunded" &&
            status !== "failed") ||
          // The bank reports the form that it has already told us to be closed.
          (status === "failed" &&
            !(current.status === "failed" && current.close_requested_at))))
    )
      await c.query(
        "UPDATE commerce_attempts SET discovered=ARRAY(SELECT DISTINCT unnest(discovered || ARRAY[$2::text])),recheck_order=true,checked_at='epoch' WHERE id=$1",
        [a.id, external],
      );
    if (!supplemental) return "original";
    const known = await c.query(
      `SELECT FROM commerce_payments WHERE connection=$1 AND external_id=$2 AND attempt_id=$3
      UNION ALL SELECT FROM commerce_refunds WHERE connection=$1 AND external_id=$2 AND attempt_id=$3 AND status='confirmed'`,
      [connection, external, a.id],
    );
    return known.rowCount ? "verified" : "check";
  });
}

export async function availableReference(
  c: PoolClient,
  connection: Method,
  external: string,
  aid: string,
) {
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,41))", [
    JSON.stringify([connection, external]),
  ]);
  const occupied = await c.query(
    "SELECT FROM commerce_attempts WHERE connection=$1 AND external_id=$2 AND id<>$3 UNION ALL SELECT FROM commerce_payments WHERE connection=$1 AND external_id=$2 AND attempt_id<>$3 UNION ALL SELECT FROM commerce_refunds WHERE connection=$1 AND external_id=$2 AND attempt_id<>$3",
    [connection, external, aid],
  );
  return !occupied.rowCount;
}

async function recordPayment(
  c: PoolClient,
  connection: Method,
  event: Result,
  { url, additionalConfirmed = false, adoptReference = true }: Recording = {},
) {
  const { id: aid, external, status, rebill, card } = event;
  const { expired = false, declined = false } = event;
  const a = (
    await c.query<
      Attempt & { account_id: string; offer_id: string; parts: Part[] }
    >(
      `SELECT a.*,o.amount,o.account_id,o.offer_id,o.parts FROM commerce_attempts a JOIN commerce_orders o ON o.id=a.order_id WHERE a.id=$1 AND a.connection=$2 FOR UPDATE OF o,a`,
      [aid, connection],
    )
  ).rows[0];
  if (
    !a ||
    (a.terminal && a.terminal !== terminalFor(connection)) ||
    !matchesAmount(connection, a.amount, event)
  )
    return false;
  if (
    a.external_id !== null &&
    a.external_id !== external &&
    !additionalConfirmed
  ) {
    if (
      status !== "refunded" ||
      !(
        await c.query(
          "SELECT FROM commerce_payments WHERE connection=$1 AND external_id=$2 AND attempt_id=$3",
          [connection, external, aid],
        )
      ).rowCount
    )
      return false;
  }
  if (!(await availableReference(c, connection, external, aid))) return false;
  const primary =
    adoptReference &&
    (a.external_id === external ||
      (!a.external_id && (a.discovered ?? []).every((id) => id === external)));
  if (status === "paid" || status === "refunded")
    await lockPurchaseChange(c, a.account_id, a.offer_id, a.order_id);
  await c.query(
    `UPDATE commerce_attempts SET recheck_order=recheck_order OR (method='card-renewal' AND $3 IN ('paid','refunded','failed')) OR (connection='tbank' AND status<>$3 AND $3 IN ('paid','refunded')), external_id=coalesce(external_id,CASE WHEN $5 THEN $2::text END), discovered=ARRAY(SELECT DISTINCT unnest(discovered || ARRAY[$2::text])), status=CASE WHEN NOT $5 OR status='paid' THEN status WHEN $3='pending' AND (status='failed' OR (status='authorized' AND NOT $7)) THEN status ELSE $3 END, payment_url=coalesce(CASE WHEN $5 THEN $4::text END,payment_url),expired=CASE WHEN $5 AND $3='failed' THEN $6 ELSE expired END,checked_at=now() WHERE id=$1`,
    [aid, external, status, url ?? null, primary, expired, declined],
  );
  const club = a.parts.find((p) => p.kind === "club");
  if (club) await clubTerm(c, a.account_id);
  if (
    primary &&
    (rebill || card) &&
    a.method === "card-parent" &&
    (!a.external_id || a.external_id === external) &&
    (status === "paid" || status === "authorized")
  )
    await attachBinding(c, aid, external, rebill, card);
  if (status === "paid") {
    const fact = await c.query(
      "INSERT INTO commerce_payments(connection,external_id,attempt_id,amount) VALUES($1,$2,$3,$4) ON CONFLICT(connection,external_id) DO UPDATE SET amount=excluded.amount WHERE commerce_payments.attempt_id=excluded.attempt_id RETURNING attempt_id",
      [connection, external, aid, a.amount],
    );
    if (!fact.rowCount) throw Error("Conflicting bank reference");
    await c.query(
      "INSERT INTO commerce_purchases(order_id,mail_state,paid_attempt) SELECT id,CASE WHEN email IS NULL THEN 'skipped' ELSE 'pending' END,$2 FROM commerce_orders WHERE id=$1 ON CONFLICT DO NOTHING",
      [a.order_id, aid],
    );
    await c.query(
      "INSERT INTO commerce_receipts(connection,external_id,attempt_id,kind,status) VALUES($1,$2,$3,'payment','pending') ON CONFLICT DO NOTHING",
      [connection, external, aid],
    );
    await updatePurchaseRevocation(c, a.order_id);
    if (club) {
      const purchase = (
        await c.query<{
          paid: string;
          issued: boolean;
          revoked_at: Date | null;
        }>(
          "SELECT paid_at::text AS paid,issued,revoked_at FROM commerce_purchases WHERE order_id=$1",
          [a.order_id],
        )
      ).rows[0]!;
      if (!purchase.revoked_at && !purchase.issued) {
        if (groupsAvailable(a.parts)) await issuePurchase(c, a, purchase.paid);
        else await postponeIssue(c, a.order_id);
      }
    }
  }
  if (club && (status === "paid" || (status === "authorized" && rebill)))
    await activateParent(c, a, external);
  if (status === "refunded") {
    await c.query(
      `INSERT INTO commerce_refunds(connection,external_id,attempt_id,status,confirmed_at,requested_at)
 SELECT $1,$2,$3,'confirmed',now(),CASE WHEN close_requested_at>now()-interval '1 day' THEN close_requested_at END FROM commerce_attempts WHERE id=$3
 ON CONFLICT(connection,external_id) DO UPDATE SET status='confirmed',confirmed_at=now(),requested_at=coalesce(commerce_refunds.requested_at,excluded.requested_at)
 WHERE commerce_refunds.status<>'confirmed'`,
      [connection, external, aid],
    );
    await c.query(
      "INSERT INTO commerce_receipts(connection,external_id,attempt_id,kind,status) VALUES($1,$2,$3,'refund','pending') ON CONFLICT DO NOTHING",
      [connection, external, aid],
    );
    await updatePurchaseRevocation(c, a.order_id);
  }
  return true;
}

async function updatePurchaseRevocation(client: PoolClient, order: string) {
  // The order lock serializes money facts, and this update takes the same purchase lock as issuance.
  const { rows } = await client.query<{ revoked: boolean }>(
    `WITH state AS (
 SELECT NOT EXISTS (
  SELECT FROM commerce_payments m JOIN commerce_attempts a ON a.id=m.attempt_id
  LEFT JOIN commerce_refunds r ON r.connection=m.connection AND r.external_id=m.external_id AND r.status='confirmed' AND r.requested_at IS NOT NULL
  WHERE a.order_id=$1 AND r.connection IS NULL
 ) AS revoked
)
 UPDATE commerce_purchases p SET revoked_at=CASE WHEN state.revoked THEN now() ELSE NULL END
 FROM state WHERE p.order_id=$1 AND (p.revoked_at IS NOT NULL)<>state.revoked
 RETURNING state.revoked`,
    [order],
  );
  const result = rows[0];
  if (result) {
    await setPurchaseRevocation(client, order, result.revoked);
    if (result.revoked)
      await client.query(
        `UPDATE commerce_club_consents SET state='refunded',stopped_at=now()
      WHERE state IN ('active','pending') AND (parent_attempt IN(SELECT id FROM commerce_attempts WHERE order_id=$1)
      OR parent_attempt IN (SELECT r.parent_attempt FROM commerce_club_renewals r JOIN commerce_attempts a ON a.id=r.attempt_id WHERE a.order_id=$1))`,
        [order],
      );
    const club = (
      await client.query<{ account_id: string }>(
        `SELECT account_id FROM commerce_orders WHERE id=$1 AND parts @> '[{"kind":"club"}]'::jsonb`,
        [order],
      )
    ).rows[0];
    if (club) await refreshClubSchedule(client, club.account_id);
  }
}

export async function recordReceipt(
  aid: string,
  connection: Method,
  external: string,
  amount: number,
  receipt: Receipt,
) {
  const key = [connection, external, receipt.kind];
  return transaction(async (client) => {
    const accepted = await client.query(
      `INSERT INTO commerce_receipts(connection,external_id,attempt_id,kind,status,receipt_id,receipt_url)
 SELECT $2,$3,a.id,$5,$6,$7,$8 FROM commerce_attempts a JOIN commerce_orders o ON o.id=a.order_id
 LEFT JOIN commerce_payments m ON m.connection=$2 AND m.external_id=$3
 WHERE a.id=$1 AND a.connection=$2 AND o.amount=$4
 AND (m.attempt_id=a.id OR (m.attempt_id IS NULL AND (a.external_id=$3 OR a.external_id IS NULL)))
 AND NOT EXISTS(SELECT FROM commerce_attempts WHERE connection=$2 AND external_id=$3 AND id<>$1)
 ON CONFLICT(connection,external_id,kind) DO UPDATE SET
   status=CASE WHEN commerce_receipts.status='issued' THEN 'issued' ELSE excluded.status END,
   receipt_id=coalesce(commerce_receipts.receipt_id,excluded.receipt_id),
   receipt_url=CASE WHEN commerce_receipts.receipt_id IS NULL OR commerce_receipts.receipt_id=excluded.receipt_id THEN coalesce(commerce_receipts.receipt_url,excluded.receipt_url) ELSE commerce_receipts.receipt_url END,
   updated_at=CASE WHEN commerce_receipts.status='issued' THEN commerce_receipts.updated_at ELSE now() END
 WHERE commerce_receipts.attempt_id=excluded.attempt_id`,
      [
        aid,
        connection,
        external,
        amount,
        receipt.kind,
        receipt.status,
        receipt.id,
        receipt.url,
      ],
    );
    if (!accepted.rowCount) return false;
    // The parent upsert serializes document matching for one payment and receipt kind.
    if (!receipt.id) {
      if (receipt.url) {
        await client.query(
          `UPDATE commerce_receipt_documents SET status=CASE WHEN status='issued' THEN status ELSE $5 END,updated_at=now()
          WHERE (connection,external_id,kind,receipt_url)=($1,$2,$3,$4)
          AND 1=(SELECT count(*) FROM commerce_receipt_documents WHERE (connection,external_id,kind,receipt_url)=($1,$2,$3,$4))`,
          [...key, receipt.url, receipt.status],
        );
        await client.query(
          `INSERT INTO commerce_receipt_links(connection,external_id,kind,receipt_url,status)
        SELECT $1,$2,$3,$4,$5 WHERE 1<>(SELECT count(*) FROM commerce_receipt_documents
          WHERE (connection,external_id,kind,receipt_url)=($1,$2,$3,$4))
        ON CONFLICT(connection,external_id,kind,receipt_url) DO UPDATE SET status=CASE WHEN commerce_receipt_links.status='issued' THEN 'issued' ELSE excluded.status END`,
          [...key, receipt.url, receipt.status],
        );
      }
      return true;
    }
    const saved = await client.query<{ receipt_url: string | null }>(
      `INSERT INTO commerce_receipt_documents(connection,external_id,kind,receipt_id,receipt_url,status)
      VALUES($1,$2,$3,$4,$5,CASE WHEN EXISTS(SELECT FROM commerce_receipt_links WHERE (connection,external_id,kind,receipt_url)=($1,$2,$3,$5) AND status='issued') THEN 'issued' ELSE $6 END) ON CONFLICT(connection,external_id,kind,receipt_id) DO UPDATE SET
      receipt_url=coalesce(excluded.receipt_url,commerce_receipt_documents.receipt_url),
      status=CASE WHEN commerce_receipt_documents.status='issued' THEN 'issued' ELSE excluded.status END,updated_at=now() RETURNING receipt_url`,
      [...key, receipt.id, receipt.url, receipt.status],
    );
    if (saved.rows[0]?.receipt_url)
      await client.query(
        "DELETE FROM commerce_receipt_links WHERE (connection,external_id,kind,receipt_url)=($1,$2,$3,$4) AND 1=(SELECT count(*) FROM commerce_receipt_documents WHERE (connection,external_id,kind,receipt_url)=($1,$2,$3,$4))",
        [...key, saved.rows[0].receipt_url],
      );
    return true;
  });
}

export async function markUnavailableReceipts() {
  await db.query(
    "UPDATE commerce_pending_receipts SET status='unavailable',updated_at=now() WHERE due_at<now()",
  );
}

export type RefundStatus = "pending" | "confirmed" | "failed";

export interface RefundPayment {
  terminal: string | null;
  connection: Method;
  external_id: string;
  attempt_id: string;
  amount: number;
}

export interface RefundRequest extends RefundPayment, FiscalOrder {
  request_id: string;
}

export async function startRefund(connection: Method, external: string) {
  return transaction(async (client) => {
    const payment = (
      await client.query<
        Omit<RefundRequest, "request_id"> & {
          order_id: string;
          account_id: string;
          offer_id: string;
        }
      >(
        `SELECT m.connection,m.external_id,m.attempt_id,m.amount,a.terminal,o.email,a.receipt_contact,o.title,o.id AS order_id,o.account_id,o.offer_id
 FROM commerce_payments m JOIN commerce_attempts a ON a.id=m.attempt_id JOIN commerce_orders o ON o.id=a.order_id
 WHERE m.connection=$1 AND m.external_id=$2 FOR UPDATE OF o`,
        [connection, external],
      )
    ).rows[0];
    if (!payment) return null;
    await lockPurchaseChange(
      client,
      payment.account_id,
      payment.offer_id,
      payment.order_id,
    );
    const started = await client.query<{
      status: RefundStatus;
      request_id: string;
    }>(
      `INSERT INTO commerce_refunds(connection,external_id,attempt_id,status,requested_at)
 VALUES($1,$2,$3,'pending',now())
 ON CONFLICT(connection,external_id) DO UPDATE SET requested_at=now()
 WHERE commerce_refunds.requested_at IS NULL
 RETURNING status, request_id`,
      [connection, external, payment.attempt_id],
    );
    const current = started.rows[0];
    if (current) {
      if (current.status === "confirmed")
        await updatePurchaseRevocation(client, payment.order_id);
      return {
        status: current.status,
        payment:
          current.status === "pending"
            ? { ...payment, request_id: current.request_id }
            : null,
      };
    }
    const { rows } = await client.query<{ status: RefundStatus }>(
      "SELECT status FROM commerce_refunds WHERE connection=$1 AND external_id=$2",
      [connection, external],
    );
    return { status: rows[0]!.status, payment: null };
  });
}

export async function failRefund(connection: Method, external: string) {
  return (
    await db.query<{ status: RefundStatus }>(
      `UPDATE commerce_refunds SET status=CASE WHEN status='pending' THEN 'failed' ELSE status END
 WHERE connection=$1 AND external_id=$2 RETURNING status`,
      [connection, external],
    )
  ).rows[0]!.status;
}

export async function nextRefundRecheck() {
  return (
    await db.query<RefundRequest>(
      `WITH chosen AS (
 SELECT connection,external_id FROM commerce_refunds WHERE status='pending' AND checked_at<now()-interval '15 seconds'
 ORDER BY checked_at LIMIT 1 FOR UPDATE SKIP LOCKED
)
 UPDATE commerce_refunds r SET checked_at=now() FROM chosen, commerce_payments m
 JOIN commerce_attempts a ON a.id=m.attempt_id JOIN commerce_orders o ON o.id=a.order_id
 WHERE (r.connection,r.external_id)=(chosen.connection,chosen.external_id)
   AND (m.connection,m.external_id)=(r.connection,r.external_id)
 RETURNING m.connection,m.external_id,m.attempt_id,m.amount,a.terminal,o.email,a.receipt_contact,o.title,r.request_id`,
    )
  ).rows[0];
}
export async function nextRecheck(queue: "active" | "history") {
  const due =
    queue === "active"
      ? `(connection<>'prodamus' OR status='unknown' OR ${payformOlder("commerce_attempts", payformSettledHours)}) AND commerce_needs_recheck(status,recheck_order) AND checked_at<now()-interval '15 seconds'`
      : `connection='tbank' AND NOT commerce_needs_recheck(status,recheck_order)
        AND (status IN ('paid','refunded') OR EXISTS(SELECT FROM commerce_payments WHERE attempt_id=commerce_attempts.id)
          OR EXISTS(SELECT FROM commerce_refunds WHERE attempt_id=commerce_attempts.id AND status='confirmed'))
        AND (checked_at<now()-interval '6 hours' OR (
          status='paid' AND binding_customer IS NOT NULL AND checked_at<now()-interval '1 minute'
          AND EXISTS (SELECT FROM commerce_club_consents s JOIN commerce_payments m ON m.attempt_id=s.parent_attempt
            WHERE s.parent_attempt=commerce_attempts.id AND s.state='pending' AND s.rebill_id IS NULL
              AND m.confirmed_at>now()-interval '15 minutes')))`;
  return (
    await db.query<Attempt>(`WITH chosen AS (SELECT id FROM commerce_attempts WHERE ${due} ORDER BY checked_at,id LIMIT 1 FOR UPDATE SKIP LOCKED)
    UPDATE commerce_attempts a SET checked_at=now() FROM chosen,commerce_orders o WHERE a.id=chosen.id AND o.id=a.order_id RETURNING a.*,o.amount`)
  ).rows[0];
}
async function postponeIssue(c: PoolClient, order: string) {
  await c.query(
    "UPDATE commerce_purchases SET issue_after=clock_timestamp()+interval '1 minute' WHERE order_id=$1",
    [order],
  );
}
async function issuePurchase(
  c: PoolClient,
  sale: Parameters<typeof schedulePurchase>[1],
  paid: string,
) {
  const club = sale.parts.some((p) => p.kind === "club");
  // An automatic charge is due at the very end of the paid period, so its
  // confirmation comes just after the membership has lapsed.
  const renewed =
    club &&
    (sale.method === "card-renewal" ||
      (await clubRights(sale.account_id, c)).active);
  await grantPurchase(sale.order_id, sale.account_id, paid, sale.parts, c);
  await c.query("UPDATE commerce_purchases SET issued=true WHERE order_id=$1", [
    sale.order_id,
  ]);
  if (club) {
    await endPlace(c, sale.account_id, "bought");
    await schedulePurchase(c, sale);
    await c.query(
      `INSERT INTO commerce_club_welcomes(order_id,renewed,remind_after)
       VALUES($1,$2,CASE WHEN NOT $2 THEN now()+interval '1 day' END) ON CONFLICT DO NOTHING`,
      [sale.order_id, renewed],
    );
  }
}
export async function issueNext(checkCourses: CheckCourses) {
  return transaction(async (c) => {
    const o = (
      await c.query<
        Order & {
          paid_at: string;
          paid_attempt: string | null;
          method: string | null;
          external_id: string | null;
        }
      >(
        `SELECT o.*,p.paid_at::text AS paid_at,p.paid_attempt,a.method,a.external_id
        FROM commerce_purchases p JOIN commerce_orders o ON o.id=p.order_id
        LEFT JOIN commerce_attempts a ON a.id=p.paid_attempt
        WHERE NOT p.issued AND p.revoked_at IS NULL AND p.issue_after<=now()
        ORDER BY p.paid_at LIMIT 1 FOR UPDATE OF o,p SKIP LOCKED`,
      )
    ).rows[0];
    if (!o) return;
    if (!(await coursesIfDeliverable(c, o, checkCourses)))
      return postponeIssue(c, o.id);
    const sale = {
      ...o,
      id: o.paid_attempt ?? "",
      order_id: o.id,
      method: o.method ?? "",
    };
    await issuePurchase(c, sale, o.paid_at);
    if (o.external_id) await activateParent(c, sale, o.external_id);
  });
}
const pendingMail = `FROM commerce_purchases p JOIN commerce_orders o ON o.id=p.order_id
  WHERE o.email IS NOT NULL AND p.issued AND p.revoked_at IS NULL
  AND p.mail_state='pending' AND p.mail_after<=now()`;
export async function mailNext(
  send: (order: {
    id: string;
    title: string;
    email: string;
    club: { renewed: boolean; term: ClubTermView; linked: boolean } | null;
  }) => Promise<void>,
) {
  const candidate = (
    await db.query<{ id: string; account_id: string }>(
      `SELECT o.id,o.account_id ${pendingMail} ORDER BY p.mail_after,o.id LIMIT 1`,
    )
  ).rows[0];
  if (!candidate) return;
  // Recovery and merges lock identity first. Recheck ownership and eligibility
  // under the same lock, without changing the order's fiscal destination.
  return withSupportContacts(candidate.account_id, ({ email, telegram }) =>
    transaction(async (c) => {
      const o = (
        await c.query<{
          id: string;
          title: string;
          renewed: boolean | null;
        }>(
          // A club purchase issued before the welcomes has no row and gets the usual letter.
          `SELECT o.id,o.title,(SELECT w.renewed FROM commerce_club_welcomes w WHERE w.order_id=o.id) AS renewed ${pendingMail} AND o.id=$1 AND o.account_id=$2 FOR UPDATE OF p SKIP LOCKED`,
          [candidate.id, candidate.account_id],
        )
      ).rows[0];
      if (!o) return;
      try {
        if (email)
          await send({
            id: o.id,
            title: o.title,
            email,
            club:
              o.renewed === null
                ? null
                : {
                    renewed: o.renewed,
                    term: await clubRights(candidate.account_id, c),
                    linked: !!telegram,
                  },
          });
      } catch {
        await c.query(
          "UPDATE commerce_purchases SET mail_after=now()+interval '30 seconds' WHERE order_id=$1",
          [o.id],
        );
        return;
      }
      await c.query(
        "UPDATE commerce_purchases SET mail_state=$2 WHERE order_id=$1",
        [o.id, email ? "sent" : "skipped"],
      );
    }),
  );
}
export async function paymentFacts() {
  return (
    await db.query(
      "SELECT a.order_id,m.connection,m.external_id,m.amount,m.confirmed_at FROM commerce_payments m JOIN commerce_attempts a ON a.id=m.attempt_id ORDER BY m.confirmed_at DESC LIMIT 200",
    )
  ).rows as unknown[];
}

export async function recordMissing(
  attempt: Attempt,
  confirm: () => Promise<boolean>,
) {
  await transaction(async (c) => {
    const absent = await c.query(
      // A reserved renewal can still be initialized while its mandate is
      // active. Never infer failure after the durable charge marker.
      `SELECT FROM commerce_attempts a
      WHERE a.id=$1 AND (a.method<>'card-renewal' OR EXISTS (
        SELECT FROM commerce_club_renewals r JOIN commerce_club_consents s USING(parent_attempt)
        WHERE r.attempt_id=a.id AND (
          (r.stage='closed' AND r.superseded_due IS NOT NULL) OR
          (r.stage IN ('created','initializing','deferred') AND s.state NOT IN ('active','pending')))))
      AND a.status='unknown' AND a.external_id IS NULL AND cardinality(a.discovered)=0
      AND a.created_at<now()-interval '2 minutes' FOR UPDATE`,
      [attempt.id],
    );
    // Serialize the final negative lookup with a delayed first Init.
    if (!absent.rowCount || !(await confirm())) return;
    await failUnsent(c, attempt.id);
    if (attempt.method === "card-renewal") {
      await c.query(
        `UPDATE commerce_club_renewals SET stage='closed'
        WHERE attempt_id=$1 AND stage IN ('created','initializing','deferred')`,
        [attempt.id],
      );
    }
  });
}

async function failUnsent(c: PoolClient, id: string) {
  await c.query(
    "UPDATE commerce_attempts SET status='failed',recheck_order=false WHERE id=$1",
    [id],
  );
  await c.query(
    "UPDATE commerce_club_consents SET state='cancelled',checkout_aborted=true,stopped_at=now() WHERE state='pending' AND parent_attempt=$1",
    [id],
  );
}

/** Nobody can pay by the link any more. A confirmation that comes late is still accepted. */
export async function expirePayformLink(id: string) {
  await db.query(
    `UPDATE commerce_attempts a SET status='failed',expired=true,checked_at=now()
     WHERE a.id=$1 AND a.external_id IS NULL AND ${payformOlder("a", payformSettledHours)}`,
    [id],
  );
}

/** Payform took money that does not fit the order. Only support may let such an order go. */
export async function holdPayform(id: string) {
  await db.query(
    "UPDATE commerce_attempts SET status='unknown' WHERE id=$1 AND connection='prodamus' AND status='pending'",
    [id],
  );
}

// No Payform refund endpoint. The author attests to a final result in the
// merchant cabinet. A lost notification must instead be resent by Payform.
export async function verifyProdamus(
  author: string,
  review: Extract<
    import("../../../../../packages/contracts/support.js").SupportCommand,
    { action: "verifyProdamus" }
  >,
) {
  return observeAttempt(
    review.attempt,
    async (a) =>
      transaction(async (c) => {
        if (
          a.connection !== "prodamus" ||
          a.amount !== review.amount ||
          a.terminal !== terminalFor("prodamus") ||
          !a.payment_url
        )
          return false;
        if (review.outcome === "closed") {
          if (
            a.external_id ||
            !["pending", "unknown", "failed"].includes(a.status)
          )
            return false;
          await failUnsent(c, a.id);
        } else {
          if (
            !review.externalId ||
            a.external_id !== review.externalId ||
            a.status !== "paid"
          )
            return false;
          if (
            !(
              await c.query(
                "SELECT FROM commerce_payments WHERE connection='prodamus' AND external_id=$1 AND attempt_id=$2 AND amount=$3",
                [a.external_id, a.id, a.amount],
              )
            ).rowCount
          )
            return false;
          if (
            !(await recordPayment(c, "prodamus", {
              id: a.id,
              external: review.externalId,
              status: "refunded",
              amount: a.amount,
            }))
          )
            return false;
          await c.query(
            "UPDATE commerce_refunds SET requested_at=coalesce(requested_at,now()) WHERE connection='prodamus' AND attempt_id=$1",
            [a.id],
          );
          await updatePurchaseRevocation(c, a.order_id);
        }
        await c.query(
          "INSERT INTO commerce_prodamus_reviews(attempt_id,outcome,author_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
          [a.id, review.outcome, author],
        );
        return true;
      }),
    true,
  );
}
