import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { feedPath } from "../../packages/contracts/event-feed.js";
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
  let body: string;
  if (result.ok) {
    const page = reply.parse(await result.json());
    body =
      page.events
        .map(({ type, occurredAt, objects }) => {
          const details = Object.entries(objects)
            .filter(([key]) => fields[key])
            .map(
              ([key, value]) =>
                `<dt>${h(fields[key]!)}</dt><dd>${h(Array.isArray(value) ? value.map((v) => ({ course: "Курс ", club: "Клуб ", community: "Сообщество " })[v.kind] + v.id).join(", ") : String(value))}</dd>`,
            )
            .join("");
          const money =
            typeof objects.amount === "number"
              ? `<p>${h(new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" }).format(objects.amount / 100))}</p>`
              : "";
          return `<article><time datetime="${h(occurredAt)}">${objects.timeBasis === "platformConfirmation" ? "Подтверждено платформой · " : ""}${h(new Date(occurredAt).toLocaleString("ru-RU", { timeZone: "UTC" }))} UTC</time><h2>${h(eventLabels[type] ?? type)}</h2>${money}<dl>${details}</dl></article>`;
        })
        .join("") || "<p>Новых событий пока нет.</p>";
    if (page.events.length)
      body += `<a href="/author/events?after=${page.nextCursor}">Продолжить чтение</a>`;
  } else
    body =
      result.status === 401
        ? '<a href="/account">Войти в кабинет автора</a>'
        : "<p>История недоступна.</p>";
  res
    .writeHead(result.status, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    })
    .end(
      `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>История событий</title><style>*{box-sizing:border-box}body{margin:0;background:#faf8f3;color:#21352b;font:1rem/1.5 system-ui}main{max-width:46rem;margin:auto;padding:1rem}article{border-top:1px solid #adbab3;padding:1rem 0}h1,h2{font-family:Georgia,serif}h2{margin:.3rem 0}dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:.2rem 1rem}dd{margin:0;overflow-wrap:anywhere}a{color:#19543e}time{font-size:.85rem}</style><main><a href="/account">Кабинет</a><h1>История событий</h1>${body}</main></html>`,
    );
}
