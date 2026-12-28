import type { IncomingMessage, ServerResponse } from "node:http";
import { clubId } from "../../packages/contracts/club-id.js";
import {
  acceptanceFor,
  advance,
  appliesTo,
  clubEdition,
  reminderDisclosure,
  renewalCalendar,
  renewalPermission,
  type ClubPart,
} from "../../packages/contracts/club-agreement.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import { readAuthorAccess } from "./auth-proxy.js";
import { pagePolicy } from "./cabinet-shell.js";
import { orderAgreementView } from "./club-agreement-page.js";
import { subscriptionPage } from "./club-page.js";
import { offerPage, welcomePage } from "./commerce-page.js";
import type { Offer } from "./orders.js";

// The author walks the buyer's path on the real address while sales are closed.
// Every page is the working one with a made-up buyer. Nothing is stored or paid.
export const clubPreviewRoute =
  /^\/club\/preview\/(order|paid|subscription|stopped)$/;

const id = "00000000-0000-4000-8000-000000000001";
const club: ClubPart = {
  kind: "club",
  id: clubId,
  title: "Клуб",
  days: null,
  months: 1,
  recurring: true,
};

export async function serveClubPreview(
  req: IncomingMessage,
  res: ServerResponse,
) {
  const url = new URL(req.url ?? "/", "http://localhost");
  const step = clubPreviewRoute.exec(url.pathname)?.[1];
  res.setHeader("Cache-Control", "private, no-store");
  const access = await readAuthorAccess(req.headers.cookie);
  if (req.method !== "GET" || !step || access !== 200) {
    res.writeHead(access === 503 ? 503 : 404).end();
    return;
  }
  const reply = await fetch(
    new URL("/api/v1/commerce/club-terms/current", process.env.API_URL),
    { redirect: "error", signal: AbortSignal.timeout(5000) },
  );
  const terms = reply.ok ? clubEdition.parse(await reply.json()) : null;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Content-Security-Policy", pagePolicy);
  if (!terms || !appliesTo(terms, club)) {
    res.writeHead(409).end("Сначала опубликуй условия клуба с автопродлением");
    return;
  }
  const rubles = Number(url.searchParams.get("price") ?? 1000);
  const amount =
    Number.isInteger(rubles) && rubles > 0 && rubles <= 1_000_000
      ? rubles * 100
      : 100_000;
  const link = (next: string) => `/club/preview/${next}?price=${amount / 100}`;
  const now = new Date();
  const [today, time] = now.toISOString().split("T") as [string, string];
  const expires = advance(today, 1, 1) + "T" + time;
  const calendar = renewalCalendar(club, amount, expires.slice(0, 10))!;
  const member = step !== "order";
  const buyer: Cabinet = {
    email: "buyer@example.com",
    author: false,
    club: { expires: member ? expires : null, previous: null },
    mine: 0,
    lives: false,
    navigator: false,
    courses: [],
  };
  const offer: Offer = {
    id,
    title: "Клуб",
    amount,
    currency: "RUB",
    parts: [club],
    methods: ["tbank"],
    nextDate: calendar.nextDate,
    nextAmount: calendar.nextAmount,
    clubExpiry: expires,
  };
  const presentation = {
    id,
    digest: "0".repeat(64),
    edition: terms.edition,
    offer: id,
    amount,
    currency: "RUB" as const,
    title: offer.title,
    parts: offer.parts,
    restoration: null,
    change: null,
    expires,
    calendar,
    reminder: { channel: "email" as const, text: reminderDisclosure("email") },
    statement: acceptanceFor(terms).statement,
    permission: renewalPermission(club, calendar, expires),
    document: terms,
  };
  const order = {
    ...offer,
    offer: id,
    paid: true,
    issued: true,
    payments: 1,
    receipt: "issued" as const,
    state: "issued" as const,
    placed: now.toISOString(),
    paidAt: now.toISOString(),
  };
  const pages = {
    order: () =>
      offerPage(offer, [], buyer, null, "/account", presentation).replace(
        `data-offer="${id}"`,
        `$& data-preview="${link("paid")}"`,
      ),
    paid: () =>
      welcomePage(
        order,
        buyer,
        false,
        orderAgreementView({
          presentation,
          action: acceptanceFor(terms).action,
          shownAt: order.placed,
          actedAt: order.placed,
          paidAt: order.paidAt,
          consent: null,
        }),
      ).replace(
        'class="v4" href="/"',
        `class="v4" href="${link("subscription")}"`,
      ),
    subscription: () => subscription("active"),
    stopped: () => subscription("cancelled"),
  };
  const subscription = (state: "active" | "cancelled") =>
    subscriptionPage({
      data: { author: false, expires, items: [] },
      sub: {
        id,
        state,
        amount,
        months: 1,
        last4: "0000",
        prohibited: url.searchParams.get("card") === "none",
        reconciling: false,
        next_due: state === "active" ? expires : null,
      },
      restore: null,
      offers: [offer],
      orders: [order],
      cabinet: buyer,
    })
      .replace(`data-stop-renewal="${id}"`, `data-preview="${link("stopped")}"`)
      .replace(
        `data-refuse-charges="${id}"`,
        `data-preview="${link("stopped")}&amp;card=none"`,
      )
      .replaceAll(`href="/orders/${id}"`, `href="${link("paid")}"`)
      .replaceAll(`href="/offers/${id}"`, `href="${link("order")}"`);
  res.end(pages[step as keyof typeof pages]());
}
