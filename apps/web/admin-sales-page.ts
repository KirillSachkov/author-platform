import { tariffEditor } from "./tariff-form.js";
import { cadence, discountTerms, price } from "./orders.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import {
  methods,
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
} from "./admin-shell.js";
import type { CrmView } from "../../packages/contracts/crm.js";
import { plural } from "./cabinet-shell.js";
import { readCrm, refuse } from "./crm-api.js";
import {
  crmCard,
  crmHead,
  emptyCard,
  funnelRoute,
  meters,
  more,
  number,
  personLink,
  plainChart,
  share,
  sourceTitle,
  table,
  tiles,
  when,
} from "./crm-parts.js";
import { openPerson } from "./crm-people.js";
import { workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { linksRoute, serveLinks } from "./personal-links-page.js";
import { sendSupportCommand } from "./support-api.js";

type Period = "month" | "year";
type Report = CrmView<"sales">;

// A column of a chart has room for a few characters.
const compact = (amount: number) =>
  new Intl.NumberFormat("ru-RU", {
    notation: "compact",
    maximumFractionDigits: 1,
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
export async function readOffers(cookie: string) {
  return z
    .object({ offers: z.array(offer), methods: z.array(methods) })
    .parse(await read("offers", cookie));
}
/** Paid orders whose access has not been given yet. */
async function unissued(req: IncomingMessage) {
  const orders: SupportList["orders"] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 8; page++) {
    const reply = await sendSupportCommand(req, {
      action: "list",
      status: "paid",
      ...(cursor ? { cursor } : {}),
    });
    if (!reply.ok) throw new Error("Orders unavailable");
    const list = supportList.parse(await reply.json());
    orders.push(...list.orders);
    if (!list.nextCursor) break;
    cursor = list.nextCursor;
  }
  return orders.filter((o) => !o.issued && !o.refunded).length;
}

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
const signed = (n: number, unit = "") =>
  `${n < 0 ? "−" : "+"}${Math.abs(n)}${unit}`;

/** The chosen period and the one before it, summed over the months of the report. */
function salesTiles(report: Report, period: Period, waiting: number | null) {
  const total = (months: Report["months"]) =>
    months.reduce(
      (sum, m) => ({
        amount: sum.amount + m.amount,
        payments: sum.payments + m.payments,
        returned: sum.returned + m.returned,
      }),
      { amount: 0, payments: 0, returned: 0 },
    );
  const [year, month] = report.months.at(-1)!.month.split("-").map(Number) as [
    number,
    number,
  ];
  const inYear = (y: number) =>
    report.months.filter((m) => m.month.startsWith(y + "-"));
  const [current, previous, name] =
    period === "month"
      ? [
          total(report.months.slice(-1)),
          total(report.months.slice(-2, -1)),
          "к " + dative[(month + 10) % 12]!,
        ]
      : [total(inYear(year)), total(inYear(year - 1)), `к ${year - 1} году`];
  const change = (now: number, before: number, unit: "%" | "") =>
    before
      ? `${signed(unit ? Math.round((100 * (now - before)) / before) : now - before, unit)} ${name}`
      : "";
  return tiles([
    {
      label: "Выручка",
      value: price(current.amount),
      note: change(current.amount, previous.amount, "%"),
    },
    {
      label: "Платежи",
      value: number(current.payments),
      note: change(current.payments, previous.payments, ""),
    },
    { label: "Возвраты", value: number(current.returned) },
    {
      label: "Ждут выдачи",
      value: waiting === null ? "нет данных" : number(waiting),
      route: "/author/support/orders",
    },
  ]);
}
/** The author's own goal for a month, in rubles. It is set on the server, not in the code. */
function goalNote(month: number) {
  const goal = Number(process.env.CRM_REVENUE_GOAL ?? "");
  return Number.isSafeInteger(goal) && goal > 0
    ? `<div class="cr-after">${meters([{ title: `Цель на месяц – ${price(goal * 100)}`, value: month, label: share(month, goal * 100) || "0%" }], goal * 100)}</div>`
    : "";
}
function trends(view: Report) {
  const months = view.months.slice(-12).map(({ month, amount }) => {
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
  return `<div class="cr-split">${crmCard("Выручка по месяцам", plainChart("Выручка по месяцам", months) + goalNote(view.months.at(-1)?.amount ?? 0))}${crmCard("Откуда покупатели за всё время", sources)}</div>`;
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

function paymentsTable(url: URL, report: Report) {
  if (!report.payments.length) return '<p class="lead">Платежей пока нет.</p>';
  return table(
    "Последние платежи",
    [
      { title: "Кто" },
      { title: "Сумма", right: true },
      { title: "За что" },
      { title: "Откуда" },
      { title: "Когда" },
    ],
    report.payments.map((p) => [
      p.person ? personLink(url, p.person) : "–",
      `<span class="cr-nw">${price(p.amount)}</span>${p.refunded ? '<br><span class="badge err">Возврат</span>' : ""}`,
      `<a class="link cr-nw" href="/author/support/${p.order}">${h(p.title)}</a><span class="rts">${p.renewal ? "Продление" : "Новая покупка"}</span>`,
      `<span class="cr-nw">${h(p.source ? sourceTitle(report, p.source) : "Неизвестно")}</span>`,
      `<span class="mut cr-nw">${when(p.at)}</span>`,
    ]),
  );
}

export async function serveSales(req: IncomingMessage, res: ServerResponse) {
  const cookie = req.headers.cookie ?? "";
  const url = new URL(req.url ?? "/author/payments", "http://localhost");
  if (url.searchParams.get("links") === "1") return serveLinks(req, res, url);
  if (url.searchParams.get("courses") === "1") {
    const reply = await get("course-sales", cookie);
    if (reply.status === 401 || reply.status === 403)
      return refuse(res, reply.status);
    const sales = reply.ok
      ? await reply
          .json()
          .then((data) => courseSales.parse(data))
          .catch(() => null)
      : null;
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
  const [crm, waiting, catalog, sales, drawer] = await Promise.all([
    readCrm(cookie, { action: "sales" }),
    unissued(req).catch(() => null),
    readOffers(cookie).catch(() => null),
    read("club-sales", cookie)
      .then((value) => clubSales.parse(value))
      .catch(() => null),
    openPerson(cookie, url),
  ]);
  if (crm === 401 || crm === 403) return refuse(res, crm);
  // The tariffs stay open for editing when the report fails.
  const report = typeof crm === "number" ? null : crm;
  const period = url.searchParams.get("period") === "year" ? "year" : "month";
  const month = adminDate(new Date().toISOString(), { month: "long" });
  sendAdmin(
    res,
    200,
    adminShell({
      title: "Продажи",
      active: "sales",
      scripts: ["/club.js", "/crm.js"],
      ...(report ? { context: report } : {}),
      body: `${crmHead("Продажи", `<a class="btn sm sec" href="${linksRoute}">Личные ссылки</a>` + periodSwitch("/author/payments", period, [month.charAt(0).toUpperCase() + month.slice(1), "Год"]))}
${
  report
    ? salesTiles(report, period, waiting) +
      trends(report) +
      crmCard(
        "Последние платежи",
        paymentsTable(url, report),
        more("/author/support/orders", "Все заказы"),
      )
    : emptyCard(
        "Не удалось загрузить отчёт",
        "Тарифы ниже работают. Обнови страницу позже.",
      )
}
<div class="sh"><h2 class="h2">Тарифы и цены</h2><a class="link" href="/author/payments?courses=1">Курсы</a></div><div class="rows">${catalog ? plans(catalog.offers) || emptyRow("Предложений пока нет.") : emptyRow("Не удалось загрузить предложения.")}</div><a class="btn sec auto" style="margin-top: 10px" href="#tariff">${workIcon("plus", 16)}Тариф клуба</a>${tariffEditor(sales)}${drawer}`,
    }),
  );
}
