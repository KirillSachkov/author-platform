import {
  noSource,
  type CrmContext,
  type FunnelRow,
  type Growth,
  type Person,
} from "../../packages/contracts/crm.js";
import { plural } from "./cabinet-shell.js";
import { adminDate } from "./admin-shell.js";
import { workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

export const crmRoutes = {
  overview: "/author",
  bot: "/author/bot",
  funnels: "/author/bot/funnels",
  subscribers: "/author/bot/people",
  mail: "/author/bot/mail",
  people: "/author/people",
  learning: "/author/learning",
  members: "/author/members",
  waitlist: "/author/waitlist",
  sales: "/author/payments",
} as const;

export const number = (n: number) => n.toLocaleString("ru-RU");
export const share = (part: number, whole: number) => {
  if (!whole) return "";
  const value = (part / whole) * 100;
  return part && value < 10 && part !== whole
    ? value.toLocaleString("ru-RU", { maximumFractionDigits: 1 }) + "%"
    : Math.round(value) + "%";
};
const moment: Intl.DateTimeFormatOptions = {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
};
/** The time today, the word for yesterday, a date for the rest. */
export function when(at: string | null, now = new Date()) {
  if (!at) return "–";
  const day = (date: Date) =>
    date.toLocaleDateString("ru", { timeZone: "Europe/Moscow" });
  const time = adminDate(at, { hour: "2-digit", minute: "2-digit" });
  if (day(new Date(at)) === day(now)) return "сегодня, " + time;
  if (day(new Date(at)) === day(new Date(+now - 86_400_000)))
    return "вчера, " + time;
  return adminDate(
    at,
    Date.parse(at) > +now - 300 * 86_400_000
      ? moment
      : { day: "numeric", month: "short", year: "numeric" },
  );
}
export const sourceTitle = (context: CrmContext, source: string | null) =>
  source === null ? "–" : (context.titles[source] ?? source);

export const crmHead = (title: string, aside = "") =>
  `<header class="cr-head"><h1 class="h1">${h(title)}</h1>${aside}</header>`;
export const crmCard = (title: string, body: string, aside = "") =>
  `<section class="card cr-card"><div class="cr-title"><h2 class="h2">${h(title)}</h2>${aside}</div>${body}</section>`;
export const more = (route: string, label: string) =>
  `<a class="link" href="${h(route)}">${h(label)}</a>`;
export const emptyCard = (title: string, text: string) =>
  `<div class="card cr-empty"><h2 class="h2">${h(title)}</h2><p class="lead">${h(text)}</p></div>`;

export interface Tile {
  label: string;
  value: string;
  note?: string;
  route?: string;
}
export const tiles = (items: Tile[]) =>
  `<div class="cr-tiles">${items
    .map(({ label, value, note = "", route }) => {
      const tag = route ? "a" : "div";
      return `<${tag} class="card cr-tile"${route ? ` href="${h(route)}"` : ""}><span class="rts">${h(label)}</span><span class="cr-value">${h(value)}</span><span class="rts">${h(note)}</span></${tag}>`;
    })
    .join("")}</div>`;

export function facts(rows: (readonly [string, string])[]) {
  return `<dl class="cr-facts">${rows.map(([name, value]) => `<div><dt>${h(name)}</dt><dd>${value}</dd></div>`).join("")}</dl>`;
}

// Three largest sources keep their colours on every chart of a page. The rest is grey.
export function palette(funnels: FunnelRow[]) {
  const ranked = funnels
    .filter((f) => f.source !== noSource && f.first > 0)
    .sort((a, b) => b.first - a.first || a.source.localeCompare(b.source))
    .slice(0, 3)
    .map((f) => f.source);
  return (source: string) => {
    const place = ranked.indexOf(source);
    return "cr-c" + (place < 0 ? 0 : place + 1);
  };
}
type Colour = ReturnType<typeof palette>;
export const swatch = (colour: string) =>
  `<i class="cr-dot ${colour}" aria-hidden="true"></i>`;

function columns(
  items: {
    label: string;
    title: string;
    shown?: string;
    parts: { colour: string; value: number }[];
  }[],
  name: string,
) {
  const totals = items.map((i) => i.parts.reduce((n, p) => n + p.value, 0));
  const top = Math.max(...totals, 1);
  const peak = totals.indexOf(top);
  const shown = (i: number) =>
    totals[i]! > 0 &&
    // Two neighbouring labels would run into each other on a phone.
    (i === items.length - 1 ||
      (i === peak &&
        (!totals.at(-1) || items.length - 1 - i > items.length / 8)));
  return `<div class="cr-bars" role="img" aria-label="${h(name + ": " + items.map((i) => i.title).join("; "))}">${items
    .map(
      (item, i) =>
        `<div class="cr-col" title="${h(item.title)}">${shown(i) ? `<b>${h(item.shown ?? number(totals[i]!))}</b>` : ""}${item.parts
          .filter((p) => p.value)
          .map(
            (p) =>
              `<i class="${p.colour}" style="height:${((p.value / top) * 84).toFixed(2)}%"></i>`,
          )
          .join("")}</div>`,
    )
    .join(
      "",
    )}</div><div class="cr-labels" aria-hidden="true">${items.map((i) => `<span>${h(i.label)}</span>`).join("")}</div>`;
}
export function plainChart(
  name: string,
  items: { label: string; title: string; value: number; shown?: string }[],
) {
  return columns(
    items.map(({ value, ...item }) => ({
      ...item,
      parts: [{ colour: "cr-c1", value }],
    })),
    name,
  );
}
export type Step = "days" | "hours";
export const stepOf = (query: URLSearchParams): Step =>
  query.get("step") === "hours" ? "hours" : "days";
export function stepSwitch(url: URL, step: Step) {
  const item = (key: Step, label: string) => {
    const target = new URL(url);
    target.searchParams.delete("person");
    if (key === "hours") target.searchParams.set("step", key);
    else target.searchParams.delete("step");
    return `<a class="segb${key === step ? " on" : ""}" href="${h(target.pathname + target.search)}"${key === step ? ' aria-current="true"' : ""}>${label}</a>`;
  };
  return `<span class="seg cr-seg" role="group" aria-label="Шаг графика">${item("days", "14 дней")}${item("hours", "24 часа")}</span>`;
}
/** New people of the bot, coloured by the source that brought them. */
export function growthChart(
  growth: Growth,
  step: Step,
  colour: Colour,
  context: CrmContext,
) {
  const points = growth[step];
  const present = [...new Set(points.flatMap((p) => Object.keys(p.sources)))];
  const named = present.filter((s) => colour(s) !== "cr-c0");
  const rest = present.filter((s) => colour(s) === "cr-c0");
  const groups = [
    ...named
      .sort((a, b) => colour(a).localeCompare(colour(b)))
      .map((s) => ({
        title: sourceTitle(context, s),
        colour: colour(s),
        sources: [s],
      })),
    ...(rest.length
      ? [
          {
            title:
              rest.length === 1 ? sourceTitle(context, rest[0]!) : "Другие",
            colour: "cr-c0",
            sources: rest,
          },
        ]
      : []),
  ];
  if (!groups.length)
    return `<p class="lead">За ${step === "days" ? "две недели" : "сутки"} новых людей не было.</p>`;
  const items = points.map((point) => {
    const parts = groups.map((g) => ({
      title: g.title,
      colour: g.colour,
      value: g.sources.reduce((n, s) => n + (point.sources[s] ?? 0), 0),
    }));
    const total = parts.reduce((n, p) => n + p.value, 0);
    const date =
      step === "days"
        ? adminDate(point.at, { day: "numeric", month: "short" })
        : adminDate(point.at, { hour: "2-digit", minute: "2-digit" });
    return {
      label:
        step === "days"
          ? adminDate(point.at, { day: "numeric" })
          : adminDate(point.at, { hour: "2-digit" }),
      title: `${date} – ${total}${parts
        .filter((p) => p.value)
        .map((p) => `, ${p.title} ${p.value}`)
        .join("")}`,
      // The largest source stands on the axis.
      parts: parts.reverse(),
    };
  });
  const legend =
    groups.length > 1
      ? `<div class="cr-legend">${groups.map((g) => `<span>${swatch(g.colour)}${h(g.title)}</span>`).join("")}</div>`
      : "";
  return legend + columns(items, "Новые люди в боте");
}

const stepNames = [
  ["started", "Запустили бот"],
  ["received", "Получили материал"],
  ["opened", "Открыли"],
  ["account", "Есть на сайте"],
  ["bought", "Купили клуб"],
] as const;
export function stepsChart(steps: FunnelRow["steps"]) {
  return `<ol class="cr-steps">${stepNames
    .map(([key, label], i) => {
      const value = steps[key];
      if (value === null)
        return `<li class="cr-none"><b>–</b><span class="cr-step"></span><span class="cr-name">${label}</span><span class="rts">не считаем</span></li>`;
      const part = i ? share(value, steps.started) || "0%" : "все";
      return `<li><b>${number(value)}</b><span class="cr-step"><i style="height:${steps.started ? ((value / steps.started) * 100).toFixed(1) : 0}%"${value ? "" : " hidden"}></i></span><span class="cr-name">${label}</span><span class="rts">${part}</span></li>`;
    })
    .join("")}</ol>`;
}
export function meters(
  rows: {
    title: string;
    value: number;
    label?: string;
    colour?: string;
    route?: string;
  }[],
  whole?: number,
) {
  const top = whole ?? Math.max(...rows.map((r) => r.value), 1);
  return `<div class="cr-meters">${rows
    .map(({ title, value, label, colour, route }) => {
      const tag = route ? "a" : "div";
      return `<${tag}${route ? ` href="${h(route)}"` : ""}><span class="cr-line">${colour ? swatch(colour) : ""}<span>${h(title)}</span><b>${h(label ?? number(value))}</b></span><span class="cr-meter"><i class="${colour ?? "cr-c1"}" style="width:${Math.min((value / top) * 100, 100).toFixed(1)}%"${value ? "" : " hidden"}></i></span></${tag}>`;
    })
    .join("")}</div>`;
}

export interface Column {
  title: string;
  right?: boolean;
}
export function table(name: string, columns: Column[], rows: string[][]) {
  const side = (i: number) => (columns[i]!.right ? ' class="cr-r"' : "");
  return `<div class="cr-table" tabindex="0" role="region" aria-label="${h(name)}"><table><thead><tr>${columns.map((c, i) => `<th scope="col"${side(i)}>${h(c.title)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell, i) => `<td${side(i)}>${cell}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
const withShare = (value: number | null, whole: number | null) =>
  value === null
    ? "–"
    : number(value) +
      (whole && value
        ? ` <span class="mut">${share(value, whole)}</span>`
        : "");
export const funnelRoute = (source: string) =>
  crmRoutes.funnels + "?source=" + encodeURIComponent(source);
const kinds: Record<FunnelRow["kind"], string> = {
  app: "Приложение в боте",
  publication: "Материал с сайта",
  text: "Текст в сообщении",
  none: "Обычный запуск, практикум или незнакомая метка",
};
export const funnelKind = (row: FunnelRow) => kinds[row.kind];
export function funnelTable(funnels: FunnelRow[], colour: Colour) {
  if (!funnels.length)
    return '<p class="lead">Воронки появятся после первой ссылки с меткой.</p>';
  return table(
    "Воронки бота",
    [
      { title: "Воронка" },
      { title: "Просмотры", right: true },
      { title: "Запустили", right: true },
      { title: "Получили", right: true },
      { title: "Открыли", right: true },
      { title: "Можно писать", right: true },
      { title: "Отписались", right: true },
      { title: "Купили клуб", right: true },
      { title: "Последний вход" },
    ],
    funnels.map((f) => {
      const plain = f.source === noSource;
      return [
        `<span class="cr-who">${swatch(colour(f.source))}<span><a class="cr-open" href="${h(funnelRoute(f.source))}">${h(f.title)}</a><span class="rts">${h(plain ? kinds.none : f.source)}${f.stopped ? " · остановлена" : ""}</span></span></span>`,
        plain
          ? "–"
          : f.views === null
            ? '<span class="mut">нет</span>'
            : number(f.views),
        `<b>${number(f.steps.started)}</b>`,
        withShare(f.steps.received, f.steps.started),
        withShare(f.steps.opened, f.steps.received),
        withShare(f.reachable, f.steps.started + f.full),
        number(f.left),
        number(f.steps.bought),
        `<span class="mut cr-nw">${when(f.lastEntry)}</span>`,
      ];
    }),
  );
}
/** The funnels show how new people come to buy. Say who is left out of them. */
export const fullNote = (count: number) =>
  count
    ? `<p class="fine">Без ${plural(count, ["человека", "человек", "человек"])} с полным доступом: клуб открыт им без подписки.</p>`
    : "";
/** Openings of the apps began to be kept on a known day. Say so beside the numbers. */
export function appsNote(funnels: FunnelRow[], since: string | null) {
  if (!funnels.some((f) => f.kind === "app")) return "";
  return `<p class="fine">${
    since
      ? `Открытия приложений записываются с ${adminDate(since)}. Кто открывал раньше, посчитается при следующем открытии.`
      : "Открытия приложений начнут считаться с первого запуска из бота."
  }</p>`;
}

const reach = {
  yes: '<span class="badge ok">Можно писать</span>',
  left: '<span class="badge err">Отписка</span>',
  blocked: '<span class="badge err">Блокировка</span>',
};
export const reachBadge = (p: Person) =>
  p.reach ? reach[p.reach] : '<span class="mut">Не в боте</span>';
const stages = {
  started: "Запуск бота",
  received: "Материал получен",
  opened: "Материал открыт",
  account: "Есть на сайте",
  learning: "Открыл урок",
  full: "Полный доступ",
  club: "Платит за клуб",
};
export const stageBadge = (p: Person) =>
  p.stage
    ? `<span class="badge${p.stage === "club" ? " gold" : ""}">${stages[p.stage]}</span>`
    : "";
export const personTitle = (p: Person) =>
  p.name ??
  (p.username ? "@" + p.username : null) ??
  p.email ??
  (p.telegram ? "Telegram " + p.telegram : "Без имени");
/** The line under the name: the address a person is found by, but never the title again. */
export function personHandle(p: Person) {
  const title = personTitle(p);
  return (
    [
      p.username ? "@" + p.username : null,
      p.email,
      p.telegram ? "Telegram " + p.telegram : null,
    ].find((value) => value && value !== title) ?? ""
  );
}
export const avatar = (p: Person) =>
  `<span class="av" aria-hidden="true">${h(
    personTitle(p)
      .replace(/^(?:@|Telegram )/, "")
      .split(/\s+/)
      .slice(0, 2)
      .map((word) => [...word][0] ?? "")
      .join("")
      .toUpperCase(),
  )}</span>`;
/** Opens the card over the same list: the address keeps the search and the page. */
export function personLink(url: URL, p: Person) {
  const target = new URL(url);
  target.searchParams.set("person", p.id);
  return `<span class="cr-who">${avatar(p)}<span><a class="cr-open" data-person href="${h(target.pathname + target.search)}">${h(personTitle(p))}</a><span class="rts">${h(personHandle(p))}</span></span></span>`;
}
export const crossIcon = () => workIcon("close", 20);
