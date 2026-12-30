import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { PoolClient } from "pg";
import {
  clubEdition,
  clubPresentation,
  acceptanceFor,
  renewalCalendar,
  renewalPermission,
  sameTermDates,
  reminderDisclosure,
  appliesTo,
  type ClubEdition,
  type ClubPart,
  type ClubPresentation,
  type ClubAgreement,
  type PresentationRequest,
  type TariffAcceptance,
} from "../../../../../packages/contracts/club-agreement.js";
import type {
  Part,
  RenewalConsent,
} from "../../../../../packages/contracts/commerce.js";
import { supportContacts } from "../../identity/index.js";
import { clubTerm } from "../../access/index.js";
import { exactTime, standingRefusals } from "./card-refusals.js";
import { restoreOffer } from "./restoration.js";
import { sellingOffer } from "./offer-sale.js";
import { concealedOrder, linkStatus, readLink } from "./personal-links.js";

type Connection = Pick<PoolClient, "query">;
type Sale = {
  offer_id: string;
  amount: number;
  currency: "RUB";
  title: string;
  parts: Part[];
  restore_parent: string | null;
};
type Term = Awaited<ReturnType<typeof clubTerm>>;
export async function readEdition(c: Connection, edition?: number) {
  const row = (
    await c.query<{ document: unknown }>(
      "SELECT document FROM commerce_club_editions WHERE ($1::integer IS NULL OR edition=$1) ORDER BY edition DESC LIMIT 1",
      [edition ?? null],
    )
  ).rows[0];
  return row ? clubEdition.parse(row.document) : null;
}
export async function addClubEdition(
  c: PoolClient,
  author: string,
  doc: ClubEdition,
) {
  await c.query("SELECT pg_advisory_xact_lock(159,1)");
  const current = await readEdition(c);
  if (!current && doc.acceptance !== "separate") return false;
  if (current?.edition === doc.edition) return isDeepStrictEqual(current, doc);
  if (current && current.edition > doc.edition) return false;
  await c.query(
    "INSERT INTO commerce_club_editions(edition,document,author_id) VALUES($1,$2,$3)",
    [doc.edition, JSON.stringify(doc), author],
  );
  return true;
}
// The accepted tariff amendment takes priority over the first charge.
// A new public edition cannot withdraw an existing restoration promise.
export const currentPresentation = `FROM commerce_club_agreements a
 JOIN commerce_club_presentations p ON p.id=a.presentation_id
 WHERE a.attempt_id=s.parent_attempt OR (a.parent_attempt=s.parent_attempt AND a.proposal=s.current_tariff)
 ORDER BY (a.proposal IS NOT NULL) DESC LIMIT 1`;

export async function saleEdition(c: Connection, restoreParent: string | null) {
  if (!restoreParent) return readEdition(c);
  const contract = (
    await c.query<{ edition: number | null }>(
      `SELECT (SELECT p.edition ${currentPresentation}) AS edition FROM commerce_club_consents s WHERE s.parent_attempt=$1`,
      [restoreParent],
    )
  ).rows[0];
  if (!contract) return null;
  // Older contracts without an archived presentation still need a matching
  // public document before any new authorization can be made.
  return readEdition(c, contract.edition ?? undefined);
}

export async function applicable(
  c: PoolClient,
  club: ClubPart,
  restoreParent: string | null = null,
) {
  await c.query("SELECT pg_advisory_xact_lock_shared(159,1)");
  const doc = await saleEdition(c, restoreParent);
  return doc && appliesTo(doc, club) ? doc : null;
}

async function displayedSale(
  c: PoolClient,
  account: string,
  target: PresentationRequest,
): Promise<Sale | undefined> {
  if ("order" in target) {
    if (await concealedOrder(c, account, target.order)) return;
    return (
      await c.query<Sale>(
        "SELECT offer_id,title,amount,currency,parts,restore_parent FROM commerce_orders WHERE id=$1 AND account_id=$2 FOR SHARE",
        [target.order, account],
      )
    ).rows[0];
  }
  if ("restore" in target && target.restore) {
    const offer = await restoreOffer(
      c,
      account,
      await clubTerm(c, account),
      target.restore,
    );
    if (offer?.id !== target.offer) return;
    return { ...offer, offer_id: offer.id, restore_parent: target.restore };
  }
  if ("parent" in target) {
    const row = await c.query(
      `SELECT FROM commerce_club_consents s JOIN commerce_tariff_notices n USING(parent_attempt)
     WHERE s.account_id=$1 AND s.parent_attempt=$2 AND n.offer_id=$3 AND s.state='active' AND n.accepted_at IS NULL
       AND date_trunc('milliseconds',s.next_due)=$4::timestamptz`,
      [account, target.parent, target.offer, target.due],
    );
    if (!row.rowCount) return;
  }
  const link = await readLink(c, target.offer);
  if (link)
    return (await linkStatus(c, link.id, account))?.state === "open"
      ? { ...link, offer_id: link.id, restore_parent: null }
      : undefined;
  return (
    await c.query<Sale>(
      `SELECT id AS offer_id,title,amount,currency,parts,NULL AS restore_parent
   FROM commerce_offers WHERE id=$1 AND ${sellingOffer}`,
      [target.offer],
    )
  ).rows[0];
}

async function project(
  account: string,
  id: string,
  sale: Sale,
  club: ClubPart,
  doc: ClubEdition,
  expires: string | null,
  change: ClubPresentation["change"],
  refusedAt: string | null,
) {
  const next = (change?.due ?? expires)?.slice(0, 10) ?? null;
  const calendar = renewalCalendar(club, sale.amount, next, !!change);
  if (calendar === undefined) return;
  let reminder: ClubPresentation["reminder"] = null;
  if (calendar) {
    const contacts = await supportContacts(account);
    const channel = contacts.email
      ? "email"
      : contacts.telegram && process.env.TELEGRAM_INTERNAL_SECRET
        ? "telegram"
        : null;
    if (!channel) return;
    reminder = { channel, text: reminderDisclosure(channel) };
  }
  return {
    id,
    edition: doc.edition,
    offer: sale.offer_id,
    title: sale.title,
    amount: sale.amount,
    currency: sale.currency,
    parts: sale.parts,
    restoration: sale.restore_parent,
    expires,
    change,
    calendar,
    reminder,
    statement: acceptanceFor(doc, !!change).statement,
    permission: renewalPermission(
      club,
      calendar,
      change?.due ?? expires,
      !!change,
    ),
    // An amendment keeps the binding it has: only a new subscription can follow a refusal.
    ...(calendar && !change && refusedAt ? { refusedAt } : {}),
    document: doc,
  };
}

// The same bank form can be reopened only while what the buyer sees still
// matches the accepted contract. A new display ID, another wording of the same
// permission and the time of day of an unpaid forecast are not new terms: the
// sums, the dates, the edition and the plan are compared themselves. The exact
// active entitlement is locked.
async function matchesBankForm(
  c: Connection,
  account: string,
  order: string,
  term: Term,
  projected: Omit<ClubPresentation, "digest">,
  attempt?: string,
) {
  const { document, expires, ...terms } = projected;
  const forms = await c.query<{ same: boolean | null; expires: string | null }>(
    `
    SELECT p.snapshot->>'expires' AS expires, p.account_id=$2 AND p.edition=$3
      AND p.basis IS NOT DISTINCT FROM $4::timestamptz
      AND (p.snapshot - ARRAY['id','digest','expires','permission'])=$5::jsonb
      AND (t.connection<>'tbank' OR t.terminal=$9)
      AND ($6::date IS NULL OR (s.state='pending' AND s.terminal=$9
           AND s.agreed_date=$6 AND s.amount=$7)) AS same
    FROM commerce_attempts t
    LEFT JOIN commerce_club_agreements a ON a.attempt_id=t.id
    LEFT JOIN commerce_club_presentations p ON p.id=a.presentation_id
    LEFT JOIN commerce_club_consents s ON s.parent_attempt=t.id
    WHERE t.order_id=$1 AND CASE WHEN $8::uuid IS NULL
      THEN commerce_needs_recheck(t.status,t.recheck_order) ELSE t.id=$8 END`,
    [
      order,
      account,
      document.edition,
      term.expires,
      JSON.stringify({
        ...terms,
        id: undefined,
        permission: undefined,
        refusedAt: undefined,
      }),
      projected.calendar?.nextDate ?? null,
      projected.calendar?.nextAmount ?? null,
      attempt ?? null,
      process.env.TBANK_TERMINAL ?? null,
    ],
  );
  return (
    (!attempt || forms.rowCount === 1) &&
    forms.rows.every(
      (row) => row.same === true && sameTermDates(row.expires, expires),
    )
  );
}

export async function present(
  c: PoolClient,
  account: string,
  target: PresentationRequest,
) {
  const sale = await displayedSale(c, account, target);
  const club = sale?.parts.find((p) => p.kind === "club");
  if (!sale || !club) return;
  const term = await clubTerm(c, account, club.months ?? undefined);
  const doc = await applicable(c, club, sale.restore_parent);
  if (!doc) return;
  const change =
    "parent" in target ? { parent: target.parent, due: target.due } : null;
  const expires =
    club.months === null || change ? null : term.projected.toISOString();
  const id = randomUUID();
  const refusals = await standingRefusals(c, account);
  const snapshot = await project(
    account,
    id,
    sale,
    club,
    doc,
    expires,
    change,
    refusals.at,
  );
  if (!snapshot) return;
  if (
    "order" in target &&
    !(await matchesBankForm(c, account, target.order, term, snapshot))
  )
    return;
  const digest = createHash("sha256")
    .update(JSON.stringify(snapshot))
    .digest("hex");
  const view = clubPresentation.parse({ ...snapshot, digest });
  const { document, refusedAt, ...stored } = view;
  await c.query(
    `INSERT INTO commerce_club_presentations(id,account_id,order_id,edition,snapshot,basis,refused_at,refusals)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      id,
      account,
      "order" in target ? target.order : null,
      document.edition,
      JSON.stringify(stored),
      term.expires,
      refusedAt ?? null,
      refusedAt ? refusals.parents : null,
    ],
  );
  return view;
}
export async function acknowledge(
  c: Connection,
  account: string,
  proof: { id: string; digest: string },
) {
  const result = await c.query(
    `UPDATE commerce_club_presentations SET shown_at=coalesce(shown_at,commerce_agreement_now())
  WHERE id=$1 AND account_id=$2 AND snapshot->>'digest'=$3`,
    [proof.id, account, proof.digest],
  );
  return !!result.rowCount;
}

type ProofRow = {
  snapshot: Record<string, unknown>;
  refused_at: string | null;
  document: unknown;
  basis: boolean;
  attempt_id: string | null;
  proposal: string | null;
};
export async function validateAgreement(
  c: PoolClient,
  order: Sale & { id: string; account_id: string },
  term: Term,
  proof: ClubAgreement | undefined,
  attempt?: string,
  change: ClubPresentation["change"] = null,
) {
  const club = order.parts.find((p) => p.kind === "club");
  if (!club) return !proof;
  if (!proof || proof.amount !== order.amount) return false;
  const doc = await applicable(c, club, order.restore_parent);
  if (
    !doc ||
    doc.edition !== proof.edition ||
    proof.action !== acceptanceFor(doc, !!change).action
  )
    return false;
  const row = (
    await c.query<ProofRow>(
      `SELECT p.snapshot,${exactTime("p.refused_at")} AS refused_at,e.document,p.basis IS NOT DISTINCT FROM $6::timestamptz AS basis,
   a.attempt_id,a.proposal FROM commerce_club_presentations p JOIN commerce_club_editions e USING(edition)
   LEFT JOIN commerce_club_agreements a ON a.presentation_id=p.id
   WHERE p.id=$1 AND p.account_id=$2 AND p.edition=$3 AND p.snapshot->>'digest'=$4 AND p.shown_at IS NOT NULL
   AND (p.order_id IS NULL OR p.order_id=$5) FOR UPDATE OF p`,
      [
        proof.id,
        order.account_id,
        doc.edition,
        proof.digest,
        order.id,
        term.expires,
      ],
    )
  ).rows[0];
  if (
    !row ||
    !row.basis ||
    row.proposal ||
    (row.attempt_id && row.attempt_id !== attempt)
  )
    return false;
  const shown = clubPresentation.parse({
    ...row.snapshot,
    ...(row.refused_at ? { refusedAt: row.refused_at } : {}),
    document: row.document,
  });
  // An active right has an exact end. A new term starts on confirmation, so
  // the forecast can move forward within this date but must never shorten.
  if (club.months !== null && !change) {
    const when = term.projected.toISOString();
    if (
      !shown.expires ||
      !sameTermDates(shown.expires, when) ||
      when < shown.expires ||
      (term.active && shown.expires !== when)
    )
      return false;
  } else if (shown.expires !== null) return false;
  const expected = await project(
    order.account_id,
    proof.id,
    order,
    club,
    doc,
    shown.expires,
    change,
    (await standingRefusals(c, order.account_id)).at,
  );
  if (!expected) return false;
  // What was accepted for this attempt keeps the words it was accepted in.
  if (attempt && row.attempt_id === attempt)
    expected.permission = shown.permission;
  if (!isDeepStrictEqual(shown, { ...expected, digest: proof.digest }))
    return false;
  if (attempt)
    return matchesBankForm(
      c,
      order.account_id,
      order.id,
      term,
      expected,
      attempt,
    );
  return true;
}

export async function validateTariff(
  c: PoolClient,
  account: string,
  term: Term,
  input: TariffAcceptance,
) {
  const change = { parent: input.id, due: input.due };
  const sale = await displayedSale(c, account, {
    ...change,
    offer: input.offer,
  });
  return (
    !!sale &&
    !term.lifetime &&
    !term.hasLifetimeGrant &&
    validateAgreement(
      c,
      { ...sale, id: input.id, account_id: account },
      term,
      input.clubAgreement,
      undefined,
      change,
    )
  );
}

export async function recordTariffAgreement(
  c: PoolClient,
  input: TariffAcceptance,
) {
  await c.query(
    `INSERT INTO commerce_club_agreements(presentation_id,parent_attempt,proposal,action,consent)
    VALUES($1,$2,$3,$4,$5)`,
    [
      input.clubAgreement.id,
      input.id,
      input.offer,
      input.clubAgreement.action,
      JSON.stringify(input.consent),
    ],
  );
}

export async function recordAgreement(
  c: PoolClient,
  proof: ClubAgreement,
  attempt: string,
  consent?: RenewalConsent,
) {
  await c.query(
    `INSERT INTO commerce_club_agreements(presentation_id,attempt_id,action,consent)
   VALUES($1,$2,$3,$4)`,
    [proof.id, attempt, proof.action, consent ? JSON.stringify(consent) : null],
  );
}
export async function acceptedProof(c: PoolClient, attempt: string) {
  return (
    await c.query<ClubAgreement>(
      `SELECT p.id,p.edition,a.action,(p.snapshot->>'amount')::integer AS amount,
       p.snapshot->>'digest' AS digest FROM commerce_club_agreements a JOIN commerce_club_presentations p
       ON a.presentation_id=p.id WHERE a.attempt_id=$1`,
      [attempt],
    )
  ).rows[0];
}

export async function agreementFor(
  c: Connection,
  account: string,
  order: string,
) {
  const result = await c.query<{
    view: Record<string, unknown>;
    refused_at: string | null;
    document: unknown;
    shown_at: Date;
    acted_at: Date;
    action: string;
    consent: unknown;
    paid_at: Date | null;
  }>(
    `
 WITH chosen AS (
    SELECT t.id,o.offer_id,b.paid_at FROM commerce_orders o
    JOIN commerce_attempts t ON t.order_id=o.id
    LEFT JOIN commerce_purchases b ON b.order_id=o.id
    WHERE o.id=$1 AND o.account_id=$2 AND (b.order_id IS NULL OR b.paid_attempt=t.id)
    ORDER BY t.created_at DESC,t.id LIMIT 1
 )
 SELECT p.snapshot AS view,${exactTime("p.refused_at")} AS refused_at,e.document,p.shown_at,a.acted_at,a.action,a.consent,t.paid_at
 FROM chosen t LEFT JOIN commerce_club_renewals r ON r.attempt_id=t.id
 JOIN commerce_club_agreements a ON a.attempt_id=t.id OR a.attempt_id=r.parent_attempt
    OR (a.parent_attempt=r.parent_attempt AND a.proposal=t.offer_id)
 JOIN commerce_club_presentations p ON p.id=a.presentation_id AND (r.attempt_id IS NULL OR p.snapshot->>'offer'=t.offer_id::text)
 JOIN commerce_club_editions e USING(edition) ORDER BY a.acted_at DESC LIMIT 1`,
    [order, account],
  );
  const row = result.rows[0];
  if (!row) return;
  return {
    presentation: clubPresentation.parse({
      ...row.view,
      ...(row.refused_at ? { refusedAt: row.refused_at } : {}),
      document: row.document,
    }),
    shownAt: row.shown_at.toISOString(),
    actedAt: row.acted_at.toISOString(),
    paidAt: row.paid_at?.toISOString() ?? null,
    action: row.action,
    consent: row.consent,
  };
}
