import type { IncomingMessage, ServerResponse } from "node:http";
import type { CrmView } from "../../packages/contracts/crm.js";
import { adminShell, sendAdmin } from "./admin-shell.js";
import { price } from "./admin-sales-page.js";
import { plural } from "./cabinet-shell.js";
import { readCrm, refuse } from "./crm-api.js";
import {
  appsNote,
  crmCard,
  crmHead,
  crmRoutes,
  funnelRoute,
  growthChart,
  meters,
  more,
  number,
  palette,
  share,
  stepOf,
  stepsChart,
  stepSwitch,
  tiles,
} from "./crm-parts.js";
import { escapeHtml as h } from "./html.js";

type Attention = CrmView<"overview">["attention"][number];
const notices: Record<
  Attention["kind"],
  { text: (count: number) => string; sub: string; route: string }
> = {
  delivery_waiting: {
    text: (n) =>
      plural(n, [
        "сообщение ждёт отправки",
        "сообщения ждут отправки",
        "сообщений ждут отправки",
      ]),
    sub: "Бот отправит их сам. Если число не падает, проверь диагностику.",
    route: "/author/diagnostics",
  },
  delivery_rejected: {
    text: (n) =>
      plural(n, [
        "сообщение не дошло",
        "сообщения не дошли",
        "сообщений не дошли",
      ]),
    sub: "Telegram отклонил отправку: бот заблокирован или аккаунт удалён.",
    route: crmRoutes.mail,
  },
  delivery_unknown: {
    text: (n) =>
      plural(n, [
        "сообщение с неизвестным исходом",
        "сообщения с неизвестным исходом",
        "сообщений с неизвестным исходом",
      ]),
    sub: "Telegram не подтвердил, дошли ли они.",
    route: crmRoutes.mail,
  },
  charge_declined: {
    text: (n) =>
      plural(n, [
        "списание за клуб не прошло",
        "списания за клуб не прошли",
        "списаний за клуб не прошли",
      ]),
    sub: "Банк отклонил продление.",
    route: crmRoutes.members,
  },
  club_ending: {
    text: (n) =>
      plural(n, [
        "место в клубе закончится за неделю",
        "места в клубе закончатся за неделю",
        "мест в клубе закончатся за неделю",
      ]),
    sub: "Автопродления у этих людей нет.",
    route: crmRoutes.members,
  },
  undecided: {
    text: (n) =>
      plural(n, [
        "человек без согласия на сообщения",
        "человека без согласия на сообщения",
        "человек без согласия на сообщения",
      ]),
    sub: "Они запустили бот, но рассылка им не придёт.",
    route: crmRoutes.subscribers + "?filter=undecided",
  },
};
const attention = (items: Attention[]) =>
  items.length
    ? `<ul class="cr-todo">${items
        .map(({ kind, count }) => {
          const { text, sub, route } = notices[kind];
          return `<li><a class="cr-open" href="${h(route)}">${h(text(count))}</a><span class="rts">${h(sub)}</span></li>`;
        })
        .join("")}</ul>`
    : `<p class="lead">Всё спокойно: сообщения доставлены, списания прошли.</p>`;

export async function serveOverview(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
) {
  const view = await readCrm(req.headers.cookie, { action: "overview" });
  if (typeof view === "number") return refuse(res, view);
  const { bot, accounts, revenue } = view;
  const step = stepOf(url.searchParams);
  const colour = palette(view.funnels);
  const sources = view.funnels
    .filter((f) => f.first)
    .sort((a, b) => b.first - a.first);
  sendAdmin(
    res,
    200,
    adminShell({
      title: "Обзор",
      active: "overview",
      context: view,
      body: `${crmHead("Обзор")}${tiles([
        {
          label: "Люди в боте",
          value: number(bot.people),
          note: `+${number(bot.today)} сегодня, +${number(bot.yesterday)} вчера`,
          route: crmRoutes.bot,
        },
        {
          label: "Аккаунты на сайте",
          value: number(accounts.total),
          note: `+${number(accounts.week)} новых за неделю, были ${number(accounts.active)}`,
          route: crmRoutes.people,
        },
        {
          label: "В клубе",
          value: number(view.members),
          note:
            view.enrollment === "open"
              ? "набор открыт"
              : view.enrollment === "waitlist"
                ? "открыт лист ожидания"
                : "набор закрыт",
          route: crmRoutes.members,
        },
        {
          label: "Выручка за месяц",
          value: price(revenue.month),
          note: `за прошлый ${price(revenue.previous)}`,
          route: crmRoutes.sales,
        },
      ])}<div class="cr-split"><div>${crmCard("Новые люди в боте", growthChart(view.growth, step, colour, view), stepSwitch(url, step))}
${crmCard("Путь от бота до клуба", stepsChart(view.steps) + appsNote(view.funnels, view.appsSince), more(crmRoutes.funnels, "По воронкам"))}</div>
<div>${crmCard("Обрати внимание", attention(view.attention))}
${crmCard(
  "Откуда пришли",
  sources.length
    ? meters(
        sources.map((f) => ({
          title: f.title,
          value: f.first,
          label: `${number(f.first)} · ${share(f.first, bot.people)}`,
          colour: colour(f.source),
          route: funnelRoute(f.source),
        })),
      )
    : `<p class="lead">В бот ещё никто не заходил.</p>`,
)}</div></div>`,
    }),
  );
}
