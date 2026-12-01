import { icon, workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

// The author edits in the reader's context; the owner's cabinet has its own menu.
const edit = [
  { icon: "home", label: "Главная", route: "/", key: "home" },
  { icon: "grid", label: "Курсы", route: "/courses", key: "courses" },
  { icon: "book", label: "Знания", route: "/courses/library", key: "library" },
];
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
  { icon: "crown", label: "Клуб", route: "/club?edit=1", key: "club" },
  { icon: "live", label: "Эфиры", route: "/courses/live", key: "lives" },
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
    keys: ["content", "materials", "club", "lives"],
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
  '<link rel="stylesheet" href="/author.css"><script src="/cabinet-theme.js"></script><script type="module" src="/cabinet.js"></script>';
const policy = (script: string, connect: string, frames: string) =>
  `default-src 'none'; script-src 'self'${script}; style-src 'self'; style-src-attr 'unsafe-inline'; font-src 'self'; img-src 'self'; connect-src 'self'${connect}; form-action 'self'; base-uri 'none';${frames} frame-ancestors 'none'`;
export const workPolicy = policy("", "", "");
// The editor of a material uploads and previews a recording.
export const workVideoPolicy = policy(
  " https://player.kinescope.io/latest/iframe.player.js",
  " https://*.kinescope.io",
  " frame-src https://kinescope.io https://*.kinescope.io;",
);

export function workPage(page: WorkPage) {
  const side = page.kind === "edit" ? edit : admin;
  const tabs =
    page.kind === "edit"
      ? edit.map((e) => ({ ...e, keys: [e.key] }))
      : adminTabs;
  const on = (active: boolean) => (active ? " on" : "");
  const current = (active: boolean) => (active ? ' aria-current="page"' : "");
  const rail = `<nav class="rail" aria-label="Разделы">${tabs.map((t) => `<a class="ri${on(t.keys.includes(page.active))}" href="${t.route}"${current(t.keys.includes(page.active))}>${workIcon(t.icon, 22)}${t.label}</a>`).join("")}</nav>`;
  const sidebar = `<nav class="sideb" aria-label="Основная навигация"><a class="logo" href="/">sachkov<span>.dev</span>${page.kind === "admin" ? " · автор" : ""}</a>${side.map((s) => `<a class="si${on(s.key === page.active)}" href="${s.route}"${current(s.key === page.active)}>${workIcon(s.icon, 22)}${s.label}</a>`).join("")}<div class="sgrow"></div><button type="button" class="sthm" data-theme-flip aria-label="Сменить тему">${icon("theme")}</button><a class="sprof" href="/account"><span class="sava">А</span><span><span>Автор</span><span class="ssub">${page.kind === "edit" ? "автор · режим правки" : "кабинет автора"}</span></span></a></nav>`;
  const bottom =
    page.bottom ??
    `<nav class="nav" aria-label="Разделы">${tabs.map((t) => `<a class="tab${on(t.keys.includes(page.active))}" href="${t.route}"${current(t.keys.includes(page.active))}><span class="tp">${workIcon(t.icon, 22)}</span>${t.label}</a>`).join("")}</nav>`;
  const scripts = (page.scripts ?? [])
    .map((src) => `<script type="module" src="${src}"></script>`)
    .join("");
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>${h(page.title)} · Кабинет автора</title>${workHead}</head><body class="work">${rail}${sidebar}<div class="vp"><main class="view">${page.body}</main>${bottom}<div data-toasts role="status" aria-live="polite">${page.status ?? ""}</div></div>${scripts}</body></html>`;
}
