import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { feedPath } from "../../packages/contracts/event-feed.js";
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
  const screen = url.pathname === "/author/events";
  const target = new URL(feedPath, process.env.API_URL);
  target.search = url.search;
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "GET") {
    res.writeHead(405).end();
    return;
  }
  const headers: Record<string, string> = { cookie: req.headers.cookie ?? "" };
  if (!screen && req.headers.authorization)
    headers.authorization = req.headers.authorization;
  const result = await fetch(target, { headers, redirect: "error" });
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
  const page = reply.parse(await result.json());
  const body =
    page.events
      .map(({ type, occurredAt, objects }) => {
        const details = Object.entries(objects)
          .filter(([key]) => fields[key])
          .map(
            ([key, value]) =>
              `<div class="sum"><dt class="mut">${h(fields[key]!)}</dt><dd>${h(Array.isArray(value) ? value.map((v) => ({ course: "Курс ", club: "Клуб ", community: "Сообщество " })[v.kind] + v.id).join(", ") : String(value))}</dd></div>`,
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
  const next = page.events.length
    ? `<a class="btn sec adm-after" href="/author/events?after=${page.nextCursor}">Продолжить чтение</a>`
    : "";
  sendAdmin(
    res,
    200,
    adminShell({
      title: "История событий",
      active: "settings",
      narrow: true,
      body: `<a class="link adm-back" href="/author/settings">${workIcon("back", 18)}Настройки</a>${adminHead("История событий")}<div class="adm-after">${body}</div>${next}`,
    }),
  );
}
