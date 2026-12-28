import {
  offerInput,
  type Part,
} from "../../../../packages/contracts/commerce.js";
import {
  disableLink as disableCommand,
  personalLinkCommand,
  type PersonalLink,
  type PersonalLinkCommand,
} from "../../../../packages/contracts/personal-links.js";
import type { TransactionQuery } from "../../../../packages/runtime/transaction-query.js";
import { contactsOf } from "../identity/index.js";
import { applicable } from "./adapters/club-agreements.js";
import { db, transaction } from "./adapters/database.js";
import { salesAuthorized } from "./adapters/enrollment.js";
import { enabledMethods } from "./adapters/methods.js";
import {
  authorLinks,
  disableLink,
  insertLink,
  repeatedLink,
} from "./adapters/personal-links.js";
import { Refusal, siteLink } from "./enrollment.js";
import { clubOfferInput } from "./club-offer.js";

/** What would stop the buyer at the payment stops the author here, with its reason. */
async function requireSale(
  c: Parameters<typeof applicable>[0],
  parts: Part[],
  amount: number,
) {
  const club = parts.find((p) => p.kind === "club");
  if (club) {
    if (!salesAuthorized()) throw new Refusal(422, "club_sales_not_authorized");
    if (!(await applicable(c, club)))
      throw new Refusal(422, "club_terms_missing");
  }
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
  named: PeopleNamed,
) {
  const offer = offerInput.safeParse(
    clubOfferInput(command.product, command.amount),
  );
  if (!offer.success) throw new Refusal(400, "request_rejected");
  return transaction(async (c) => {
    const prior = await repeatedLink(c, author, command);
    if (prior) return prior;
    await requireSale(c, offer.data.parts, offer.data.amount);
    const recipient = await resolveRecipient(
      c.query.bind(c),
      command.recipient,
      named,
    );
    return insertLink(c, author, command, offer.data, recipient);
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

/** The author's side of personal links. `body` is undefined for a reading. */
export async function handleLinks(
  author: string,
  action: "links" | "disable",
  named: PeopleNamed,
  body?: unknown,
) {
  try {
    if (body === undefined) return Response.json({ links: await view() });
    let link: string;
    if (action === "disable") {
      const command = disableCommand.safeParse(body);
      if (!command.success) throw new Refusal(400, "request_rejected");
      link = command.data.link;
      await disableLink(db, link);
    } else {
      const command = personalLinkCommand.safeParse(body);
      if (!command.success) throw new Refusal(400, "request_rejected");
      link = await create(author, command.data, named);
    }
    return Response.json((await view(link))[0]);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return Response.json({ error: error.code }, { status: error.status });
  }
}
