import { isDeepStrictEqual } from "node:util";
import type { z } from "zod";
import {
  appliesTo,
  clubEdition,
  clubPresentation,
  clubEvidence,
  acceptanceFor,
  renewalCalendar,
  renewalPermission,
  permissionParts,
  sameTermDates,
  reminderDisclosure,
  refusalDisclosure,
  price,
  type ClubEdition,
  type ClubPresentation,
  type PresentationRequest,
} from "../../packages/contracts/club-agreement.js";
import type { OrderView } from "../../packages/contracts/commerce.js";
import { clubPart, clubTerm, discountTerms, type Offer } from "./orders.js";
import { escapeHtml as h } from "./html.js";
import { backBar, cabinetPage } from "./cabinet-shell.js";

export const noDocument =
  '<p class="empty" role="status">Условия оплаты пока недоступны. Обнови страницу позже.</p>';
export const clubDocumentLink = (edition?: number) =>
  `<a class="link" href="/club-terms${edition ? "/" + edition : ""}">Условия клуба</a>`;

export async function fetchPresentation(
  cookie: string,
  target: PresentationRequest,
) {
  if (!cookie) return;
  const response = await fetch(
    new URL("/api/v1/commerce/club-presentation", process.env.API_URL),
    {
      method: "POST",
      headers: { cookie, "Content-Type": "application/json" },
      body: JSON.stringify(target),
      signal: AbortSignal.timeout(5000),
      redirect: "error",
    },
  );
  if (!response.ok) return;
  const result = clubPresentation.safeParse(await response.json());
  if (!result.success) return;
  const view = result.data;
  const club = clubPart(view.parts);
  if (
    !club ||
    view.edition !== view.document.edition ||
    !appliesTo(view.document, club)
  )
    return;
  if ("offer" in target && target.offer !== view.offer) return;
  const change =
    "parent" in target ? { parent: target.parent, due: target.due } : null;
  if (!isDeepStrictEqual(view.change, change)) return;
  if (view.statement !== acceptanceFor(view.document, !!change).statement)
    return;
  if (club.months === null || change ? view.expires !== null : !view.expires)
    return;
  const schedule = renewalCalendar(
    club,
    view.amount,
    (change?.due ?? view.expires)?.slice(0, 10) ?? null,
    !!change,
  );
  if (
    schedule === undefined ||
    !isDeepStrictEqual(schedule, view.calendar) ||
    view.permission !==
      renewalPermission(club, schedule, change?.due ?? view.expires, !!change)
  )
    return;
  if (
    schedule
      ? !view.reminder ||
        view.reminder.text !== reminderDisclosure(view.reminder.channel)
      : view.reminder !== null
  )
    return;
  return view;
}

export async function forCheckout(cookie: string, item: Offer | OrderView) {
  if (
    !clubPart(item.parts) ||
    !item.methods.length ||
    item.renewalBlocked ||
    (item.enrollment && item.enrollment.mode !== "open")
  )
    return;
  const target =
    "state" in item
      ? { order: item.id }
      : {
          offer: item.id,
          ...(item.restoration ? { restore: item.restoration.parent } : {}),
        };
  const view = await fetchPresentation(cookie, target).catch(() => undefined);
  if (
    !view ||
    view.title !== item.title ||
    view.amount !== item.amount ||
    view.currency !== item.currency ||
    !isDeepStrictEqual(view.parts, item.parts) ||
    view.offer !== ("state" in item ? item.offer : item.id) ||
    view.restoration !== (item.restoration?.parent ?? null) ||
    view.calendar?.nextDate !== item.nextDate ||
    view.calendar?.nextAmount !== item.nextAmount ||
    !sameTermDates(view.expires, item.clubExpiry)
  )
    return;
  return view;
}

function termLink(edition: number, anchor: string, title: string) {
  return `<a class="link" href="/club-terms/${edition}#${anchor}" target="_blank" rel="noopener">${h(title)}</a>`;
}
function address(doc: ClubEdition) {
  return `<a class="link" href="mailto:${h(doc.support)}">${h(doc.support)}</a>`;
}
function offerLabel(view: ClubPresentation) {
  const suffix = "оферту клуба";
  return (
    h(view.statement.slice(0, -suffix.length)) +
    termLink(view.edition, "offer", suffix)
  );
}
/** What stands behind the consent, one tap away: the native popover closes itself. */
export function more(id: string, title: string, paragraphs: string[]) {
  return {
    button: `<button type="button" class="pmore" popovertarget="${id}">Подробнее</button>`,
    text: `<div class="pmorebox" id="${id}" popover role="dialog" aria-label="${title}"><h2 class="h2">${title}</h2>${paragraphs.join("")}<button type="button" class="btn btn-line" popovertarget="${id}" popovertargetaction="hide">Закрыть</button></div>`,
  };
}
function permissionForm(view: ClubPresentation) {
  const { calendar, change, edition } = view;
  const club = clubPart(view.parts);
  const parts =
    club &&
    permissionParts(club, calendar, change?.due ?? view.expires, !!change);
  if (!calendar || !parts) return "";
  const details = more("renewal-more", "Автопродление", [
    view.refusedAt
      ? `<p data-refusal-notice>${h(refusalDisclosure(view.refusedAt))}</p>`
      : "",
    `<p>${h(parts.limits)}</p>`,
    view.reminder ? `<p>${h(view.reminder.text)}</p>` : "",
    `<p>${termLink(edition, "renewal", "Условия автопродления")}</p>`,
  ]);
  return `<label class="pcons"><input type="checkbox" required autocomplete="off" name="consent" data-date="${calendar.nextDate}" data-amount="${calendar.nextAmount}" data-plan="${view.offer}"><span>${h(parts.main)}<small>${h(parts.next)}. ${details.button}</small></span></label>${details.text}`;
}
export function agreementForm(view: ClubPresentation) {
  const { id, digest, document: doc, edition, amount } = view;
  const { action } = acceptanceFor(doc, !!view.change);
  const label = offerLabel(view);
  const proof = {
    id,
    digest,
    edition,
    amount,
    action,
  };
  const acceptance =
    action === "accept"
      ? `<label class="pcons"><input type="checkbox" name="clubAcceptance" required autocomplete="off"><span>${label}</span></label>`
      : `<p class="club-statement">${label}</p>`;
  return `<section class="club-conditions" aria-label="Условия клуба" data-club-proof="${h(JSON.stringify(proof))}">${view.change ? `<b>Новая цена · ${price(amount)}</b>` : ""}${acceptance}${permissionForm(view)}</section>`;
}

export async function serveDocument(edition: string | undefined) {
  const response = await fetch(
    new URL(
      "/api/v1/commerce/club-terms/" + (edition ?? "current"),
      process.env.API_URL,
    ),
    { redirect: "error", signal: AbortSignal.timeout(5000) },
  );
  if (response.status === 404) return;
  if (!response.ok) throw new Error("Club edition unavailable");
  const doc = clubEdition.parse(await response.json());
  if (edition && String(doc.edition) !== edition) return;
  const section = (anchor: string, title: string, content: string) =>
    `<section id="${anchor}"><h2 class="h2">${h(title)}</h2><p>${h(content)}</p></section>`;
  return cabinetPage({
    title: "Условия клуба",
    cabinet: null,
    screen: "solo",
    bars: backBar("Подписка", "/club"),
    body: `<article class="page cpage narrow club-document"><h1 class="h1">Условия клуба</h1><p>Редакция ${doc.edition}</p>
 ${section("offer", "Оферта клуба", doc.offer)}
 ${section("membership", "Участие в клубе", [doc.composition, doc.telegram, doc.limitations].join("\n"))}
 ${doc.renewal ? section("renewal", "Автопродление", doc.renewal) : ""}
 ${section("refund", "Возврат", doc.refund)}
 ${section("seller", "Продавец", doc.seller)}
 <section><h2 class="h2">Поддержка</h2><p>Если нет доступа к кабинету, напиши на ${address(doc)}. Укажи номер заказа и что нужно сделать – отключить продление, запретить списания с карты или запросить возврат. Не присылай данные карты.</p></section></article>`,
  });
}

export const savedCard = (last4?: string | null) =>
  last4 ? "Карта •••• " + last4 : "Сохранённая карта";
export const unlinking = {
  stops: "Автопродление остановится, новых списаний с этой карты не будет.",
  sent: "Если банк уже получил запрос на списание, покажем результат.",
};
export function refusal(
  parent: string,
  prohibited?: boolean,
  last4?: string | null,
) {
  const card = last4 ? "карту •••• " + last4 : "сохранённую карту";
  return prohibited
    ? `<p class="club-request-done">${savedCard(last4)} отвязана. Автопродление этой подписки выключено, новых списаний по ней не будет.</p>`
    : `<details class="club-request" data-refusal><summary>Отвязать ${card}</summary>
 <p>${unlinking.stops} Доступ сохранится до конца оплаченного срока. ${unlinking.sent}</p>
 <button type="button" class="btn btn-line" data-refuse-charges="${parent}">Отвязать</button>
 <p role="status"></p></details>`;
}

const moment = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Europe/Moscow",
  dateStyle: "long",
  timeStyle: "short",
});
const at = (date: string) => moment.format(new Date(date));
async function receipt(cookie: string, order: string) {
  const res = await fetch(
    new URL(
      "/api/v1/commerce/orders/" + order + "/club-agreement",
      process.env.API_URL,
    ),
    {
      headers: { cookie },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    },
  );
  if (res.status === 404) return "";
  if (!res.ok) throw new Error("Cannot read club agreement");
  return orderAgreementView(clubEvidence.parse(await res.json()));
}
export function orderAgreementView(data: z.infer<typeof clubEvidence>) {
  const { document: doc, edition, permission, refusedAt } = data.presentation;
  const { title, amount, parts, calendar, reminder } = data.presentation;
  const club = clubPart(parts);
  if (!club) throw new Error("Club agreement is missing the plan");
  const signed =
    data.action === "accept" ? "Условия приняты" : "Переход к оплате";
  const links = [
    termLink(edition, "offer", "Оферта"),
    permission ? termLink(edition, "renewal", "Автопродление") : "",
    termLink(edition, "refund", "Возврат"),
    termLink(edition, "seller", "Продавец"),
  ];
  return `<details class="club-request" data-order-agreement><summary>Условия заказа</summary>
 <p>${h(title)} · ${clubTerm(club.months)}<br>Цена при согласии · ${price(amount)}</p>
 ${!calendar && club.discount ? `<p>${h(discountTerms(club, amount))}</p>` : ""}
 ${permission && refusedAt ? `<p>В условиях до согласия: «${h(refusalDisclosure(refusedAt))}»</p>` : ""}${permission ? `<p>${h(permission)}</p>` : ""}${reminder ? `<p>${h(reminder.text)}</p>` : ""}
 <p>${signed} ${at(data.actedAt)}${data.paidAt ? `<br>Оплата подтверждена ${at(data.paidAt)}` : ""}</p>
 <p>${links.filter(Boolean).join(" · ")}</p>
 <p>Для возврата напиши на ${address(doc)} и укажи номер заказа.</p></details>`;
}

export async function orderAgreement(cookie: string, order: OrderView) {
  const controls = order.clubControls;
  if (!controls) return "";
  const { bindings } = controls;
  const text = await receipt(cookie, order.id).catch(
    () => "<p>Условия заказа временно недоступны. Обнови страницу.</p>",
  );
  const body =
    text +
    bindings.map((b) => refusal(b.parent, b.prohibited, b.last4)).join("");
  return body
    ? `<section class="club-conditions club-controls" aria-label="Действия по заказу">${body}</section>`
    : "";
}
