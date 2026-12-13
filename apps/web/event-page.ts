import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { readPostBody } from "./auth-proxy.js";
import { salesPage } from "./sales-report.js";
import {
  feedPath,
  viewsPath,
  contactPath,
  reportPath,
} from "../../packages/contracts/event-feed.js";
import {
  adminHead,
  adminShell,
  emptyRow,
  sendAdmin,
  sendClosed,
} from "./admin-shell.js";
import { workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

export const eventLabels: Record<string, string> = {
  "workshop.waitlisted": "Вступление в лист ожидания",
  "workshop.left": "Выход из листа ожидания",
  "workshop.registered": "Регистрация на практикум",
  "workshop.changed": "Смена формата участия",
  "workshop.live_clicked": "Переход к эфиру",
  "workshop.replay_clicked": "Переход к записи",
  "workshop.offer_clicked": "Переход к предложению",
  "workshop.scheduled": "Практикум запланирован",
  "workshop.rescheduled": "Практикум перенесён",
  "workshop.recorded": "Запись практикума доступна",
  "video.views_recorded": "Владелец записал просмотры",
  "bot.entered": "Вход в бот",
  "bot.chosen": "Выбор ветви",
  "bot.unsubscribed": "Отписка",
  "delivery.delivered": "Telegram принял отправку",
  "delivery.suppressed": "Отправка остановлена",
  "delivery.rejected": "Telegram отклонил отправку",
  "delivery.unknown": "Исход отправки неизвестен",
  "account.unlinked": "Привязка кабинета снята",
  "account.link_observed": "Подтверждена прежняя привязка кабинета",
  "access.issued_observed": "Подтверждена прежняя выдача",
  "account.linked": "Кабинет привязан",
  "offer.opened": "Открыто предложение",
  "checkout.started": "Начато оформление заказа",
  "payment.confirmed": "Платёж подтверждён",
  "purchase.confirmed": "Покупка подтверждена",
  "refund.confirmed": "Возврат подтверждён",
  "access.pending": "Выдача ожидается",
  "access.revoked": "Право отозвано",
  "access.restored": "Право восстановлено",
  "access.issued": "Доступ выдан",
  "programme.opened": "Открыта программа",
  "lesson.opened": "Открыт урок",
  "community.joined": "Подтверждено членство",
};
const fields: Record<string, string> = {
  workshop: "Практикум",
  choice: "Формат",
  views: "Просмотры ролика",
  contact: "Контакт",
  account: "Кабинет",
  source: "Источник",
  linkSource: "Метка ссылки",
  offer: "Предложение",
  order: "Заказ",
  payment: "Платёж",
  delivery: "Отправка",
  entryUpdate: "Номер входа",
  version: "Версия цепочки",
  step: "Шаг",
  lesson: "Урок",
  course: "Курс",
  community: "Сообщество",
  update: "Обновление бота",
  operation: "Операция",
  kind: "Вид отправки",
  attempt: "Попытка оплаты",
  targets: "Состав",
};
const reply = z.object({
  events: z.array(
    z.object({
      type: z.string(),
      occurredAt: z.iso.datetime(),
      objects: z.record(
        z.string(),
        z.union([
          z.string(),
          z.number(),
          z.array(
            z.object({
              kind: z.enum(["course", "community", "club"]),
              id: z.uuid(),
            }),
          ),
        ]),
      ),
    }),
  ),
  nextCursor: z.string().regex(/^\d+$/),
});

export async function serveEvents(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://localhost");
  const screen = url.pathname.startsWith("/author/");
  const report = url.pathname === "/author/events/report";
  const contact = url.pathname === "/author/events/contact";
  const path = screen
    ? report
      ? reportPath
      : contact
        ? contactPath
        : feedPath
    : url.pathname;
  const target = new URL(path, process.env.API_URL);
  target.search = url.search;
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== (path === viewsPath ? "POST" : "GET")) {
    res.writeHead(405).end();
    return;
  }
  const headers: Record<string, string> = { cookie: req.headers.cookie ?? "" };
  if (!screen && req.headers.authorization)
    headers.authorization = req.headers.authorization;
  let payload: string | undefined;
  if (path === viewsPath) {
    payload = await readPostBody(req, res);
    if (payload === undefined) return;
    headers["Content-Type"] = "application/json";
  }
  const result = await fetch(target, {
    headers,
    redirect: "error",
    ...(payload !== undefined ? { method: "POST", body: payload } : {}),
  });
  if (!screen) {
    res
      .writeHead(result.status, { "Content-Type": "application/json" })
      .end(await result.text());
    return;
  }
  if (!result.ok) {
    sendClosed(
      res,
      result.status === 401 || result.status === 403 ? result.status : 503,
    );
    return;
  }
  if (report) {
    sendAdmin(res, 200, salesPage(await result.json()));
    return;
  }
  const page = reply.parse(await result.json());
  const body =
    page.events
      .map(({ type, occurredAt, objects }) => {
        const details = Object.entries(objects)
          .filter(([key]) => fields[key])
          .map(
            ([key, value]) =>
              `<div class="sum"><dt class="mut">${h(fields[key]!)}</dt><dd>${key === "contact" && typeof value === "string" && !contact ? `<a class="link" href="/author/events/contact?contact=${encodeURIComponent(value)}">${h(value)}</a>` : h(Array.isArray(value) ? value.map((v) => ({ course: "Курс ", club: "Клуб ", community: "Сообщество " })[v.kind] + v.id).join(", ") : String(value))}</dd></div>`,
          )
          .join("");
        const money =
          typeof objects.amount === "number"
            ? `<span class="badge ok">${h(new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" }).format(objects.amount / 100))}</span>`
            : "";
        return `<article class="card adm-record"><div style="display: flex; gap: 12px; align-items: center"><span class="rt"><h2 class="rtt">${h(eventLabels[type] ?? type)}</h2><time class="rts" datetime="${h(occurredAt)}">${objects.timeBasis === "platformConfirmation" ? "Подтверждено платформой · " : ""}${h(new Date(occurredAt).toLocaleString("ru-RU", { timeZone: "UTC" }))} UTC</time></span>${money}</div><dl>${details}</dl></article>`;
      })
      .join("") ||
    `<div class="rows">${emptyRow("Новых событий пока нет.")}</div>`;
  const next =
    !contact && page.events.length
      ? `<a class="btn sec adm-after" href="/author/events?after=${page.nextCursor}">Продолжить чтение</a>`
      : "";
  const title = contact ? "История контакта" : "История событий";
  sendAdmin(
    res,
    200,
    adminShell({
      title,
      active: "settings",
      narrow: true,
      body: `<a class="link adm-back" href="/author/settings">${workIcon("back", 18)}Настройки</a>${adminHead(title, contact ? '<a class="link" href="/author/events">Все события</a>' : '<a class="btn sec" href="/author/events/report">Отчёт</a>')}<div class="adm-after">${body}</div>${next}`,
    }),
  );
}
