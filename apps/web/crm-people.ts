import type { IncomingMessage, ServerResponse } from "node:http";
import {
  noSource,
  peopleFilter,
  peoplePage,
  personId,
  type CrmCommand,
  type CrmView,
  type Person,
} from "../../packages/contracts/crm.js";
import { sourceTag } from "../../packages/contracts/funnels.js";
import { adminDate, adminShell, sendAdmin } from "./admin-shell.js";
import { plural } from "./cabinet-shell.js";
import { readCrm, refuse } from "./crm-api.js";
import {
  avatar,
  reachBadge,
  crmHead,
  crossIcon,
  facts,
  funnelRoute,
  number,
  personHandle,
  personLink,
  personTitle,
  sourceTitle,
  stageBadge,
  table,
  tiles,
  when,
} from "./crm-parts.js";
import { price } from "./orders.js";
import { eventLabels } from "./event-page.js";
import { workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

type Audience = Extract<CrmCommand, { action: "people" }>["audience"];
type Filter = NonNullable<Extract<CrmCommand, { action: "people" }>["filter"]>;
const filterNames: Record<Filter, string> = {
  reachable: "Можно писать",
  left: "Отписались",
  blocked: "Заблокировали",
  opened: "Открыли материал",
  account: "Есть на сайте",
  subscriber: "Платят за клуб",
  full: "Полный доступ",
  ending: "Закончится за неделю",
  telegram: "С Telegram",
  email: "С почтой",
  imported: "Из Inside",
  active: "Активны за неделю",
};
const offered: Record<Audience, Filter[]> = {
  bot: ["reachable", "left", "blocked", "opened", "account", "active"],
  site: ["active", "telegram", "email", "subscriber", "full", "imported"],
  club: ["subscriber", "full", "ending", "active"],
};

/** What the address asks for. An unknown value is ignored, not refused. */
export function peopleCommand(url: URL, audience: Audience, source?: string) {
  const query = url.searchParams;
  const filter = peopleFilter.safeParse(query.get("filter")).data;
  const page = Number(query.get("page") ?? "1");
  return {
    action: "people" as const,
    audience,
    query: (query.get("q") ?? "").trim().slice(0, 100),
    offset:
      Number.isInteger(page) && page > 0 && page < 10_000
        ? (page - 1) * peoplePage
        : 0,
    ...(filter ? { filter } : {}),
    ...(source ? { source } : {}),
  };
}
const link = (url: URL, changes: Record<string, string | null>) => {
  const target = new URL(url);
  target.searchParams.delete("person");
  for (const [name, value] of Object.entries(changes))
    if (value === null) target.searchParams.delete(name);
    else target.searchParams.set(name, value);
  return h(target.pathname + target.search);
};
export function peopleTools(
  url: URL,
  view: CrmView<"people">,
  audience: Audience,
) {
  const query = url.searchParams;
  const current = query.get("filter");
  const chip = (key: Filter | null, label: string, count: number) => {
    const on = key === current || (!key && !current);
    return `<a class="chip${on ? " on" : ""}" href="${link(url, { filter: key, page: null })}"${on ? ' aria-current="true"' : ""}>${label} <span class="cr-count">${number(count)}</span></a>`;
  };
  const kept = ["filter", "source"]
    .map((name) => [name, query.get(name)] as const)
    .filter(([, value]) => value)
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${name}" value="${h(value!)}">`,
    )
    .join("");
  return `<form class="cr-search" role="search" action="${h(url.pathname)}">${kept}<span class="inp ph">${workIcon("search", 18)}<input class="adm-in" type="search" name="q" value="${h(query.get("q") ?? "")}" maxlength="100" autocomplete="off" aria-label="Поиск человека" placeholder="Имя, @username или почта"></span><button class="adm-sr" type="submit">Найти</button></form>
<nav class="chips cr-chips" aria-label="Кого показать">${chip(null, "Все", view.total)}${offered[audience].map((key) => chip(key, filterNames[key], view.counts[key] ?? 0)).join("")}</nav>`;
}
function clubPlace({ club }: Person) {
  if (!club) return "";
  const term = club.until
    ? "до " + adminDate(club.until, longDate)
    : club.paid
      ? "навсегда"
      : "";
  return `${club.paid ? "Подписка" : "Полный доступ"} ${term}`.trim();
}
export function peopleTable(
  url: URL,
  view: CrmView<"people">,
  audience: Audience,
) {
  if (!view.rows.length)
    return `<div class="card cr-empty"><h2 class="h2">${view.total ? "Никого не нашли" : "Здесь пока никого нет"}</h2><p class="lead">${view.total ? "Измени поиск или фильтр." : "Люди появятся после первого входа."}</p></div>`;
  const from = (p: Person) =>
    `${h(p.entered ? sourceTitle(view, p.source) : p.imported ? "Перенос из Inside" : "Сайт")}<span class="rts cr-nw">${when(p.entered ?? p.registered)}</span>`;
  const columns = {
    bot: [
      { title: "Дошли до", cell: stageBadge },
      { title: "Рассылка", cell: reachBadge },
    ],
    site: [
      { title: "Дошли до", cell: stageBadge },
      { title: "Рассылка", cell: reachBadge },
    ],
    club: [
      { title: "Место", cell: clubPlace },
      { title: "Заплатили", cell: (p: Person) => price(p.paid) },
    ],
  }[audience];
  const rows = view.rows.map((p) => [
    personLink(url, p),
    from(p),
    ...columns.map((c) => c.cell(p)),
    `<span class="mut cr-nw">${when(p.active)}</span>`,
  ]);
  return `<section class="card cr-card cr-people">${table(
    "Люди",
    [
      { title: "Человек" },
      { title: "Откуда" },
      ...columns.map(({ title }) => ({ title })),
      { title: "Активность" },
    ],
    rows,
  )}${pageSteps(url, view)}</section>`;
}
/** Which part of a list this is, with links to its neighbours. */
export function pageSteps(
  url: URL,
  view: { offset: number; found: number; rows: unknown[] },
) {
  const page = view.offset / peoplePage + 1;
  const pages = Math.ceil(view.found / peoplePage);
  const step = (to: number, label: string) =>
    to >= 1 && to <= pages
      ? `<a class="btn sm sec" href="${link(url, { page: to === 1 ? null : String(to) })}">${label}</a>`
      : "";
  return `<nav class="cr-pages" aria-label="Страницы списка"><span class="rts">${number(view.offset + 1)}–${number(view.offset + view.rows.length)} из ${number(view.found)}</span>${step(page - 1, "Назад")}${step(page + 1, "Дальше")}</nav>`;
}

const longDate = { day: "numeric", month: "long", year: "numeric" } as const;
const historyNames: Record<string, string> = {
  ...eventLabels,
  "material.delivered": "Материал получен",
  "bot.subscribed": "Подписка на сообщения",
  "material.opened": "Материал открыт",
  "account.linked": "Вход на сайт через Telegram",
};
function history(view: CrmView<"person">) {
  if (!view.history.length) return '<p class="fine">Событий пока нет.</p>';
  return `<ol class="cr-path">${view.history
    .map(
      (e) =>
        `<li><span><b>${h(historyNames[e.kind] ?? e.kind)}</b>${e.title || e.source ? `<span class="rts">${h(e.title ?? sourceTitle(view, e.source))}</span>` : ""}</span><time class="rts" datetime="${h(e.at)}">${when(e.at)}</time></li>${e.skipped ? `<li class="cr-skip"><span class="rts">Ещё ${plural(e.skipped, ["событие", "события", "событий"])}</span></li>` : ""}`,
    )
    .join("")}</ol>`;
}
/** The card of one person over the list. Without a script it opens and closes by links. */
export function personDrawer(url: URL, view: CrmView<"person">) {
  const p = view.person;
  const close = link(url, {});
  const chat = p.username
    ? `<a class="btn pri auto" href="https://t.me/${encodeURIComponent(p.username)}" target="_blank" rel="noopener noreferrer">${workIcon("tg", 18)}Открыть в Telegram</a>`
    : "";
  const access = p.account
    ? `<a class="btn sec auto" href="/author/support/students/${encodeURIComponent(p.account)}">Доступ и заказы</a>`
    : "";
  const rows: (readonly [string, string])[] = [
    [
      "Первый источник",
      p.source
        ? `<a class="link" href="${h(funnelRoute(p.source))}">${h(sourceTitle(view, p.source))}</a>`
        : p.imported
          ? "Перенос из Inside"
          : "Сайт",
    ],
    ...(p.sources.length > 1
      ? [
          [
            "Другие воронки",
            h(
              p.sources
                .filter((s) => s !== p.source && s !== noSource)
                .map((s) => sourceTitle(view, s))
                .join(", ") || "Обычный запуск",
            ),
          ] as const,
        ]
      : []),
    ["Впервые в боте", when(p.entered)],
    ["Аккаунт на сайте", p.registered ? "с " + when(p.registered) : "Нет"],
    ["Последняя активность", when(p.active)],
    ["Почта", p.email ? h(p.email) : "–"],
    ["Telegram", p.telegram ? h(p.telegram) : "–"],
    ["Клуб", clubPlace(p) || "Нет доступа"],
    ["Оплатили всего", price(p.paid)],
  ];
  return `<div class="cr-over" data-drawer><a class="cr-veil" href="${close}" tabindex="-1" aria-hidden="true"></a><aside class="cr-drawer" role="dialog" aria-modal="true" aria-labelledby="person-name" tabindex="-1"><div class="cr-who">${avatar(p)}<span><h2 class="h2" id="person-name">${h(personTitle(p))}</h2><span class="rts">${h(personHandle(p))}</span></span><a class="cr-close" data-close href="${close}" aria-label="Закрыть карточку">${crossIcon()}</a></div>
<div class="chips">${stageBadge(p)}${p.reach ? reachBadge(p) : ""}${p.imported ? '<span class="badge">Из Inside</span>' : ""}</div>
${chat || access ? `<div class="cr-actions">${chat}${access}</div>` : ""}
${facts(rows)}<h3 class="h2">Путь</h3>${history(view)}</aside></div>`;
}
/** The card asked for by the address, or nothing when there is no such person. */
export async function openPerson(cookie: string | undefined, url: URL) {
  const id = personId.safeParse(url.searchParams.get("person")).data;
  if (!id) return "";
  const view = await readCrm(cookie, { action: "person", id });
  return typeof view === "number" ? "" : personDrawer(url, view);
}

export async function servePeople(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  audience: "bot" | "site",
) {
  const cookie = req.headers.cookie;
  const source =
    sourceTag.safeParse(url.searchParams.get("source")).data ?? undefined;
  const [view, drawer] = await Promise.all([
    readCrm(cookie, peopleCommand(url, audience, source)),
    openPerson(cookie, url),
  ]);
  if (typeof view === "number") return refuse(res, view);
  const bot = audience === "bot";
  const title = bot ? "Подписчики бота" : "Участники";
  const inBot =
    (view.counts.reachable ?? 0) +
    (view.counts.left ?? 0) +
    (view.counts.blocked ?? 0);
  const summary = bot
    ? ""
    : tiles([
        { label: "Всего аккаунтов", value: number(view.total) },
        {
          label: "Активны за неделю",
          value: number(view.counts.active ?? 0),
          note: "на сайте или в боте",
        },
        {
          label: "С Telegram",
          value: number(view.counts.telegram ?? 0),
          note: `${number(inBot)} были в боте`,
        },
        {
          label: "С почтой",
          value: number(view.counts.email ?? 0),
          note: `${number(view.counts.imported ?? 0)} перенесены из Inside`,
        },
      ]);
  sendAdmin(
    res,
    200,
    adminShell({
      title,
      active: bot ? "subscribers" : "people",
      context: view,
      scripts: ["/crm.js"],
      body: `${crmHead(title)}${summary}${peopleTools(url, view, audience)}${peopleTable(url, view, audience)}${drawer}`,
    }),
  );
}
