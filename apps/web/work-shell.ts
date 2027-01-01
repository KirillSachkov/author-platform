import { playerScripts } from "./kinescope-scripts.js";
import { moduleParts, moduleScript, styleLink, themeScript } from "./assets.js";
import { rolePanel } from "./local-roles.js";
import { icon, workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import type { CrmContext } from "../../packages/contracts/crm.js";

interface Entry {
  icon: string;
  label: string;
  route: string;
  key: string;
  count?: keyof CrmContext["menu"];
}
// The menu shows the business. Materials are edited through agents, so their pages stay
// reachable from the system page only.
const groups: { title: string; tab: [string, string]; items: Entry[] }[] = [
  {
    title: "",
    tab: ["chart", "Обзор"],
    items: [
      { icon: "chart", label: "Обзор", route: "/author", key: "overview" },
    ],
  },
  {
    title: "Telegram-бот",
    tab: ["tg", "Бот"],
    items: [
      { icon: "tg", label: "Сводка", route: "/author/bot", key: "bot" },
      {
        icon: "path",
        label: "Воронки",
        route: "/author/bot/funnels",
        key: "funnels",
        count: "funnels",
      },
      {
        icon: "users",
        label: "Подписчики",
        route: "/author/bot/people",
        key: "subscribers",
        count: "bot",
      },
      {
        icon: "chat",
        label: "Рассылки",
        route: "/author/bot/mail",
        key: "mail",
      },
    ],
  },
  {
    title: "Платформа",
    tab: ["users", "Люди"],
    items: [
      {
        icon: "users",
        label: "Участники",
        route: "/author/people",
        key: "people",
        count: "accounts",
      },
      {
        icon: "book",
        label: "Обучение",
        route: "/author/learning",
        key: "learning",
      },
    ],
  },
  {
    title: "Клуб",
    tab: ["crown", "Клуб"],
    items: [
      {
        icon: "crown",
        label: "Участники клуба",
        route: "/author/members",
        key: "members",
        count: "members",
      },
      {
        icon: "list",
        label: "Набор",
        route: "/author/waitlist",
        key: "waitlist",
      },
      {
        icon: "money",
        label: "Продажи",
        route: "/author/payments",
        key: "sales",
      },
    ],
  },
  {
    title: "Настройка",
    tab: ["gear", "Ещё"],
    items: [
      {
        icon: "gear",
        label: "Система",
        route: "/author/settings",
        key: "settings",
      },
    ],
  },
];
// Pages outside the menu keep the entry they are opened from.
const parents: Record<string, string> = {
  students: "people",
  content: "settings",
  materials: "settings",
  club: "settings",
  lives: "settings",
  resources: "settings",
};
export interface WorkPage {
  title: string;
  kind: "edit" | "admin";
  // The current entry of the matching menu.
  active: string;
  body: string;
  // The bar under the content on a phone and a tablet, instead of the tabs.
  bottom?: string;
  scripts?: string[];
  status?: string;
  /** The counters of the menu. Pages without a report of people leave them out. */
  context?: CrmContext;
}
export const workHead =
  styleLink("/author.css") + themeScript() + moduleScript("/cabinet.js");
const policy = (script: string, connect: string, frames: string) =>
  `default-src 'none'; script-src 'self'${script}; style-src 'self'; style-src-attr 'unsafe-inline'; font-src 'self'; img-src 'self'; connect-src 'self'${connect}; form-action 'self'; base-uri 'none';${frames} frame-ancestors 'none'`;
export const workPolicy = policy("", "", "");
// The editor of a material uploads and previews a recording.
export const workVideoPolicy = policy(
  " " + playerScripts,
  " https://*.kinescope.io",
  " media-src blob:; frame-src https://kinescope.io https://*.kinescope.io;",
);

export function workPage(page: WorkPage) {
  const key = parents[page.active] ?? page.active;
  const on = (active: boolean) => (active ? " on" : "");
  const current = (active: boolean) => (active ? ' aria-current="page"' : "");
  const holds = (group: (typeof groups)[number]) =>
    group.items.some((i) => i.key === key);
  const counter = ({ count }: Entry) =>
    count && page.context
      ? `<span class="cr-n">${page.context.menu[count].toLocaleString("ru-RU")}</span>`
      : "";
  const tab = (group: (typeof groups)[number], cls: string, body: string) =>
    `<a class="${cls}${on(holds(group))}" href="${group.items[0]!.route}"${current(holds(group))}>${body}${group.tab[1]}</a>`;
  const rail = `<nav class="rail" aria-label="Разделы">${groups.map((g) => tab(g, "ri", workIcon(g.tab[0], 22))).join("")}<a class="ri" href="/">${workIcon("back", 22)}Сайт</a></nav>`;
  const leave = `<div class="sback"><a class="si" href="/">${workIcon("back", 20)}На сайт</a></div>`;
  const entry = (i: Entry) =>
    `<a class="si${on(i.key === key)}" href="${i.route}"${current(i.key === key)}>${workIcon(i.icon, 20)}${i.label}${counter(i)}</a>`;
  const sidebar = `<nav class="sideb" aria-label="Основная навигация"><a class="logo" href="/">sachkov<span>.dev</span> · автор</a>${rolePanel("author", "sidebar")}${groups.map((g) => (g.title ? `<h2 class="cr-group">${g.title}</h2>` : "") + g.items.map(entry).join("")).join("")}${leave}<div class="sgrow"></div><button type="button" class="sthm" data-theme-flip aria-label="Сменить тему">${icon("theme")}</button></nav>`;
  // Where the sidebar does not fit, the sections of the open group stand over the page.
  const open = groups.find((g) => holds(g) && g.items.length > 1);
  const sections = open
    ? `<nav class="cr-sub chips" aria-label="${open.title}">${open.items.map((i) => `<a class="chip${on(i.key === key)}" href="${i.route}"${current(i.key === key)}>${i.label}${counter(i)}</a>`).join("")}</nav>`
    : "";
  const bottom =
    page.bottom ??
    `<nav class="nav" aria-label="Разделы">${groups.map((g) => tab(g, "tab", `<span class="tp">${workIcon(g.tab[0], 22)}</span>`)).join("")}<a class="tab" href="/"><span class="tp">${workIcon("back", 22)}</span>Сайт</a></nav>`;
  const scripts = (page.scripts ?? []).map(moduleScript).join("");
  return `<!doctype html><html lang="ru" data-scheme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>${h(page.title)} · Кабинет автора</title>${workHead}${moduleParts(["/cabinet.js", ...(page.scripts ?? [])])}</head><body class="work">${rail}${sidebar}<div class="vp"><main class="view">${sections}${page.body}</main>${rolePanel("author", "footer")}${bottom}<div data-toasts role="status" aria-live="polite">${page.status ?? ""}</div></div>${scripts}</body></html>`;
}
