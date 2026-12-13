import { z } from "zod";
import { adminHead, adminShell, adminTitle } from "./admin-shell.js";
import { escapeHtml as h } from "./html.js";
const count = z.int().nonnegative();
const report = z.object({
  uniqueStarts: count,
  materialsDelivered: count,
  accessIssued: count,
  lessonOpens: count,
  programmeOpens: count,
  offerOpens: count,
  checkouts: count,
  refunds: count,
  repeatPayments: count,
  orders: z.array(
    z.object({
      order: z.uuid(),
      first: z.string().nullable(),
      last: z.string().nullable(),
    }),
  ),
  bySource: z.array(
    z.object({
      source: z.string(),
      views: count.nullable(),
      uniqueStarts: count,
      offerOpens: count,
    }),
  ),
  cohorts: z.array(
    z.object({
      month: z.string(),
      buyers: count,
      active: count,
      repeatBuyers: count,
    }),
  ),
  workshops: z.array(
    z.object({
      workshop: z.string(),
      registrations: count,
      botRegistrations: count,
      siteRegistrations: count,
      siteLiveClicks: count,
      botLiveClicks: count,
      botReplayClicks: count,
      siteReplayClicks: count,
      live: count,
      replay: count,
      liveClicks: count,
      replayClicks: count,
      offerClicks: count,
      attendees: count.nullable(),
      viewers: count.nullable(),
    }),
  ),
});
function card(title: string, values: Record<string, string | number | null>) {
  return `<article class="card adm-record"><h3 class="rtt">${h(title)}</h3><dl>${Object.entries(
    values,
  )
    .map(
      ([label, value]) =>
        `<div class="sum"><dt class="mut">${h(label)}</dt><dd>${h(String(value ?? "неизвестно"))}</dd></div>`,
    )
    .join("")}</dl></article>`;
}
export function salesPage(input: unknown) {
  const r = report.parse(input);
  const title = "От источника до покупки";
  return adminShell({
    title,
    active: "settings",
    narrow: true,
    scripts: ["/views.js"],
    body: `
 <a class="link adm-back" href="/author/events">История событий</a>
 ${adminHead(title)}
 ${card("За всё время", { "Уникальные контакты в боте": r.uniqueStarts, "Материалы приняты Telegram": r.materialsDelivered, "Открытия предложений": r.offerOpens, "Начатые заказы": r.checkouts, Покупки: r.orders.length, "Возвраты платежей": r.refunds, "Выдачи доступа": r.accessIssued, "Открытия программ": r.programmeOpens, "Открытия уроков": r.lessonOpens, "Повторные оплаты клуба": r.repeatPayments })}
 ${adminTitle("Источники")}
 <form id="manual-views" class="card adm-record"><label>Метка ролика <input name="source" required maxlength="29" class="input"></label><label>Всего просмотров <input type="number" class="input" min="0" required name="views"></label>
 <button class="btn" type="submit">Записать просмотры</button><output role="status"></output><p class="mut">Новое число заменит прежний итог по метке.</p></form>
 ${r.bySource.map((s) => card(s.source, { "Просмотры ролика": s.views, "Уникальные старты бота": s.uniqueStarts, "Открытия предложения": s.offerOpens })).join("")}
 ${r.workshops.length ? adminTitle("Практикумы") : ""}
 ${r.workshops.map((w) => card(w.workshop, { Регистрации: w.registrations, "Из бота": w.botRegistrations, "С сайта": w.siteRegistrations, "Выбрали эфир": w.live, "Выбрали запись": w.replay, "К эфиру из бота": w.botLiveClicks, "К эфиру с сайта": w.siteLiveClicks, "К записи из бота": w.botReplayClicks, "К записи с сайта": w.siteReplayClicks, "Переходы к предложению": w.offerClicks, "Посетили эфир": w.attendees, "Посмотрели запись": w.viewers })).join("")}
 ${r.cohorts.length ? adminTitle("Клуб по месяцу первой оплаты (UTC)") : ""}
 ${r.cohorts.map((c) => card(c.month, { Покупатели: c.buyers, "Оплатили повторно": c.repeatBuyers, "С действующим доступом": c.active + " из " + c.buyers })).join("")}
 ${r.orders.length ? adminTitle("Источники заказов") : ""}
 ${r.orders.map((o) => card(o.order, { Первый: o.first, Последний: o.last })).join("")}`,
  });
}
