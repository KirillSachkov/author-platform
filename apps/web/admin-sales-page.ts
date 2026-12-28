import { tariffEditor } from "./tariff-form.js";
import { cadence, discountTerms } from "./orders.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import {
  methods,
  payment,
  offer,
  recurringClub,
  courseSales,
  clubSales,
  extendedClubPlans,
} from "../../packages/contracts/commerce.js";
import {
  supportList,
  type SupportList,
} from "../../packages/contracts/support.js";
import {
  adminDate,
  adminHead,
  adminRow,
  adminShell,
  emptyRow,
  rowLink,
  sendAdmin,
  sendClosed,
} from "./admin-shell.js";
import type { CrmView } from "../../packages/contracts/crm.js";
import { plural } from "./cabinet-shell.js";
import { readCrm } from "./crm-api.js";
import {
  crmCard,
  emptyCard,
  funnelRoute,
  meters,
  plainChart,
  share,
} from "./crm-parts.js";
import { workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { sendSupportCommand } from "./support-api.js";

export type Payment = z.infer<typeof payment>;
type Order = SupportList["orders"][number];
type Period = "month" | "year";
// The list of confirmed payments ends at this number of the latest ones.
const paymentsLimit = 200;

// A column of a chart has room for a few characters.
const compact = (amount: number) =>
  new Intl.NumberFormat("ru-RU", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(amount / 100);
export const price = (amount: number) =>
  new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    minimumFractionDigits: amount % 100 ? 2 : 0,
  }).format(amount / 100);

const get = (path: string, cookie: string) =>
  fetch(new URL("/api/v1/commerce/" + path, process.env.API_URL), {
    headers: { cookie, ...extendedClubPlans },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
async function read(path: string, cookie: string): Promise<unknown> {
  const reply = await get(path, cookie);
  if (!reply.ok) throw new Error("Commerce unavailable");
  return reply.json();
}
export async function readPayments(cookie: string) {
  return z.array(payment).parse(await read("payments", cookie));
}
export async function readOffers(cookie: string) {
  return z
    .object({ offers: z.array(offer), methods: z.array(methods) })
    .parse(await read("offers", cookie));
}
export async function paidOrders(
  req: IncomingMessage,
  pages: number,
  status: "paid" | "refunded" = "paid",
) {
  const orders: Order[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < pages; page++) {
    const reply = await sendSupportCommand(req, {
      action: "list",
      status,
      ...(cursor ? { cursor } : {}),
    });
    if (!reply.ok) throw new Error("Orders unavailable");
    const list = supportList.parse(await reply.json());
    orders.push(...list.orders);
    if (!list.nextCursor) break;
    cursor = list.nextCursor;
  }
  return orders;
}
export async function readRefunded(req: IncomingMessage) {
  return new Set((await paidOrders(req, 8, "refunded")).map((o) => o.id));
}

// Months of the Moscow calendar.
const offset = 3 * 3600000;
function moscow(now: Date) {
  const local = new Date(now.getTime() + offset);
  return { year: local.getUTCFullYear(), month: local.getUTCMonth() };
}
export function since(now: Date, monthsBack: number) {
  const { year, month } = moscow(now);
  return new Date(Date.UTC(year, month - monthsBack, 1) - offset);
}
export function inPeriod(payments: Payment[], from: Date, to?: Date) {
  return payments.filter((p) => {
    const at = Date.parse(p.confirmed_at);
    return at >= from.getTime() && (!to || at < to.getTime());
  });
}
function covered(payments: Payment[], from: Date) {
  const oldest = payments.at(-1);
  return (
    payments.length < paymentsLimit ||
    (oldest !== undefined && Date.parse(oldest.confirmed_at) < from.getTime())
  );
}
const total = (payments: Payment[], refunded: Set<string>) =>
  payments
    .filter((p) => !refunded.has(p.order_id))
    .reduce((sum, p) => sum + p.amount, 0);

const dative = [
  "январю",
  "февралю",
  "марту",
  "апрелю",
  "маю",
  "июню",
  "июлю",
  "августу",
  "сентябрю",
  "октябрю",
  "ноябрю",
  "декабрю",
];
export interface Kpi {
  label: string;
  value: string;
  change?: string;
}
export const kpis = (items: Kpi[]) =>
  items.length
    ? `<div class="g4 m2" style="margin-top: 18px">${items.map((k) => `<div class="card kpi"><span class="rts">${h(k.label)}</span><span class="kv">${h(k.value)}</span>${k.change ? `<span class="kd${k.change.startsWith("−") ? " neg" : ""}">${h(k.change)}</span>` : ""}</div>`).join("")}</div>`
    : "";
const signed = (n: number, unit = "") =>
  `${n < 0 ? "−" : "+"}${Math.abs(n)}${unit}`;

export function salesKpis(
  payments: Payment[],
  refunded: Set<string>,
  period: Period,
  now: Date,
): Kpi[] {
  const { year, month } = moscow(now);
  const step = period === "month" ? 1 : 12;
  const from = period === "month" ? since(now, 0) : since(now, month);
  const before = since(now, (period === "month" ? 0 : month) + step);
  const current = inPeriod(payments, from);
  const previous = inPeriod(payments, before, from);
  const known = covered(payments, from);
  const compare = known && covered(payments, before) && previous.length > 0;
  const name =
    period === "month"
      ? "к " + (dative[(month + 11) % 12] ?? "")
      : `к ${year - 1} году`;
  const revenue = total(current, refunded);
  const past = total(previous, refunded);
  const note = known ? {} : { change: "по последним 200 платежам" };
  return [
    {
      label: "Выручка",
      value: price(revenue),
      ...(compare && past
        ? {
            change: `${signed(Math.round((100 * (revenue - past)) / past), "%")} ${name}`,
          }
        : note),
    },
    {
      label: "Платежи",
      value: String(current.length),
      ...(compare
        ? { change: `${signed(current.length - previous.length)} ${name}` }
        : {}),
    },
  ];
}
/** The author's own goal for a month, in rubles. It is set on the server, not in the code. */
function goalNote(month: number) {
  const goal = Number(process.env.CRM_REVENUE_GOAL ?? "");
  return Number.isSafeInteger(goal) && goal > 0
    ? `<p class="fine">Цель на месяц – ${price(goal * 100)}, сделано ${share(month, goal * 100)}.</p>`
    : "";
}
function trends(view: CrmView<"sales">) {
  const months = view.months.map(({ month, amount }) => {
    const at = month + "-15T12:00:00Z";
    return {
      label: adminDate(at, { month: "short" }).slice(0, 3),
      title: `${adminDate(at, { month: "long", year: "numeric" })} – ${price(amount)}`,
      value: amount,
      shown: compact(amount),
    };
  });
  const sources = view.sources.length
    ? meters(
        view.sources.map((s) => ({
          title: s.title,
          value: s.amount,
          label: `${price(s.amount)} · ${plural(s.buyers, ["покупатель", "покупателя", "покупателей"])}`,
          ...(s.source ? { route: funnelRoute(s.source) } : {}),
        })),
      )
    : '<p class="lead">Здесь появится, из каких воронок пришли покупатели.</p>';
  return `<div class="cr-split">${crmCard("Выручка по месяцам", plainChart("Выручка по месяцам", months) + goalNote(view.months.at(-1)?.amount ?? 0))}${crmCard("Откуда покупатели", sources)}</div>`;
}
export function periodSwitch(
  route: string,
  period: Period,
  [month, year]: [string, string],
) {
  const item = (key: Period, label: string) =>
    `<a class="segb${period === key ? " on" : ""}" style="padding: 0 12px" href="${route}${key === "year" ? "?period=year" : ""}"${period === key ? ' aria-current="true"' : ""}>${label}</a>`;
  return `<span class="seg" style="flex: none" role="group" aria-label="Период">${item("month", month)}${item("year", year)}</span>`;
}

const planPrice = (o: z.infer<typeof offer>) => {
  const club = o.parts.find((p) => p.kind === "club");
  if (club?.discount?.periods && recurringClub(o.parts))
    return discountTerms(club, o.amount);
  const prefix = price(o.amount) + " · ";
  if (club)
    return (
      prefix +
      (club.months === null
        ? "бессрочно"
        : recurringClub(o.parts)
          ? cadence(club.months)
          : `на ${club.months} мес.`) +
      (club.discount ? ". " + discountTerms(club, o.amount) : "")
    );
  const days = o.parts[0]?.days;
  return (
    prefix + (days === null || days === undefined ? "навсегда" : `${days} дн.`)
  );
};
function plans(offers: z.infer<typeof offer>[]) {
  return offers
    .map((o) => {
      const club = o.parts.some((p) => p.kind === "club");
      return adminRow({
        icon: club ? "crown" : "grid",
        tone: club ? "gold" : "",
        title: h(o.title),
        sub: h(planPrice(o)),
        route: "/offers/" + o.id,
        aside: rowLink("Открыть"),
      });
    })
    .join("");
}

function courseSettings(sales: z.infer<typeof courseSales> | null) {
  if (!sales) return emptyRow("Не удалось загрузить настройки курсов.");
  if (!sales.length) return emptyRow("Предложений курсов пока нет.");
  return `<div class="sh"><h2 class="h2">Продажи курсов</h2><a class="link" href="/author/club">Состав клуба</a></div>
    ${sales
      .map(
        (c) => `<section class="card adm-form"><h3 class="h2">${h(c.title)}</h3>
      <p>Отдельная продажа ${c.selling ? "открыта" : "остановлена"} для всех предложений курса. Выданные права сохраняются.</p>
      <button class="btn sec" data-course-sale="${c.course}" data-enable="${!c.selling}">${c.selling ? "Остановить" : "Возобновить"} продажу</button>
      ${c.offers
        .filter((o) => o.members !== null)
        .map(
          (o) => `<div><p>${h(o.title)} · ${price(o.amount)}</p>
      <p>Участникам клуба ${o.members ? "доступна отдельная покупка" : "доступно только открытие курса"}${!c.selling ? " после возобновления продажи" : ""}.</p>
      <button class="btn sec" data-member-sale="${o.id}" data-enable="${!o.members}">${o.members ? "Скрыть" : "Разрешить"} покупку навсегда</button></div>`,
        )
        .join("")}
      <p class="fine" data-sale-status role="status"></p></section>`,
      )
      .join("")}`;
}

function paymentsTable(
  payments: Payment[],
  orders: Map<string, Order>,
  refunded: Set<string> | null,
) {
  const cols = "--cols: 1fr 1.6fr 1.4fr 1fr auto";
  if (!payments.length)
    return `<div class="rows">${emptyRow("Платежей пока нет.")}</div>`;
  const rows = payments
    .map((p) => {
      const order = orders.get(p.order_id);
      const date = adminDate(p.confirmed_at);
      const what = order?.title ?? "Заказ " + p.order_id.slice(0, 8);
      const state = refunded?.has(p.order_id)
        ? '<span class="badge err">Возврат</span>'
        : '<span class="badge ok">Оплачено</span>';
      return `<a class="tr" style="${cols}" href="/author/support/${p.order_id}" title="${h(`Заказ ${p.order_id} · ${p.connection} · ${p.external_id}`)}"><span class="c4 hide-m">${date}</span><span class="tcell"><span class="rt"><span class="rtt adm-cut">${h(order?.email ?? p.order_id)}</span><span class="rts only-m">${h(what)} · ${date} · ${price(p.amount)}</span></span></span><span class="c2 hide-m">${h(what)}</span><span class="c3 hide-m">${price(p.amount)}</span>${state}</a>`;
    })
    .join("");
  return `<div class="tbl"><div class="tr th" style="${cols}"><span>Дата</span><span>Кто</span><span>Что</span><span>Сумма</span><span>Статус</span></div>${rows}</div>`;
}

export async function serveSales(req: IncomingMessage, res: ServerResponse) {
  const cookie = req.headers.cookie ?? "";
  const reply = await get("payments", cookie);
  if (!reply.ok) {
    sendClosed(
      res,
      reply.status === 401 || reply.status === 403 ? reply.status : 503,
      "Требуется доступ автора.",
    );
    return;
  }
  const url = new URL(req.url ?? "/author/payments", "http://localhost");
  if (url.searchParams.get("courses") === "1") {
    await reply.body?.cancel();
    const sales = await read("course-sales", cookie)
      .then((data) => courseSales.parse(data))
      .catch(() => null);
    sendAdmin(
      res,
      sales ? 200 : 503,
      adminShell({
        title: "Продажи курсов",
        active: "sales",
        narrow: true,
        scripts: ["/club.js"],
        body:
          adminHead(
            "Продажи",
            '<a class="link" href="/author/payments">Все платежи</a>',
          ) + courseSettings(sales),
      }),
    );
    return;
  }
  const payments = z.array(payment).parse(await reply.json());
  const [orders, refunded, catalog, sales, crm] = await Promise.all([
    paidOrders(req, 8).catch(() => null),
    readRefunded(req).catch(() => null),
    readOffers(cookie).catch(() => null),
    read("club-sales", cookie)
      .then((value) => clubSales.parse(value))
      .catch(() => null),
    readCrm(cookie, { action: "sales" }),
  ]);
  const report = typeof crm === "number" ? null : crm;
  const now = new Date();
  const period = url.searchParams.get("period") === "year" ? "year" : "month";
  const month = adminDate(now.toISOString(), { month: "long" });
  // Purchases of the chosen period that were returned later.
  const returned =
    refunded &&
    inPeriod(
      payments,
      since(now, period === "year" ? moscow(now).month : 0),
    ).filter((p) => refunded.has(p.order_id)).length;
  const inactive = orders?.filter((o) => !o.issued && !o.refunded).length;
  sendAdmin(
    res,
    200,
    adminShell({
      title: "Продажи",
      active: "sales",
      scripts: ["/club.js"],
      ...(report ? { context: report } : {}),
      body: `${adminHead("Продажи", periodSwitch("/author/payments", period, [month.charAt(0).toUpperCase() + month.slice(1), "Год"]))}
${kpis([...(refunded ? salesKpis(payments, refunded, period, now) : []), { label: "Возвраты", value: String(returned ?? "нет данных") }, { label: "Ждут выдачи", value: String(inactive ?? "нет данных") }])}
<div style="margin-top: 16px">${report ? trends(report) : emptyCard("Не удалось загрузить отчёт", "Платежи и тарифы ниже работают. Обнови страницу позже.")}</div>
<div class="two" style="margin-top: 28px"><div><div class="sh" style="margin-top: 0"><h2 class="h2">Платежи</h2><a class="link" href="/author/support/orders">Все заказы</a></div>${paymentsTable(payments, new Map((orders ?? []).map((o) => [o.id, o])), refunded)}</div>
<div class="aside"><div class="sh" style="margin-top: 0"><h2 class="h2">Тарифы и цены</h2><a class="link" href="/author/payments?courses=1">Курсы</a></div><div class="rows">${catalog ? plans(catalog.offers) || emptyRow("Предложений пока нет.") : emptyRow("Не удалось загрузить предложения.")}</div><a class="btn sec" style="margin-top: 10px" href="#tariff">${workIcon("plus", 16)}Тариф клуба</a>${tariffEditor(sales)}</div></div>`,
    }),
  );
}
