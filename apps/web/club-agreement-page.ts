import { isDeepStrictEqual } from "node:util";
import {
  appliesTo,
  clubEdition,
  clubPresentation,
  clubEvidence,
  acceptanceFor,
  renewalCalendar,
  renewalPermission,
  reminderDisclosure,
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
export const currentDocument =
  '<a class="link" href="/club-terms">Условия клуба</a>';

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
    view.permission !== renewalPermission(club, schedule, !!change)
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
    view.expires?.slice(0, 10) !== item.clubExpiry?.slice(0, 10)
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
function expiry(when: string) {
  return when.slice(0, 10).split("-").reverse().join(".") + " (UTC)";
}
export function agreementForm(view: ClubPresentation) {
  const { id, digest, document: doc, calendar, edition, amount, offer } = view;
  const club = clubPart(view.parts)!;
  const { action } = acceptanceFor(doc, !!view.change);
  const label = offerLabel(view);
  const proof = {
    id,
    digest,
    edition,
    amount,
    action,
  };
  const title = view.change ? "Новая цена" : "К оплате";
  const acceptance =
    action === "accept"
      ? `<label class="pcons"><input type="checkbox" name="clubAcceptance" required autocomplete="off"><span>${label}</span></label>`
      : `<p class="club-statement">${label}</p>`;
  const permission =
    calendar && view.permission
      ? `<label class="pcons"><input type="checkbox" required autocomplete="off" name="consent" data-date="${calendar.nextDate}" data-amount="${calendar.nextAmount}" data-plan="${offer}"><span>${h(view.permission)} ${termLink(edition, "renewal", "Условия автопродления")}</span></label>`
      : "";
  const through = view.expires
    ? `<p>При оплате сегодня доступ до ${expiry(view.expires)}.</p>`
    : "";
  return `<section class="club-conditions" aria-label="Условия клуба" data-club-proof="${h(JSON.stringify(proof))}">
 <div><b>${title} · ${price(amount)}</b><p>${clubTerm(club.months)} · ${h(doc.composition)}</p>${through}</div>
 <p>${h(doc.telegram)} ${h(doc.limitations)}</p>
 ${view.reminder ? `<p>${h(view.reminder.text)}</p>` : ""}
 <p>Редакция ${edition} · ${termLink(edition, "seller", "Продавец")} · ${termLink(edition, "refund", "Возврат")}</p>
 ${acceptance}${permission}</section>`;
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
    bars: backBar("Клуб", "/club"),
    body: `<article class="page cpage narrow club-document"><h1 class="h1">Условия клуба</h1><p>Редакция ${doc.edition}</p>
 ${section("offer", "Оферта клуба", doc.offer)}
 ${section("membership", "Участие в клубе", [doc.composition, doc.telegram, doc.limitations].join("\n"))}
 ${doc.renewal ? section("renewal", "Автопродление", doc.renewal) : ""}
 ${section("refund", "Возврат", doc.refund)}
 ${section("seller", "Продавец", doc.seller)}
 <section><h2 class="h2">Поддержка</h2><p>Если нет доступа к кабинету, напиши на ${address(doc)}. Укажи номер заказа и что нужно сделать – отключить продление, запретить списания с карты или запросить возврат. Не присылай данные карты.</p></section></article>`,
  });
}

export function refusal(
  parent: string,
  prohibited?: boolean,
  last4?: string | null,
) {
  const card = last4 ? "Карта •••• " + last4 : "Сохранённый способ оплаты";
  return prohibited
    ? `<p>${card} · Списания запрещены</p>`
    : `<details class="club-request"><summary>Запретить списания с карты${last4 ? " •••• " + last4 : ""}</summary>
 <p>Остановим автопродление и больше не будем использовать эти реквизиты для подписки. Доступ сохранится до конца оплаченного срока. Если банк уже получил запрос, покажем результат после сверки.</p>
 <button type="button" class="btn btn-line" data-refuse-charges="${parent}">Запретить списания</button>
 <p role="status"></p></details>`;
}

function at(date: string) {
  return expiry(date).replace(" (UTC)", ", " + date.slice(11, 16) + " (UTC)");
}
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
  const data = clubEvidence.parse(await res.json());
  const {
    document: doc,
    edition,
    statement,
    permission,
    reminder,
  } = data.presentation;
  const { title, amount, parts, expires, calendar } = data.presentation;
  const club = clubPart(parts);
  if (!club) throw new Error("Club agreement is missing the plan");
  const signed =
    data.action === "accept" ? "Подтверждение условий" : "Переход к оплате";
  return `<details class="club-request" data-order-agreement><summary>Условия заказа · Редакция ${edition}</summary>
 <p>${termLink(edition, "offer", "Оферта клуба")} · ${termLink(edition, "refund", "Возврат")} · ${termLink(edition, "seller", "Продавец")}</p>
 <p>${h(title)} · ${clubTerm(club.months)}<br>Цена при согласии · ${price(amount)}</p>
 ${!calendar && club.discount ? `<p>${h(discountTerms(club, amount))}</p>` : ""}
 ${expires ? `<p>Доступ по расчёту на день показа · до ${expiry(expires)}</p>` : ""}
 <p>${h(doc.composition)} ${h(doc.telegram)} ${h(doc.limitations)}</p>
 <p>${h(statement)}</p>${permission ? `<p>${h(permission)} ${termLink(edition, "renewal", "Условия автопродления")}</p>` : ""}
 ${reminder ? `<p>${h(reminder.text)}</p>` : ""}
 <p>Показ условий · ${at(data.shownAt)}<br>${signed} · ${at(data.actedAt)}${data.paidAt ? `<br>Платёж подтверждён · ${at(data.paidAt)}` : ""}</p>
 <p>Поддержка · ${address(doc)}</p></details>`;
}

export async function orderAgreement(cookie: string, order: OrderView) {
  const controls = order.clubControls;
  if (!controls) return "";
  const { refundRequest: ticket, bindings } = controls;
  const refund = ticket
    ? `<p>Запрос на возврат №${ticket.number} · ${at(ticket.requestedAt)}</p>`
    : order.paid && order.state !== "refunded"
      ? `<details class="club-request"><summary>Запросить возврат</summary>
 <p>Передадим запрос об отказе от договора и возврате в поддержку. Она проверит заказ и сообщит расчёт. Автопродление можно отключить отдельно в <a class="link" href="/club#renewal-name">клубе</a>.</p>
 <button class="btn btn-line" type="button" data-request-refund="${order.id}">Отправить запрос на возврат</button><p role="status"></p></details>`
      : "";
  const text = await receipt(cookie, order.id).catch(
    () => "<p>Условия заказа временно недоступны. Обнови страницу.</p>",
  );
  const body =
    text +
    bindings.map((b) => refusal(b.parent, b.prohibited, b.last4)).join("") +
    refund;
  return body
    ? `<section class="club-conditions club-controls" aria-label="Действия по заказу">${body}</section>`
    : "";
}
