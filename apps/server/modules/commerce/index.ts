import type { FreeClub } from "../../../../packages/contracts/free-club.js";
import { failureReason } from "../../../../packages/runtime/failure-reason.js";
import {
  acceptNotice,
  closeForm,
  reconcileNext,
} from "./adapters/reconciliation.js";
import { randomUUID } from "node:crypto";
import { refuseCharges } from "./adapters/card-refusals.js";
import { restoreOffer } from "./adapters/restoration.js";
import { continuation } from "./adapters/open-form.js";
import { clubPaymentBlock, renewalBlock } from "./adapters/renewal-state.js";
import { authorizeAuthor, accountForAuthorRoute } from "../delegation/index.js";
import { receiptContact } from "../../../../packages/contracts/receipt-contact.js";
import * as documents from "./adapters/club-agreements.js";
import {
  clubAgreement,
  clubEdition,
  tariffAcceptance,
  presentationRequest,
  shownPresentation,
  appliesTo,
  renewalSchedule,
} from "../../../../packages/contracts/club-agreement.js";
import {
  clubEnrollmentPlan,
  waitlistChange,
} from "../../../../packages/contracts/club-enrollment.js";
import {
  enrollmentFor,
  hasWindowsAhead,
  enrollmentSettings,
  salesAuthorized,
  updateWaitlist,
} from "./adapters/enrollment.js";
import * as windows from "./club-windows.js";
import { clubOfferInput } from "./club-offer.js";
import * as personalLinks from "./personal-links.js";
import * as links from "./adapters/personal-links.js";
import { recordOpened } from "./adapters/window-notices.js";
import { clubWindowsCommand } from "../../../../packages/contracts/club-windows.js";
import {
  clubOffer,
  saleSettings,
  conflictingForm,
  pendingClubForms,
} from "./adapters/offer-sale.js";
import {
  clubPlansFor,
  clubPlansHeader,
  clubPlansKnown,
  clubSales,
  type ClubSales,
  tariffCommand,
} from "../../../../packages/contracts/commerce.js";
import { publishTariff, acceptTariff } from "./adapters/tariffs.js";
import { courseDestination, ownedCourse } from "./overlap.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { recordVisit } from "../activity/index.js";
import { processSupportMessage } from "./student.js";
import { supportRequest } from "./support.js";
import { clubCommunityIds } from "../community/index.js";
import { z } from "zod";
import {
  methods,
  recurringClub,
  renewsAutomatically,
  paymentStatus,
  subscriptionView,
  offerInput,
  renewalConsent,
  type Part,
  type Method,
  commerceBodyBytes,
  courseSale,
  memberSale,
  editionInput,
} from "../../../../packages/contracts/commerce.js";
import { offerRights, clubRights } from "../access/index.js";
import { sendTransactionalMail } from "../identity/index.js";
import { processRenewalNotice as remindBeforeCharge } from "./adapters/renewal-notices.js";
import { greetNext, remindNext } from "./adapters/welcome.js";
import { clubLetter, communityAnswer } from "./welcome.js";
import { clubInvitationsFor } from "../community/index.js";
import {
  communityVisitor,
  type CommunityInvitation,
} from "../../../../packages/contracts/community.js";
import { resumeTerms, recordDisplay, resume } from "./adapters/resumption.js";
import * as subscriptions from "./adapters/renewals.js";
import * as db from "./adapters/database.js";
import type { TransactionQuery } from "../../../../packages/runtime/transaction-query.js";
import { payformNotice, reportPayform } from "./adapters/prodamus.js";
import { canResume, enabledMethods, terminalFor } from "./adapters/methods.js";
import {
  chargeRenewal,
  cancelPayment,
  initialize,
  notice,
  refundedState,
} from "./adapters/bank.js";

export async function requestRefund(input: {
  connection: z.infer<typeof methods>;
  external_id: string;
}) {
  if (input.connection === "prodamus") return null;
  const refund = await db.startRefund(input.connection, input.external_id);
  if (!refund) return null;
  return {
    status: refund.payment ? await submitRefund(refund.payment) : refund.status,
  };
}

async function submitRefund(payment: db.RefundRequest) {
  // Retries have the same bank idempotency key, including after process restart.
  const result = await cancelPayment(payment).catch(() => "pending");
  if (result === "failed") {
    return db.failRefund(payment.connection, payment.external_id);
  }
  if (result === "confirmed" && (await confirmRefund(payment))) {
    return result;
  }
  return "pending";
}

function confirmRefund(payment: db.RefundPayment) {
  return db.record(payment.connection, {
    id: payment.attempt_id,
    external: payment.external_id,
    amount: payment.amount,
    status: "refunded",
  });
}

export async function processRenewal() {
  const terminal = process.env.TBANK_TERMINAL;
  if (!terminal || !process.env.TBANK_PASSWORD || !salesAuthorized()) return;
  await subscriptions.reserveRenewal(terminal);
  await subscriptions.prepareRenewal(terminal);
  await subscriptions.dispatchCharge(terminal, chargeRenewal);
}
export function processRenewalNotice() {
  return remindBeforeCharge();
}
// Telegram and the mail may answer slowly: the payments never wait for these messages.
export function processClubWelcome() {
  return greetNext();
}
export function processClubReminder() {
  return remindNext();
}
/** The bot asks what to answer to the link of a letter. */
export async function handleCommunityInvitation(request: Request) {
  const secret = process.env.TELEGRAM_INTERNAL_SECRET;
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret)
    return new Response(null, { status: 403 });
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const { person } = communityVisitor.parse(await readJson(request));
  const answer: CommunityInvitation = communityAnswer(
    await clubInvitationsFor(person),
  );
  return Response.json(answer);
}
export async function processPurchases(checkCourses: db.CheckCourses) {
  await Promise.allSettled([
    processSupportMessage(),
    processRenewal(),
    processRenewalNotice(),
    subscriptions.mailClub(sendTransactionalMail),
    db.issueNext(checkCourses),
    db.markUnavailableReceipts(),
    (async () => {
      const payment = await db.nextRefundRecheck();
      if (!payment) return;
      if (await refundedState(payment)) await confirmRefund(payment);
      else await submitRefund(payment);
    })(),
    db.mailNext(async (o) => {
      if (o.club) {
        await sendTransactionalMail(
          o.email,
          clubLetter({
            order: o.id,
            ...o.club,
            community: clubCommunityIds().size > 0,
          }),
        );
        return;
      }
      const url = new URL(
        "/orders/" + o.id,
        process.env.BANK_PUBLIC_ORIGIN ?? process.env.COMMERCE_ORIGIN,
      );
      await sendTransactionalMail(o.email, {
        subject: "Покупка доступна",
        parts: [
          o.title,
          "Программа уже открыта в твоём кабинете.",
          { button: { label: "Открыть программу", url: url.href } },
        ],
      });
    }),
    reconcileNext("active"),
    reconcileNext("history"),
  ]);
}
const fail = (status: number) =>
  Response.json(
    { error: status === 401 ? "sign_in_required" : "request_rejected" },
    { status },
  );
async function publishClubOffer(
  author: string,
  command: z.infer<typeof tariffCommand>,
  names?: { title: string; membership: string },
) {
  const { id, amount } = command;
  const input = offerInput.safeParse(clubOfferInput(command, amount, names));
  if (!input.success) return fail(400);
  return (await publishTariff(author, command, input.data))
    ? Response.json({ id })
    : fail(409);
}

export async function handleCommerce(
  req: Request,
  resolveSource: (tag: string) => Promise<string | null>,
  checkCourses: db.CheckCourses,
  peopleNamed: personalLinks.PeopleNamed,
  freeClubFor: (account: string) => Promise<FreeClub | null>,
) {
  const path = new URL(req.url).pathname;
  if (path === "/integrations/payments/prodamus" && req.method === "POST") {
    const event = await payformNotice(req);
    if (!event) return fail(400);
    if (event === "noted") return new Response("success");
    if ("misfit" in event) {
      if (event.misfit) await db.holdPayform(event.misfit);
      return fail(400);
    }
    if (await acceptNotice("prodamus", event)) return new Response("success");
    reportPayform("order, sum or number", event.id, event.external);
    await db.holdPayform(event.id);
    return fail(400);
  }
  const callback =
    path === "/billing/tbank/notification"
      ? "tbank"
      : path === "/integrations/payments/test"
        ? "test"
        : undefined;
  if (callback && req.method === "POST") {
    const method = callback;
    const r = notice(method, await req.text(), req.headers);
    if (!r) return fail(400);
    if (r.status === "receipt") {
      return (await db.recordReceipt(
        r.id,
        method,
        r.external,
        r.amount,
        r.receipt,
      ))
        ? new Response("OK")
        : fail(400);
    }
    const accepted = await acceptNotice(method, r);
    return accepted ? new Response("OK") : fail(400);
  }
  const route = path.slice("/api/v1/commerce/".length);
  const query = new URL(req.url).searchParams;
  const plansKnown = clubPlansKnown(
    route.startsWith("personal-links") ? clubPlansFor(null) : clubPlansFor(1),
    query.get("plans"),
    req.headers.get(clubPlansHeader),
  );
  if (route === "club-terms") {
    const actor = await authorizeAuthor(req.headers);
    if (actor instanceof Response) return actor;
    if (req.method === "GET")
      return Response.json(await documents.readEdition(db.db));
    if (req.method !== "POST") return fail(405);
    const parsed = clubEdition.safeParse(
      await readJson(req, commerceBodyBytes(route)),
    );
    if (!parsed.success) return fail(400);
    return (await db.transaction((c) =>
      documents.addClubEdition(c, actor.accountId, parsed.data),
    ))
      ? Response.json({ edition: parsed.data.edition })
      : fail(409);
  }
  if (route === "club-terms/current" && req.method === "GET") {
    const document = await documents.readEdition(db.db);
    return document ? Response.json(document) : fail(404);
  }
  const editionId = /^club-terms\/([1-9]\d{0,9})$/.exec(route)?.[1];
  if (req.method === "GET" && editionId && Number(editionId) <= 2147483647) {
    const doc = await documents.readEdition(db.db, Number(editionId));
    return doc ? Response.json(doc) : fail(404);
  }
  if (route === "club-sales") {
    const actor = await authorizeAuthor(req.headers);
    if (actor instanceof Response) return actor;
    // A client decodes the switches strictly.
    const settingsFor = ({ quarter, ...settings }: ClubSales) =>
      plansKnown >= clubPlansFor(3) ? { ...settings, quarter } : settings;
    if (req.method === "GET")
      return Response.json(settingsFor((await saleSettings(db.db))!));
    if (req.method !== "POST") return fail(405);
    const parsed = clubSales.safeParse(await readJson(req));
    if (!parsed.success) return fail(400);
    const result = await db.transaction((c) =>
      saleSettings(c, { author: actor.accountId, plan: parsed.data }),
    );
    return result ? Response.json(settingsFor(result)) : fail(409);
  }
  if (route === "club-enrollment") {
    const actor = await authorizeAuthor(req.headers);
    if (actor instanceof Response) return actor;
    if (req.method === "GET")
      return Response.json(await enrollmentSettings(db.db));
    if (req.method !== "POST") return fail(405);
    const parsed = clubEnrollmentPlan.safeParse(await readJson(req));
    if (!parsed.success) return fail(400);
    const saved = await db.transaction((c) =>
      enrollmentSettings(c, { author: actor.accountId, plan: parsed.data }),
    );
    if (saved) return Response.json(saved);
    return (await hasWindowsAhead(db.db))
      ? Response.json({ error: "windows_planned" }, { status: 409 })
      : fail(409);
  }
  if (route === "club-windows") {
    const actor = await authorizeAuthor(req.headers);
    if (actor instanceof Response) return actor;
    if (req.method !== "POST") return fail(405);
    const parsed = clubWindowsCommand.safeParse(
      await readJson(req, commerceBodyBytes(route)),
    );
    if (!parsed.success) return fail(400);
    return windows.handleWindows(parsed.data, {
      accountId: actor.accountId,
      send: actor.grants?.includes("send") ?? true,
    });
  }
  if (route === "tariffs" && req.method === "POST") {
    const actor = await authorizeAuthor(req.headers);
    if (actor instanceof Response) return actor;
    const parsed = tariffCommand.safeParse(await readJson(req));
    if (!parsed.success) return fail(400);
    return publishClubOffer(actor.accountId, parsed.data);
  }
  if (route === "personal-links/sources") {
    const actor = await authorizeAuthor(req.headers);
    if (actor instanceof Response) return actor;
    return req.method === "GET"
      ? Response.json(await personalLinks.readSources())
      : fail(405);
  }
  if (route === "personal-links" || route === "personal-links/disable") {
    const actor = await authorizeAuthor(req.headers);
    if (actor instanceof Response) return actor;
    const disabling = route !== "personal-links";
    if (req.method === "GET" && !disabling)
      return personalLinks.listLinks(plansKnown);
    if (req.method !== "POST") return fail(405);
    const body: unknown = await readJson(req, commerceBodyBytes(route));
    return disabling
      ? personalLinks.disableLink(body, plansKnown)
      : personalLinks.createLink(
          actor.accountId,
          body,
          checkCourses,
          peopleNamed,
        );
  }
  if (route === "course-sales") {
    const auth = await authorizeAuthor(req.headers);
    if (auth instanceof Response) return auth;
    if (req.method === "GET") return Response.json(await db.courseSettings());
    if (req.method !== "POST") return fail(405);
    const body: unknown = await readJson(req, commerceBodyBytes(route));
    const member = memberSale.safeParse(body);
    if (member.success)
      return (await db.setMemberSale(member.data.offer, member.data.members))
        ? Response.json({ ok: true })
        : fail(409);
    const input = courseSale.safeParse(body);
    if (!input.success) return fail(400);
    return (await db.setCourseSale(input.data.course, input.data.selling))
      ? Response.json({ ok: true })
      : fail(404);
  }
  const account = await accountForAuthorRoute(req.headers);
  // Existing v1 clients strictly decode individual offers and orders.
  // Entry restrictions apply regardless of the requested representation.
  const includeEnrollment = query.get("enrollment") === "1";
  const notices = req.headers.get("X-Club-Notices") === "1";
  const agreements =
    query.get("agreements") === "1" ||
    req.headers.get("X-Club-Agreements") === "1";
  const extendedPlans = plansKnown >= clubPlansFor(null);
  const compatible = ({ parts }: { parts: Part[] }) =>
    req.method !== "GET" ||
    parts.every(
      (p) => p.kind !== "club" || clubPlansFor(p.months) <= plansKnown,
    );
  const checkoutTerms = async () => {
    const [access, renewal, forms] = account
      ? await Promise.all([
          offerRights(account.accountId),
          renewalBlock(db.db, account.accountId),
          pendingClubForms(db.db, account.accountId),
        ])
      : [null, undefined, []];
    const [pending] = forms;
    const rights = access?.membership;
    const edition = await documents.readEdition(db.db);
    const { notices: reachable, ...view } = await enrollmentFor(
      db.db,
      account?.accountId,
      !!rights?.active,
    );
    // Clients of the first release read this object strictly.
    const enrollment = notices ? { ...view, notices: reachable } : view;
    const memberOffers = access?.clubCourses.size
      ? await db.memberOffers()
      : new Set<string>();
    const terms = (
      parts: Part[],
      configured: boolean,
      offer: string,
      amount: number,
      {
        order,
        restoration,
        pendingMethods = [],
        personal = false,
      }: {
        order?: string;
        restoration?: typeof edition;
        pendingMethods?: Method[];
        /** Sold by a personal link, whatever the enrollment is. */
        personal?: boolean;
      } = {},
    ) => {
      const restoring = restoration !== undefined;
      const document = restoring ? restoration : edition;
      const club = parts.find((p) => p.kind === "club");
      const recurring = recurringClub(parts);
      const otherForm = club
        ? conflictingForm(club.months === null, forms, { order, offer })
        : undefined;
      const renewalBlocked =
        club && rights
          ? (clubPaymentBlock(rights, club, renewal, order) ??
            (otherForm
              ? otherForm.unpaid
                ? "pending"
                : "reconciling"
              : undefined))
          : undefined;
      const expiry =
        club && club.months !== null && rights && renewalBlocked !== "lifetime"
          ? new Date(rights.endings[club.months]).toISOString()
          : undefined;
      // A renewal is charged for an order paid long ago: its result stands in the club.
      const paymentOrder =
        renewalBlocked === "reconciling" || renewalBlocked === "pending"
          ? renewal?.reason === renewalBlocked && !renewal.charging
            ? renewal.order_id
            : otherForm?.order_id
          : undefined;
      // The order being checked already has its own status. Only other
      // checkouts need a reason and a link back to that order.
      const checking = !!paymentOrder && order === paymentOrder;
      return {
        renewalBlocked: checking ? undefined : renewalBlocked,
        paymentOrder: checking ? undefined : paymentOrder,
        ...(club && includeEnrollment && !restoring && !personal
          ? { enrollment }
          : {}),
        methods:
          (club && (!document || !appliesTo(document, club))) ||
          (club &&
            !restoring &&
            (personal ? !salesAuthorized() : enrollment.mode !== "open")) ||
          renewalBlocked ||
          (parts.some((p) => p.kind === "course") && !configured)
            ? []
            : enabledMethods(parts, amount).filter(
                (method) =>
                  canResume(
                    method,
                    pendingMethods,
                    parts.some((p) => p.kind === "course"),
                  ) &&
                  (!club ||
                    !pending ||
                    (order === pending.order_id &&
                      method === pending.connection) ||
                    (!pending.permanent &&
                      pending.connection !== "prodamus" &&
                      method !== "prodamus")),
              ),
        ...courseDestination(
          parts,
          access,
          !enabledMethods(parts, amount).length
            ? null
            : personal
              ? "link"
              : configured && memberOffers.has(offer)
                ? "members"
                : null,
        ),
        ...(club && expiry
          ? {
              clubExpiry: expiry,
              ...(recurring
                ? {
                    nextDate: expiry.slice(0, 10),
                    nextAmount: renewalSchedule(club, amount).amount,
                  }
                : {}),
            }
          : {}),
      };
    };
    return { terms, enrollment, rights, renewal, edition };
  };
  const catalog = async () => {
    const { terms, enrollment } = await checkoutTerms();
    const offers = (await db.offers()).filter(compatible).map((o) => ({
      ...o,
      ...terms(o.parts, Boolean(o.purchaseQuote), o.id, o.amount),
    }));
    return {
      offers,
      ...(includeEnrollment ? { enrollment } : {}),
      methods: enabledMethods(),
    };
  };
  const soldByLink = async (link: links.LinkOffer) => ({
    ...link,
    ...(await checkoutTerms()).terms(
      link.parts,
      Boolean(link.purchaseQuote),
      link.id,
      link.amount,
      { personal: true },
    ),
  });
  // A warning before the payment. Without an answer the purchase goes on as before.
  const freeClub = async (parts: Part[]) => {
    if (!account || !parts.some((p) => p.kind === "club")) return {};
    try {
      const found = await freeClubFor(account.accountId);
      return found ? { freeClub: found } : {};
    } catch (error) {
      console.error("Free club unknown:", failureReason(error));
      return {};
    }
  };
  const followed = z.uuid().safeParse(query.get("notice"));
  if (req.method === "GET" && followed.success)
    await recordOpened(db.db, followed.data);
  if (req.method === "GET" && route === "offers")
    return Response.json(await catalog());
  if (req.method === "GET" && route.startsWith("offers/")) {
    const offerId = route.slice(7).toLowerCase();
    const restore = query.get("restore");
    if (restore !== null) {
      if (!extendedPlans) return fail(404);
      const current = await checkoutTerms();
      const quote =
        includeEnrollment &&
        account &&
        current.rights &&
        z.uuid().safeParse(restore).success
          ? await restoreOffer(
              db.db,
              account.accountId,
              current.rights,
              restore,
            )
          : null;
      if (quote && !compatible(quote)) return fail(404);
      if (!quote || quote.id !== offerId)
        return Response.json({ offers: [], methods: [], openClub: true });
      return Response.json({
        offers: [
          {
            ...quote,
            ...current.terms(quote.parts, true, quote.id, quote.amount, {
              restoration: await documents.saleEdition(
                db.db,
                quote.restoration.parent,
              ),
            }),
          },
        ],
        methods: enabledMethods(),
        ...(await freeClub(quote.parts)),
      });
    }
    const personal = z.uuid().safeParse(offerId).success
      ? await links.readLink(db.db, offerId)
      : undefined;
    const link =
      personal && (await links.linkStatus(db.db, offerId, account?.accountId));
    // Before anything about the product: a refusal would tell a stranger what it is.
    if (link && (link.state === "sign_in" || link.state === "other_account"))
      return Response.json({ offers: [], methods: [], link });
    if (personal && !compatible(personal)) return fail(404);
    const offer = personal
      ? await soldByLink(personal)
      : (await catalog()).offers.find((o) => o.id === offerId);
    // A previous or disabled tariff link still has a destination for
    // an existing lifetime member. No price is exposed for a hidden plan.
    if (
      extendedPlans &&
      includeEnrollment &&
      account &&
      z.uuid().safeParse(offerId).success &&
      (offer
        ? offer.parts.some((p) => p.kind === "club")
        : await clubOffer(db.db, offerId)) &&
      (await clubRights(account.accountId)).lifetime
    )
      return Response.json({ offers: [], methods: [], openClub: true });
    if (!offer) return fail(404);
    // Who has the course already goes to it by any link, as a lifetime member goes to the club.
    const openCourse = ownedCourse(offer.parts, offer);
    // No price and no product: it is not for this person any more.
    if (link && link.state !== "open")
      return Response.json({ offers: [], methods: [], link, openCourse });
    const tag = new URL(req.url).searchParams.get("source");
    const source = tag && tag.length <= 64 ? await resolveSource(tag) : null;
    if (
      !(await recordVisit("offer.opened", {
        offer: offerId,
        linkSource: source,
        account: account?.accountId ?? null,
      }))
    )
      return fail(401);
    return Response.json({
      offers: [offer],
      methods: enabledMethods(),
      openCourse,
      ...(link ? { link } : {}),
      ...(await freeClub(offer.parts)),
    });
  }
  if (!account) return fail(401);
  const proofOrder = /^orders\/([^/]+)\/club-agreement$/.exec(route)?.[1];
  if (
    proofOrder &&
    req.method === "GET" &&
    z.uuid().safeParse(proofOrder).success
  ) {
    if (await links.concealedOrder(db.db, account.accountId, proofOrder))
      return fail(404);
    const result = await documents.agreementFor(
      db.db,
      account.accountId,
      proofOrder,
    );
    return result ? Response.json(result) : fail(404);
  }
  if (route === "club-restoration" && req.method === "GET") {
    const quote = await restoreOffer(
      db.db,
      account.accountId,
      await clubRights(account.accountId),
    );
    return Response.json(
      quote && { ...quote.restoration, amount: quote.amount, offer: quote.id },
    );
  }
  if (route === "subscription" && req.method === "GET") {
    const sub = await subscriptions.subscription(
      account.accountId,
      agreements,
      query.get("paid") === "1",
    );
    return Response.json(
      subscriptionView.parse(
        sub && {
          ...sub,
          resume:
            sub.state === "cancelled" && query.get("resume") === "1"
              ? await resumeTerms(account.accountId, sub.id)
              : undefined,
          dateMoved: sub.dateMoved ?? undefined,
          next_due: sub.next_due?.toISOString() ?? null,
        },
      ),
    );
  }
  const statusOrder = /^orders\/([^/]+)\/status$/.exec(route)?.[1];
  if (statusOrder && req.method === "GET") {
    const id = z.uuid().safeParse(statusOrder);
    if (!id.success) return fail(404);
    const [order] = await db.orders(account.accountId, id.data);
    return order
      ? Response.json(paymentStatus.parse({ state: order.state }))
      : fail(404);
  }
  const buyerOrders = async () => {
    const clubs = clubCommunityIds();
    const [orders, { terms, rights, renewal, edition }] = await Promise.all([
      db.orders(account.accountId),
      checkoutTerms(),
    ]);
    const prior =
      rights && orders.some((o) => o.restore_parent && !o.paid)
        ? await restoreOffer(
            db.db,
            account.accountId,
            rights,
            undefined,
            renewal?.reason === "pending" ? renewal.order_id : undefined,
          )
        : null;
    const restoration = prior
      ? await documents.saleEdition(db.db, prior.restoration.parent)
      : null;
    const unpaid = orders.filter(
      (o) => !o.paid && !o.restore_parent && !o.automatic,
    );
    const statuses = await links.linkStatuses(
      db.db,
      account.accountId,
      unpaid.map((o) => ({ offer: o.offer, order: o.id })),
    );
    const personal = new Map(unpaid.map((o, i) => [o.id, statuses[i]]));
    const warning = includeEnrollment
      ? await freeClub(orders.filter((o) => !o.paid).flatMap((o) => o.parts))
      : {};
    return orders
      .filter((o) => compatible(o) && !links.concealed(personal.get(o.id)))
      .map(
        ({
          selling: available,
          editable,
          form,
          expired,
          formEnd,
          restore_parent,
          clubControls,
          pendingMethods,
          ...order
        }) => {
          const restoring =
            prior &&
            !order.paid &&
            restore_parent === prior.restoration.parent &&
            prior.id === order.offer &&
            order.amount === prior.amount;
          const status = personal.get(order.id);
          // An order that holds a place itself needs no way to itself.
          const link =
            status?.order === order.id ? { state: status.state } : status;
          const club = order.parts.find((p) => p.kind === "club");
          const selling = restore_parent
            ? extendedPlans && !!restoring
            : link
              ? link.state === "open"
              : available;
          const formState =
            form && club
              ? (continuation(
                  form,
                  restoring ? restoration : edition,
                  club.months && rights
                    ? new Date(rights.endings[club.months])
                        .toISOString()
                        .slice(0, 10)
                    : null,
                ) ?? ("stale" as const))
              : undefined;
          const sale = order.paid
            ? undefined
            : terms(
                order.parts,
                selling && Boolean(order.purchaseQuote),
                order.offer,
                order.amount,
                {
                  order: order.id,
                  ...(restoring ? { restoration } : {}),
                  pendingMethods,
                  personal: !!link,
                },
              );
          // The form is given up only for a payment that can be made in its place.
          const closable =
            order.state === "awaiting" &&
            form?.connection === "tbank" &&
            (form.terminal === null ||
              form.terminal === terminalFor("tbank")) &&
            !!formState &&
            formState !== "agreed" &&
            selling &&
            !!sale?.methods.includes("tbank");
          return {
            ...order,
            ...(agreements && clubControls ? { clubControls } : {}),
            ...(extendedPlans && !editable && !order.paid
              ? { editLocked: true }
              : {}),
            ...(extendedPlans && form && !order.paid
              ? {
                  formOpen: form.connection,
                  ...(formState ? { formState } : {}),
                  ...(closable ? { closable: true as const } : {}),
                }
              : {}),
            ...(extendedPlans && expired && order.state === "failed"
              ? { expired: true as const }
              : {}),
            ...(extendedPlans && formEnd && order.state === "failed"
              ? { formEnd }
              : {}),
            ...(extendedPlans && restoring
              ? { restoration: prior.restoration }
              : {}),
            methods: enabledMethods(order.parts, order.amount),
            ...sale,
            ...(!order.paid && order.parts.some((p) => p.kind === "club")
              ? warning
              : {}),
            ...(extendedPlans && link && !selling ? { link } : {}),
            ...(!selling && !order.paid
              ? { methods: [], saleClosed: true }
              : {}),
            club:
              order.issued &&
              order.parts.some(
                (p) =>
                  p.kind === "club" ||
                  (p.kind === "community" && clubs.has(p.id)),
              ),
          };
        },
      );
  };
  if (route === "orders" && req.method === "GET")
    return Response.json(await buyerOrders());
  if (route === "payments" && req.method === "GET")
    return account.role === "author"
      ? Response.json(await db.paymentFacts())
      : fail(403);
  if (req.method !== "POST") return fail(404);
  const body: unknown = await readJson(req, commerceBodyBytes(route));
  if (route === "club-presentation") {
    const parsed = presentationRequest.safeParse(body);
    if (!parsed.success) return fail(400);
    const result = await db.transaction((c) =>
      documents.present(c, account.accountId, parsed.data),
    );
    return result ? Response.json(result) : fail(409);
  }
  if (route === "club-shown") {
    const parsed = shownPresentation.safeParse(body);
    if (!parsed.success) return fail(400);
    return (await documents.acknowledge(db.db, account.accountId, parsed.data))
      ? Response.json({ ok: true })
      : fail(409);
  }
  if (route === "club-waitlist") {
    const parsed = waitlistChange.safeParse(body);
    if (!parsed.success) return fail(400);
    const result = await db.transaction((c) =>
      updateWaitlist(c, account.accountId, parsed.data),
    );
    return result ? Response.json(result) : fail(409);
  }
  if (route === "subscription/refuse") {
    const input = z.strictObject({ id: z.uuid() }).safeParse(body);
    if (!input.success) return fail(400);
    const result = await db.transaction((c) =>
      refuseCharges(c, { account: account.accountId, parent: input.data.id }),
    );
    return result ? Response.json(result) : fail(404);
  }
  if (route === "subscription/accept") {
    const input = tariffAcceptance.safeParse(body);
    if (!input.success)
      return Response.json({ termsChanged: true }, { status: 409 });
    return (await acceptTariff(account.accountId, input.data))
      ? Response.json({ ok: true })
      : fail(409);
  }
  if (route === "subscription/resume-terms") {
    const input = z
      .strictObject({ id: z.uuid(), digest: z.hash("sha256") })
      .safeParse(body);
    if (!input.success) return fail(400);
    const shown = await recordDisplay(
      account.accountId,
      input.data.id,
      input.data.digest,
    );
    return shown ? Response.json(shown) : fail(409);
  }
  if (route === "subscription/resume") {
    const input = z
      .strictObject({ presentation: z.uuid(), agreed: z.literal(true) })
      .safeParse(body);
    if (!input.success) return fail(400);
    return (await resume(account.accountId, input.data.presentation))
      ? Response.json({ ok: true })
      : fail(409);
  }
  if (route === "subscription/cancel") {
    const parsed = z.strictObject({ id: z.uuid() }).safeParse(body);
    return parsed.success &&
      (await subscriptions.cancelSubscription(
        account.accountId,
        parsed.data.id,
      ))
      ? Response.json({ ok: true })
      : fail(404);
  }
  // The buyer gives up an unpaid form to pay the same order by a new agreement.
  const closing = /^orders\/([^/]+)\/close-form$/.exec(route)?.[1];
  if (closing) {
    const id = z.uuid().safeParse(closing);
    if (!id.success || !z.strictObject({}).safeParse(body).success)
      return fail(400);
    // Named before the order is read: a form opened meanwhile by a new agreement stays.
    const attempt = await db.formAttempt(account.accountId, id.data);
    const view = (await buyerOrders()).find((o) => o.id === id.data);
    if (!view) return fail(404);
    if (!attempt || !("closable" in view)) return fail(409);
    await closeForm(attempt);
    const [order] = await db.orders(account.accountId, id.data);
    return Response.json(paymentStatus.parse({ state: order!.state }));
  }
  const editionOffer = /^offers\/([^/]+)\/purchase-terms$/.exec(route)?.[1];
  if (editionOffer) {
    if (account.role !== "author") return fail(403);
    const input = editionInput.safeParse(body);
    if (!z.uuid().safeParse(editionOffer).success || !input.success)
      return fail(400);
    return (await db.addEdition(
      editionOffer,
      input.data.edition,
      input.data.terms,
    ))
      ? Response.json({ ok: true })
      : fail(409);
  }
  if (route === "offers") {
    if (account.role !== "author") return fail(403);
    const b = offerInput.safeParse(body);
    if (!b.success) return fail(400);
    const club = b.data.parts.find((p) => p.kind === "club");
    if (!club) return Response.json(await db.publishStandaloneOffer(b.data));
    return publishClubOffer(
      account.accountId,
      {
        id: randomUUID(),
        months: club.months,
        amount: b.data.amount,
        recurring: renewsAutomatically(club),
        discount: club.discount,
        notify: false,
      },
      { title: b.data.title, membership: club.title },
    );
  }
  if (route === "orders") {
    const b = z
      .strictObject({
        id: z.uuid(),
        offer: z.uuid().toLowerCase(),
        restore: z.uuid().optional(),
        receiptContact: receiptContact.optional(),
      })
      .safeParse(body);
    if (!b.success) return fail(400);
    if (!b.data.restore) {
      // A personal link is not in the catalogue. Its own limits are checked by the reservation.
      const link = await links.readLink(db.db, b.data.offer);
      const selected = link
        ? await soldByLink(link)
        : (await catalog()).offers.find((o) => o.id === b.data.offer);
      if (!selected) return fail(404);
      // Someone else's link does not even say that its course is already open.
      const hidden =
        link &&
        links.concealed(
          await links.linkStatus(db.db, link.id, account.accountId, b.data.id),
        );
      if (!hidden && selected.openCourse && !selected.lifetimePurchase)
        return Response.json({ existingAccess: true }, { status: 409 });
    }
    const contact = b.data.receiptContact ?? account.email;
    if (!contact)
      return Response.json(
        { error: "receipt_contact_required" },
        { status: 400 },
      );
    const order = await db.reserve(
      b.data.id,
      account.accountId,
      account.email,
      b.data.offer,
      contact,
      b.data.restore,
    );
    if (order === "termsChanged")
      return Response.json({ termsChanged: true }, { status: 409 });
    if (order === "receiptChanged")
      return Response.json({ receiptChanged: true }, { status: 409 });
    if (order === "closed")
      return Response.json({ enrollmentChanged: true }, { status: 409 });
    return order ? Response.json(order) : fail(404);
  }
  if (route === "attempts") {
    const b = z
      .strictObject({
        order: z.uuid(),
        connection: methods,
        consent: renewalConsent.optional(),
        clubAgreement: clubAgreement.optional(),
        receiptContact: receiptContact.optional(),
        lifetimePurchase: z.literal(true).optional(),
        purchaseAcceptance: z.hash("sha256").optional(),
        // Back to the bank form this order already has, by the consent given for it.
        resume: z.literal(true).optional(),
        // The buyer has seen that no automatic charge follows this payment.
        payOnce: z.literal(true).optional(),
      })
      .refine((a) =>
        a.resume
          ? !(a.consent || a.clubAgreement || a.purchaseAcceptance)
          : !a.payOnce,
      )
      .safeParse(body);
    if (!b.success || !enabledMethods().includes(b.data.connection))
      return fail(400);
    const start = await db.startAttempt(
      b.data.order,
      account.accountId,
      b.data.connection,
      checkCourses,
      b.data.consent,
      b.data.purchaseAcceptance,
      b.data.lifetimePurchase,
      b.data.receiptContact,
      b.data.clubAgreement,
      b.data.resume,
      b.data.payOnce,
    );
    if (!start) return fail(409);
    if ("receiptChanged" in start) return Response.json(start, { status: 409 });
    if ("enrollmentChanged" in start)
      return Response.json(start, { status: 409 });
    if ("existingAccess" in start)
      return Response.json({ existingAccess: true }, { status: 409 });
    if ("termsChanged" in start)
      return Response.json({ termsChanged: true }, { status: 409 });
    if (!start.fresh)
      return start.attempt.payment_url
        ? Response.json({ url: start.attempt.payment_url })
        : fail(409);
    const result = await db.initializeCheckout(
      start.attempt,
      () => initialize(start.attempt),
      checkCourses,
      b.data.lifetimePurchase,
    );
    return result
      ? Response.json(result, {
          status: "url" in result ? 200 : 409,
        })
      : fail(409);
  }
  return fail(404);
}

export async function purchaseHistory(account: string) {
  return (await db.orders(account))
    .filter((o) => o.paid)
    .map(({ id, title, amount, currency }) => ({
      id,
      title,
      amount,
      currency,
    }));
}

export function hasConfirmedPurchase(
  query: TransactionQuery,
  account: string,
  offer: string,
) {
  return db.readConfirmedPurchase(query, account, offer);
}

export function handleSupport(
  request: Request,
  materials?: Parameters<typeof supportRequest>[2],
) {
  return supportRequest(request, requestRefund, materials);
}

import { purchaseSnapshot as readSnapshot } from "./adapters/database.js";
export function purchasingAccounts(
  query: TransactionQuery,
  accounts: string[],
  offer: string,
) {
  return db.purchasingAccounts(query, accounts, offer);
}
export function purchaseSnapshot(
  query: TransactionQuery,
  account: string,
  offer: string,
) {
  return readSnapshot(query, account, offer);
}

import { planMerge as combineOrdersPlan } from "./adapters/merge.js";
export function combineOrders(...args: Parameters<typeof combineOrdersPlan>) {
  return combineOrdersPlan(...args);
}

import * as transferCommerce from "./adapters/renewal-state.js";
export function inspectTransferBilling(
  ...args: Parameters<typeof transferCommerce.inspectTransferBilling>
) {
  return transferCommerce.inspectTransferBilling(...args);
}

import * as standRecords from "./adapters/stand.js";
export function standOrder(account: string) {
  return standRecords.standOrder(account);
}
export function resetStandPurchase(
  ...args: Parameters<typeof standRecords.resetStandPurchase>
) {
  return standRecords.resetStandPurchase(...args);
}

import { salesFacts as readSalesFacts } from "./adapters/support.js";
export function salesFacts() {
  return readSalesFacts();
}
export function clubEnrollment() {
  return enrollmentSettings(db.db);
}

import * as notices from "./adapters/window-notices.js";
/** Sends one confirmed message about a sales window. */
export function dispatchWindowNotice(
  ...args: Parameters<typeof notices.dispatchNotice>
) {
  return notices.dispatchNotice(...args);
}
/** Members leave the waitlist, however they got their place. */
export function releaseWaitingMembers() {
  return notices.releaseMembers();
}
import * as chat from "./adapters/waitlist-bot.js";
export type { WaitlistPlace } from "./enrollment.js";
export function waitlistInChat(
  ...args: Parameters<typeof chat.waitlistInChat>
) {
  return chat.waitlistInChat(...args);
}
import * as statistics from "./adapters/window-statistics.js";
export function waitlistPeople() {
  return statistics.waitlistPeople(db.db);
}
export function reachableSubjects(
  ...args: Parameters<typeof statistics.reachableSubjects>
) {
  return statistics.reachableSubjects(...args);
}
export function inWaitlist(...args: Parameters<typeof statistics.inWaitlist>) {
  return statistics.inWaitlist(...args);
}
import { linkedMessage, siteLink } from "./enrollment.js";
/** A message with a button that opens the page of the club. */
export function clubMessage(text: string, label: string) {
  return linkedMessage(text, { label, url: siteLink("/club") });
}
