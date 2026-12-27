import { moduleParts, moduleScript, styleLink, themeScript } from "./assets.js";
import { rolePanel } from "./local-roles.js";
import { icon, workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

// Content is edited in the same cabinet that lists it.
const admin = [
  { icon: "chart", label: "Обзор", route: "/author", key: "overview" },
  {
    icon: "grid",
    label: "Курсы",
    route: "/author/materials",
    key: "content",
  },
  {
    icon: "book",
    label: "Знания",
    route: "/author/materials#materials",
    key: "materials",
  },
  {
    icon: "list",
    label: "Ресурсы",
    route: "/author/resources",
    key: "resources",
  },
  { icon: "crown", label: "Клуб", route: "/author/club", key: "club" },
  { icon: "live", label: "Эфиры", route: "/author/live", key: "lives" },
  {
    icon: "users",
    label: "Ученики",
    route: "/author/support",
    key: "students",
  },
  { icon: "money", label: "Продажи", route: "/author/payments", key: "sales" },
  {
    icon: "gear",
    label: "Настройки",
    route: "/author/settings",
    key: "settings",
  },
];
const adminTabs = [
  { icon: "chart", label: "Обзор", route: "/author", keys: ["overview"] },
  {
    icon: "grid",
    label: "Контент",
    route: "/author/materials",
    keys: ["content", "materials", "club", "lives", "resources"],
  },
  {
    icon: "users",
    label: "Люди",
    route: "/author/support",
    keys: ["students"],
  },
  {
    icon: "money",
    label: "Продажи",
    route: "/author/payments",
    keys: ["sales"],
  },
  { icon: "gear", label: "Ещё", route: "/author/settings", keys: ["settings"] },
  { icon: "back", label: "Обучение", route: "/", keys: [] },
];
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
}
export const workHead =
  styleLink("/author.css") + themeScript() + moduleScript("/cabinet.js");
const policy = (script: string, connect: string, frames: string) =>
  `default-src 'none'; script-src 'self'${script}; style-src 'self'; style-src-attr 'unsafe-inline'; font-src 'self'; img-src 'self'; connect-src 'self'${connect}; form-action 'self'; base-uri 'none';${frames} frame-ancestors 'none'`;
export const workPolicy = policy("", "", "");
// The editor of a material uploads and previews a recording.
export const workVideoPolicy = policy(
  " https://player.kinescope.io/latest/iframe.player.js",
  " https://*.kinescope.io",
  " media-src blob:; frame-src https://kinescope.io https://*.kinescope.io;",
);

export function workPage(page: WorkPage) {
  const side = admin;
  const tabs = adminTabs;
  const on = (active: boolean) => (active ? " on" : "");
  const current = (active: boolean) => (active ? ' aria-current="page"' : "");
  const rail = `<nav class="rail" aria-label="Разделы">${tabs.map((t) => `<a class="ri${on(t.keys.includes(page.active))}" href="${t.route}"${current(t.keys.includes(page.active))}>${workIcon(t.icon, 22)}${t.label}</a>`).join("")}</nav>`;
  const leave = `<div class="sback"><a class="si" href="/">${workIcon("back", 22)}Обучение</a><a class="si" href="/account">${workIcon("users", 22)}Кабинет</a></div>`;
  const sidebar = `<nav class="sideb" aria-label="Основная навигация"><a class="logo" href="/">sachkov<span>.dev</span> · автор</a>${rolePanel("author", "sidebar")}${side.map((s) => `<a class="si${on(s.key === page.active)}" href="${s.route}"${current(s.key === page.active)}>${workIcon(s.icon, 22)}${s.label}</a>`).join("")}${leave}<div class="sgrow"></div><button type="button" class="sthm" data-theme-flip aria-label="Сменить тему">${icon("theme")}</button></nav>`;
  const bottom =
    page.bottom ??
    `<nav class="nav" aria-label="Разделы">${tabs.map((t) => `<a class="tab${on(t.keys.includes(page.active))}" href="${t.route}"${current(t.keys.includes(page.active))}><span class="tp">${workIcon(t.icon, 22)}</span>${t.label}</a>`).join("")}</nav>`;
  const scripts = (page.scripts ?? []).map(moduleScript).join("");
  return `<!doctype html><html lang="ru" data-scheme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>${h(page.title)} · Кабинет автора</title>${workHead}${moduleParts(["/cabinet.js", ...(page.scripts ?? [])])}</head><body class="work">${rail}${sidebar}<div class="vp"><main class="view">${page.body}</main>${rolePanel("author", "footer")}${bottom}<div data-toasts role="status" aria-live="polite">${page.status ?? ""}</div></div>${scripts}</body></html>`;
}
