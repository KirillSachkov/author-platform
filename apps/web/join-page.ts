import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import { enrollmentView } from "../../packages/contracts/club-enrollment.js";
import { extendedClubPlans, offer } from "../../packages/contracts/commerce.js";
import { telegramLinkResult } from "../../packages/contracts/telegram.js";
import { sourceTag } from "../../packages/contracts/funnels.js";
import {
  cabinetOrNull,
  cabinetPage,
  isMember,
  pagePolicy,
} from "./cabinet-shell.js";
import { currentDocument } from "./club-agreement-page.js";
import { enrollmentNotice } from "./enrollment-page.js";
import { icon } from "./graphics.js";
import { clubLanding } from "./club-landing.js";
import { joinPrototype, variantOf } from "./join-prototype.js";
import { escapeHtml as h } from "./html.js";
import {
  clubPart,
  clubTerm,
  clubTariffs,
  price,
  tariffTerms,
  type Offer,
} from "./orders.js";

export const joinRoute = "/join";
const catalogue = z.object({
  offers: z.array(offer),
  enrollment: enrollmentView.optional(),
});
type Catalogue = z.infer<typeof catalogue>;

const contents = [
  ["book", "Курсы", "Все курсы клуба, включая новые"],
  ["doc", "Материалы", "Подборки к темам и проектам"],
  ["radio", "Эфиры", "Живые встречи с автором"],
  ["chat", "Сообщество", "Закрытая группа в Telegram"],
] as const;

function tariff(o: Offer, checked: boolean) {
  const club = clubPart(o.parts)!;
  return `<label class="jo-plan"><input type="radio" name="offer" value="${o.id}"${checked ? " checked" : ""}><span class="rt"><b>${clubTerm(club.months)}</b><span>${tariffTerms(o)}</span></span><strong>${price(o.amount)}</strong></label>`;
}
function plans(tariffs: Offer[], source: string, guest: boolean) {
  // A tariff being paid already stays: its page explains the state of that payment.
  const payable = tariffs.filter((o) => o.methods.length || o.renewalBlocked);
  if (!payable.length)
    return '<h2 class="h2">Оплата пока недоступна</h2><p class="lead">Тарифы появятся здесь, когда откроется набор.</p>';
  const tag = source
    ? `<input type="hidden" name="source" value="${h(source)}">`
    : "";
  const foreign = payable.some((o) => o.methods.includes("prodamus"));
  return `<form method="get" action="${joinRoute}"><fieldset><legend class="h2">${payable.length > 1 ? "Выбери срок" : "Срок"}</legend>${payable.map((o, i) => tariff(o, i === 0)).join("")}</fieldset>${tag}<button class="v4" type="submit">Вступить</button></form><p class="fine">${guest ? "Дальше вход через Telegram или почту и оплата картой" : "Дальше оплата картой"}${foreign ? ", российской или иностранной" : ""}.</p>`;
}
function joinPage(
  { offers, enrollment }: Catalogue,
  cabinet: Cabinet | null,
  source: string,
  changed: boolean,
) {
  const back = joinRoute + (source ? "?source=" + source : "");
  const closed =
    enrollment && enrollment.mode !== "open"
      ? enrollmentNotice(enrollment, cabinet ? undefined : back)
      : "";
  const body = `<div class="page jo">
  <header class="jo-top"><a class="logo" href="/">sachkov<span>.dev</span></a><a class="link" href="/account">${cabinet ? "Кабинет" : "Уже в клубе? Войти"}</a></header>
  <div class="jo-grid"><section class="jo-about"><span class="jo-crown">${icon("crown", 30)}</span><h1>Закрытый клуб</h1>${closed ? "" : "<p>Доступ открывается сразу после оплаты</p>"}<ul>${contents.map(([symbol, title, text]) => `<li>${icon(symbol, 20)}<span><b>${title}</b>${text}</span></li>`).join("")}</ul></section>
  <section class="jo-buy" aria-label="Вступление">${changed ? '<p class="jo-note" role="status">Тариф изменился. Выбери из действующих.</p>' : ""}${closed || plans(clubTariffs(offers), source, !cabinet) + currentDocument}</section></div></div>`;
  return cabinetPage({
    title: "Закрытый клуб",
    description:
      "Курсы, материалы, эфиры и закрытое сообщество. Доступ открывается сразу после оплаты.",
    cabinet,
    screen: "solo",
    body,
    scripts: closed ? ["/commerce.js"] : [],
  });
}

async function linked(cookie: string) {
  const reply = await fetch(
    new URL("/api/v1/auth/telegram/link", process.env.API_URL),
    { headers: { cookie }, signal: AbortSignal.timeout(5000) },
  );
  return (
    reply.ok && telegramLinkResult.parse(await reply.json()).telegramId !== null
  );
}

// The public way into the club for the bot, videos and any other link.
export async function serveJoin(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? joinRoute, "http://localhost");
  const cookie = req.headers.cookie ?? "";
  const go = (location: string) => {
    res.writeHead(303, { location }).end();
  };
  res.setHeader("Cache-Control", "private, no-store");
  const source = sourceTag.safeParse(url.searchParams.get("source")).data ?? "";
  const cabinet = await cabinetOrNull(cookie);
  // PROTOTYPE: members see it too.
  const variant = variantOf(url.searchParams.get("variant"));
  if (variant) {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.setHeader("Content-Security-Policy", pagePolicy);
    res.end(joinPrototype(variant, cabinet));
    return;
  }
  if (!url.searchParams.has("old")) {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.setHeader("Content-Security-Policy", pagePolicy);
    res.end(clubLanding(cabinet, cabinet ? await linked(cookie) : false));
    return;
  }
  if (isMember(cabinet)) {
    go(cabinet?.club.lifetime ? "/" : "/club");
    return;
  }
  const reply = await fetch(
    new URL("/api/v1/commerce/offers?enrollment=1", process.env.API_URL),
    {
      headers: { cookie, ...extendedClubPlans },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    },
  );
  if (!reply.ok) throw new Error("Offers unavailable");
  const data = catalogue.parse(await reply.json());
  const open = !data.enrollment || data.enrollment.mode === "open";
  const wanted = url.searchParams.get("offer");
  const chosen =
    open && wanted
      ? data.offers.find((o) => o.id === wanted && clubPart(o.parts))
      : undefined;
  if (chosen) {
    const checkout =
      "/offers/" + chosen.id + (source ? "?source=" + source : "");
    // Without a readable cabinet the checkout decides whether to ask for a sign-in.
    go(
      cabinet ? checkout : "/account?returnTo=" + encodeURIComponent(checkout),
    );
    return;
  }
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.setHeader("Content-Security-Policy", pagePolicy);
  res.end(
    joinPage(
      data,
      cabinet?.unavailable ? null : cabinet,
      source,
      open && Boolean(wanted),
    ),
  );
}
