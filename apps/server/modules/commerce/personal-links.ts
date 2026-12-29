import type { z } from "zod";
import {
  clubPlansFor,
  offerInput,
  purchaseTerms,
} from "../../../../packages/contracts/commerce.js";
import {
  disableLink as disableCommand,
  linkSources,
  personalLinkCommand,
  type CoursesProduct,
  type LinkSources,
  type PersonalLink,
  type PersonalLinkCommand,
} from "../../../../packages/contracts/personal-links.js";
import type { TransactionQuery } from "../../../../packages/runtime/transaction-query.js";
import { configuredGroups } from "../community/index.js";
import { contactsOf } from "../identity/index.js";
import { applicable } from "./adapters/club-agreements.js";
import {
  type CheckCourses,
  courseOffers,
  db,
  groupsAvailable,
  latestTerms,
  transaction,
} from "./adapters/database.js";
import { salesAuthorized } from "./adapters/enrollment.js";
import { enabledMethods } from "./adapters/methods.js";
import {
  authorLinks,
  disableLink as closeLink,
  insertLink,
  repeatedLink,
} from "./adapters/personal-links.js";
import { Refusal, siteLink } from "./enrollment.js";
import { clubOfferInput } from "./club-offer.js";
import { quotePurchase, type Sale } from "./purchase-terms.js";

type Client = Parameters<Parameters<typeof transaction>[0]>[0];

/** The courses name the sale when the author did not. */
function coursesTitle({ title, parts }: CoursesProduct) {
  const courses = parts.filter((p) => p.kind === "course");
  const names = courses.map((p) => p.title).join(", ");
  return title ?? (names.length > 200 ? `Курсы: ${courses.length}` : names);
}

/** The terms the buyer will accept. They are copied to the link, so later editions of the offer
 *  they came from do not change it. */
async function agreedTerms(c: Client, { terms }: CoursesProduct, sale: Sale) {
  let agreed: unknown = terms;
  if (terms && "offer" in terms) {
    const { offer, ...amounts } = terms;
    const latest = await latestTerms(c, offer);
    agreed = latest && { ...latest, ...amounts };
  }
  const complete = purchaseTerms.safeParse(agreed);
  if (!complete.success) throw new Refusal(422, "purchase_terms_missing");
  if (!quotePurchase("", sale, 1, complete.data))
    throw new Refusal(422, "purchase_terms_mismatch");
  return complete.data;
}

/** What would stop the buyer at the payment stops the author here, with its reason. */
async function requireSale(
  c: Client,
  { parts, amount }: Sale,
  checkCourses: CheckCourses,
) {
  const club = parts.find((p) => p.kind === "club");
  if (club) {
    if (!salesAuthorized()) throw new Refusal(422, "club_sales_not_authorized");
    if (!(await applicable(c, club)))
      throw new Refusal(422, "club_terms_missing");
  }
  const courses = parts.filter((p) => p.kind === "course").map((p) => p.id);
  if (courses.length && !(await checkCourses(c.query.bind(c), courses)))
    throw new Refusal(422, "course_unavailable");
  if (!groupsAvailable(parts)) throw new Refusal(422, "group_unavailable");
  if (!enabledMethods(parts, amount).length)
    throw new Refusal(422, "payment_method_missing");
}

/** The bot's module depends on this one, so the composition brings its people here. */
export type PeopleNamed = (
  query: TransactionQuery,
  username: string,
) => Promise<string[]>;
/** A name is turned into the number once: it can later pass to another person. */
async function resolveRecipient(
  query: TransactionQuery,
  recipient: PersonalLinkCommand["recipient"],
  named: PeopleNamed,
) {
  if (!recipient) return null;
  if ("email" in recipient)
    return { kind: "email" as const, value: recipient.email };
  const { telegram } = recipient;
  if (!telegram.startsWith("@"))
    return { kind: "telegram" as const, value: telegram };
  const [person, ...others] = await named(query, telegram.slice(1));
  if (!person) throw new Refusal(422, "recipient_unknown");
  if (others.length) throw new Refusal(422, "recipient_ambiguous");
  return { kind: "telegram" as const, value: person };
}

function create(
  author: string,
  command: PersonalLinkCommand,
  checkCourses: CheckCourses,
  named: PeopleNamed,
) {
  const { product, amount } = command;
  const offer = offerInput.safeParse(
    product.kind === "club"
      ? clubOfferInput(product, amount)
      : { title: coursesTitle(product), amount, parts: product.parts },
  );
  if (!offer.success) throw new Refusal(400, "request_rejected");
  return transaction(async (c) => {
    const prior = await repeatedLink(c, author, command);
    if (prior) return prior;
    const sale: Sale = { ...offer.data, currency: "RUB" };
    await requireSale(c, sale, checkCourses);
    const terms =
      product.kind === "courses"
        ? await agreedTerms(c, product, sale)
        : undefined;
    const recipient = await resolveRecipient(
      c.query.bind(c),
      command.recipient,
      named,
    );
    return insertLink(c, author, command, sale, recipient, terms);
  });
}

async function view(link?: string): Promise<PersonalLink[]> {
  const links = await authorLinks(db, link);
  const contacts = await contactsOf([
    ...new Set(links.flatMap((l) => l.buyers.map((b) => b.account))),
  ]);
  return links.map((l) => ({
    ...l,
    url: siteLink("/offers/" + l.id),
    buyers: l.buyers.map((b) => ({
      ...b,
      ...(contacts.get(b.account) ?? { email: null, telegram: null }),
    })),
  }));
}

/** What the author can build a link for a course from. Terms a link would be refused with are
 *  left out. */
export async function readSources(): Promise<LinkSources> {
  const { offers } = linkSources.shape;
  return {
    groups: configuredGroups(),
    offers: (await courseOffers()).flatMap(
      (offer) => offers.element.safeParse(offer).data ?? [],
    ),
  };
}

/** The answer to a command: the link as the author sees it, or the reason of the refusal. */
async function answered(command: () => Promise<string>) {
  try {
    return Response.json((await view(await command()))[0]);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return Response.json({ error: error.code }, { status: error.status });
  }
}
function parsed<T>(schema: z.ZodType<T>, body: unknown) {
  const command = schema.safeParse(body);
  if (!command.success) throw new Refusal(400, "request_rejected");
  return command.data;
}

/** Whether the client can read what the link sells. */
const understood = (
  { product }: Pick<PersonalLink, "product">,
  plansKnown: number,
) => product.kind !== "club" || clubPlansFor(product.months) <= plansKnown;
export async function listLinks(plansKnown: number) {
  const links = await view();
  return Response.json({
    links: links.filter((link) => understood(link, plansKnown)),
  });
}
export function createLink(
  author: string,
  body: unknown,
  checkCourses: CheckCourses,
  named: PeopleNamed,
) {
  return answered(() =>
    create(author, parsed(personalLinkCommand, body), checkCourses, named),
  );
}
export function disableLink(body: unknown, plansKnown: number) {
  return answered(async () => {
    const { link } = parsed(disableCommand, body);
    // Refused before the change: the client would take a reply it cannot read for a failure.
    const [current] = await authorLinks(db, link);
    if (current && !understood(current, plansKnown))
      throw new Refusal(409, "client_update_required");
    await closeLink(db, link);
    return link;
  });
}
