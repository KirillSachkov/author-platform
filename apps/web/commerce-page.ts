import { courseNavigation } from "./course-navigation.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import {
  monthlyClub,
  offer,
  offerBodyBytes,
  orderView,
  methods,
} from "../../packages/contracts/commerce.js";
import { readPostBody } from "./auth-proxy.js";
import { escapeHtml as h } from "./html.js";
const labels = {
  awaiting: "Ожидает оплаты",
  unknown: "Банк уточняет результат",
  failed: "Оплата отклонена",
  paid: "Оплачен, выдача в очереди",
  issued: "Покупка доступна",
  refunded: "Полный возврат подтверждён",
};
const price = (value: number) =>
  new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" }).format(
    value / 100,
  );
function layout(title: string, body: string) {
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${h(title)}</title><style>*{box-sizing:border-box}body{font:17px/1.55 system-ui;background:#faf8f3;color:#21352b;margin:0}main{max-width:44rem;padding:1.2rem;margin:auto}h1{font:2.6rem Georgia,serif}article{padding:1rem 0;border-top:1px solid #b9c4bb;overflow-wrap:anywhere}a{color:#19543e}button,select{font:inherit;padding:.55rem;max-width:100%;margin:.3rem .4rem .3rem 0}button{background:#215640;color:white;border:0;border-radius:.25rem}li{margin:.25rem 0}</style><main><nav><a href="/offers">Предложения</a> · <a href="/orders">Мои покупки</a> · <a href="/account">Кабинет</a></nav><h1>${h(title)}</h1>${body}<p role="status" aria-live="polite"></p></main><script type="module" src="/commerce.js"></script></html>`;
}
function coursesIn(item: z.infer<typeof offer>) {
  return item.parts.filter((part) => part.kind === "course");
}
function checkoutNavigation(items: z.infer<typeof offer>[]) {
  if (items.length !== 1 || !items[0]) return "";
  const courses = coursesIn(items[0]);
  if (courses.length > 1)
    return `<nav aria-label="Выбери программу курса"><h2>Выбери программу</h2><ul>${courses.map((part) => `<li><a href="/courses/${part.id}?published=1">${h(part.title)}</a></li>`).join("")}</ul></nav>`;
  return courses[0] ? courseNavigation(courses[0].id) : "";
}
function availableCourseLink(item: z.infer<typeof offer>, detailPath: string) {
  if (coursesIn(item).length > 1)
    return `<a href="${detailPath}/${item.id}">Выбрать программу «${h(item.title)}»</a>`;
  const course = item.parts.find((part) => part.id === item.openCourse);
  return `<a href="/courses/${item.openCourse}?published=1">Открыть курс «${h(course?.title ?? item.title)}»</a>`;
}
function summary(o: z.infer<typeof offer>) {
  const club = o.parts.find((p) => p.kind === "club");
  const term = (p: (typeof o.parts)[number]) =>
    club
      ? club.months + " мес."
      : p.days === null
        ? "бессрочно"
        : p.days + " дн.";
  return `<h2>${h(o.title)}</h2><p>${price(o.amount)} · ${club?.months === 1 ? "ежемесячная оплата картой" : "разовая оплата"}</p><ul>${o.parts.map((p) => `<li>${{ course: "Курс", community: "Сообщество", club: "Клуб" }[p.kind]} «${h(p.title)}» · ${term(p)}</li>`).join("")}</ul>${o.clubExpiry ? `<p>При оплате сегодня клуб будет доступен до ${new Date(o.clubExpiry).toLocaleDateString("ru-RU", { timeZone: "UTC" })}.</p>` : ""}`;
}
function choice(o: z.infer<typeof offer>) {
  const club = o.parts.find((p) => p.kind === "club");
  const monthly = monthlyClub(o.parts);
  if (monthly && !o.nextDate)
    return '<a href="/account" data-return>Войти для оплаты</a>';
  const date = o.nextDate;
  const consent =
    monthly && date
      ? `<label><input type="checkbox" required name="consent" data-date="${h(date)}" data-amount="${o.amount}"> Согласен на ежемесячное списание ${price(o.amount)}. Следующее списание ${h(date)} (UTC). Отключить автопродление можно в клубе.</label><br>`
      : "";
  const switchTerms =
    club && !monthly
      ? "<p>После подтверждения предоплаты ежемесячные списания прекратятся. Уже отправленный платёж будет учтён по результату банка.</p>"
      : "";

  return o.methods.length
    ? `${switchTerms}${consent}<label>Способ оплаты <select>${o.methods.map((m) => `<option value="${m}">${m === "tbank" ? "Карта · Т-Банк" : "Тестовая разовая оплата"}</option>`).join("")}</select></label><button>Перейти к оплате</button>`
    : "<p>Способы оплаты пока недоступны.</p>";
}
export async function serveCommerce(req: IncomingMessage, res: ServerResponse) {
  const path = new URL(req.url ?? "/", "http://localhost").pathname;
  res.setHeader("Cache-Control", "private, no-store");
  const callback =
    path === "/billing/tbank/notification" ||
    path === "/integrations/payments/test";
  const api = path.startsWith("/api/v1/commerce/");
  const get = (route: string) =>
    fetch(new URL("/api/v1/commerce/" + route, process.env.API_URL), {
      headers: { cookie: req.headers.cookie ?? "" },
      redirect: "error",
    });
  if (api || callback) {
    if (req.method !== "GET" && req.method !== "POST") {
      res.writeHead(405).end();
      return;
    }
    let body: string | undefined;
    if (req.method === "POST") {
      if (callback) {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const b of req as AsyncIterable<Buffer>) {
          size += b.length;
          if (size > 65536) {
            res.writeHead(413).end();
            return;
          }
          chunks.push(b);
        }
        body = Buffer.concat(chunks).toString("utf8");
      } else {
        body = await readPostBody(
          req,
          res,
          path === "/api/v1/commerce/offers" ? offerBodyBytes : 32768,
        );
        if (body === undefined) return;
      }
    }
    const r = await fetch(new URL(path, process.env.API_URL), {
      method: req.method,
      headers: {
        "content-type": "application/json",
        ...(callback
          ? {
              "x-payment-signature": String(
                req.headers["x-payment-signature"] ?? "",
              ),
            }
          : { cookie: req.headers.cookie ?? "" }),
      },
      ...(body === undefined ? {} : { body }),
      redirect: "error",
    });
    res
      .writeHead(r.status, {
        "content-type": callback ? "text/plain" : "application/json",
      })
      .end(await r.text());
    return;
  }
  if (req.method !== "GET") {
    res.writeHead(405).end();
    return;
  }
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
  );
  if (path === "/author/payments") {
    const r = await get("payments");
    if (!r.ok) {
      res
        .writeHead(r.status)
        .end(layout("Платежи", "Требуется доступ автора."));
      return;
    }
    const facts = z
      .array(
        z.object({
          order_id: z.uuid(),
          connection: methods,
          external_id: z.string(),
          amount: z.int(),
        }),
      )
      .parse(await r.json());
    res.end(
      layout(
        "Подтверждённые платежи",
        facts
          .map(
            (f) =>
              `<article>Заказ ${h(f.order_id)}<p>${price(f.amount)} · ${f.connection} · ${h(f.external_id)}</p></article>`,
          )
          .join("") || "Платежей пока нет.",
      ),
    );
    return;
  }
  const singleOffer = /^\/offers\/[\da-f-]{36}$/.test(path);
  const response = await get(
    singleOffer
      ? path.slice(1) + new URL(req.url ?? "/", "http://localhost").search
      : "offers",
  );
  if (response.status === 404) {
    res.writeHead(404).end(layout("Предложение не найдено", ""));
    return;
  }
  const catalog = z
    .object({ offers: z.array(offer), methods: z.array(methods) })
    .parse(await response.json());
  if (path === "/orders" || path.startsWith("/orders/")) {
    const r = await get("orders");
    if (!r.ok) {
      res
        .writeHead(r.status)
        .end(
          layout(
            "Мои покупки",
            `<a href="/account" data-return="${h(path)}">Войти в кабинет</a>`,
          ),
        );
      return;
    }
    const id = path.split("/")[2];
    const rows = z
      .array(orderView)
      .parse(await r.json())
      .filter((o) => !id || o.id === id);
    if (id && !rows.length) res.statusCode = 404;
    res.end(
      layout(
        "Мои покупки",
        (rows
          .map(
            (o) =>
              `<article><a href="/orders/${o.id}">Заказ ${o.id}</a>${summary(o)}<p>${labels[o.state]}</p>${
                o.issued
                  ? o.parts
                      .filter((p) => !id || p.kind !== "course")
                      .map((p) =>
                        p.kind === "club"
                          ? ""
                          : p.kind === "community"
                            ? `<a href="/communities/${p.id}">Открыть сообщество «${h(p.title)}»</a>`
                            : `<a href="/courses/${p.id}?published=1">Открыть программу «${h(p.title)}»</a>`,
                      )
                      .join(" ") +
                    (o.club ? ' <a href="/club">Открыть клуб</a>' : "")
                  : o.openCourse
                    ? id && coursesIn(o).length > 1
                      ? ""
                      : availableCourseLink(o, "/orders")
                    : o.paid || o.state === "unknown"
                      ? ""
                      : o.automatic
                        ? '<a href="/club">Выбрать тариф клуба</a>'
                        : `<form data-order="${o.id}">${choice(o)}</form>`
              }</article>`,
          )
          .join("") || "Покупок пока нет.") +
          (id ? checkoutNavigation(rows) : ""),
      ),
    );
    return;
  }
  const id = path.split("/")[2];
  const items = catalog.offers.filter((o) => !id || o.id === id);
  if (singleOffer && items[0]?.openCourse && coursesIn(items[0]).length === 1) {
    res
      .writeHead(303, {
        location: "/courses/" + items[0].openCourse + "?published=1",
      })
      .end();
    return;
  }
  if (id && !items.length) res.statusCode = 404;
  res.end(
    layout(
      "Предложения",
      (items
        .map((o) =>
          o.openCourse
            ? singleOffer
              ? summary(o)
              : `<article>${availableCourseLink(o, "/offers")}</article>`
            : `<article>${summary(o)}<form data-offer="${o.id}">${choice(o)}</form></article>`,
        )
        .join("") || "Доступных предложений пока нет.") +
        (singleOffer ? checkoutNavigation(items) : ""),
    ),
  );
}
