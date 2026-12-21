import { inspection, viewSwitch } from "./reader-view.js";
import { readerPreview } from "./reader-preview.js";
import { rolePanel } from "./local-roles.js";
import {
  cabinetView,
  type Cabinet,
  type CourseCard,
} from "../../packages/contracts/cabinet.js";
import { icon, workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { skeletons } from "./skeleton.js";

export const cabinetHead =
  (readerPreview
    ? '<script type="module" src="/navigation-prototype.js"></script>'
    : "") +
  '<link rel="stylesheet" href="/cabinet.css"><script src="/cabinet-theme.js"></script><script type="module" src="/cabinet.js"></script>';
const policy = (script: string, frames: string) =>
  `default-src 'none'; script-src 'self'${script}; style-src 'self'; style-src-attr 'unsafe-inline'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none';${frames} frame-ancestors 'none'`;
export const pagePolicy = policy("", readerPreview ? " media-src 'self';" : "");
// Only pages that may hold a lesson load the provider's player.
export const lessonPolicy = policy(
  " https://player.kinescope.io/latest/iframe.player.js",
  " frame-src https://kinescope.io https://*.kinescope.io;",
);

const sections = [
  { key: "home", label: "Главная", route: "/", icon: "home" },
  { key: "courses", label: "Курсы", route: "/courses", icon: "grid" },
  {
    key: "knowledge",
    label: "Знания",
    route: "/courses/library",
    icon: "file",
  },
] as const;
export type Section = (typeof sections)[number]["key"];

export async function readCabinet(cookie: string | undefined) {
  if (!cookie) return null;
  const reply = await fetch(
    new URL("/api/v1/courses/cabinet", process.env.API_URL),
    {
      headers: { cookie },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    },
  );
  if (reply.status === 401) return null;
  if (!reply.ok) throw new Error("Cabinet unavailable");
  return cabinetView.parse(await reply.json());
}
// A page keeps working when its surrounding navigation cannot be loaded. It then shows
// neither the guest's sign-in nor somebody's rights.
export type Reader = Cabinet & { unavailable?: true };
export function cabinetOrNull(
  cookie: string | undefined,
): Promise<Reader | null> {
  return readCabinet(cookie).catch(() => ({
    email: null,
    author: false,
    club: { expires: null, previous: null },
    mine: 0,
    lives: false,
    navigator: false,
    courses: [],
    unavailable: true,
  }));
}

export const isMember = (cabinet: Cabinet | null) =>
  Boolean(cabinet?.club.lifetime || cabinet?.club.expires);
export const canPreviewClub = (cabinet: Cabinet | null) =>
  readerPreview && !!cabinet?.author && !isMember(cabinet) && !inspection();
export const homeRole = (cabinet: Cabinet | null) =>
  cabinet
    ? [
        cabinet.author ? "author" : "reader",
        isMember(cabinet) ? "member" : "basic",
      ].join("-")
    : "guest";
// Without a course or the club a reader has the open part only, as a guest does.
export const isPublic = (cabinet: Cabinet | null) =>
  !cabinet ||
  (!cabinet.author && !isMember(cabinet) && !cabinet.courses.length);
const timeZone = "Europe/Moscow";
const calendarYear = new Intl.DateTimeFormat("ru", {
  timeZone,
  year: "numeric",
});
export function longDate(value: string, year: boolean | "ifDifferent" = false) {
  const date = new Date(value);
  const showYear =
    year === "ifDifferent"
      ? calendarYear.format(date) !== calendarYear.format(new Date())
      : year;
  return new Intl.DateTimeFormat("ru", {
    timeZone,
    day: "numeric",
    month: "long",
    ...(showYear ? { year: "numeric" as const } : {}),
  }).format(date);
}
export function plural(n: number, [one, few, many]: [string, string, string]) {
  const tens = n % 100;
  const units = n % 10;
  const word =
    units === 1 && tens !== 11
      ? one
      : units >= 2 && units <= 4 && (tens < 12 || tens > 14)
        ? few
        : many;
  return `${n} ${word}`;
}
export { clock } from "./video-time.js";
function avatar(cabinet: Cabinet, cls: string, tag = "span", attributes = "") {
  const member = isMember(cabinet);
  return `<${tag} class="${cls}${member ? " club" : ""}" ${attributes}>${h(cabinet.email?.charAt(0).toUpperCase() ?? "У")}${member ? `<span class="crown" aria-hidden="true">${icon("crown", 16)}</span>` : ""}</${tag}>`;
}
export const profileAvatar = (cabinet: Cabinet) => avatar(cabinet, "pava");

// The heading row of the three sections; on a phone it leads to the account.
export function hero(
  title: string,
  cabinet: Cabinet | null,
  mode: "page" | "navigation" = "page",
) {
  if (readerPreview && cabinet && mode === "navigation")
    return `<h1 class="page-context">${h(title)}</h1>`;
  const label = isMember(cabinet) ? "Кабинет · участник клуба" : "Кабинет";
  return `<div class="hero"><h1 class="h1">${h(title)}</h1>${cabinet ? avatar(cabinet, "ava", "a", `href="/account" aria-label="${label}"`) : '<a class="login" data-guest-sign-in href="/account">Войти</a>'}</div>`;
}
export interface PanelItem {
  label: string;
  tabLabel?: string;
  route: string;
  on?: boolean;
  icon?: string;
  count?: string | number;
  // The first item of a group carries its heading.
  head?: string;
}
export function progressOf(course: { progress?: CourseCard["progress"] }): {
  pct: number;
  text: string;
  started: boolean;
} {
  const p = course.progress;
  const pct = p?.total ? Math.round((100 * p.done) / p.total) : 0;
  return {
    pct,
    text: p ? `${p.done} из ${p.total}` : "",
    started: Boolean(p && (p.done > 0 || p.visitedAt)),
  };
}
export const progressBar = (percent: number) =>
  `<span class="bar"><span style="width: ${Math.round(percent)}%"></span></span>`;
function contextMenu(items: PanelItem[]) {
  return items.length
    ? `<div class="fmenu">${items.map((i) => `${i.head ? `<div class="fmh">${h(i.head)}</div>` : ""}<a class="fmi${i.on ? " on" : ""}" href="${h(i.route)}"${i.on ? ' aria-current="page"' : ""}>${icon(i.icon ?? "book", 18)}<span class="fm-label">${h(i.label)}</span>${i.count ? `<span class="fmc">${h(String(i.count))}</span>` : ""}</a>`).join("")}</div>`
    : "";
}

export interface CabinetPage {
  title: string;
  cabinet: Reader | null;
  section?: Section;
  // A page may place its section tabs beside the content they switch.
  body: string | ((sectionTabs: string) => string);
  // The fixed bars above and below a screen.
  bars?: string;
  dock?: string;
  sheets?: string;
  menu?: PanelItem[];
  // The course beside its own page, and the module beside a lesson.
  panelCourse?: { title: string; route: string; pct: number; text: string };
  panelProgramme?: string;
  screen?: "page" | "lesson" | "solo" | "immersive";
  profile?: boolean;
  scripts?: string[];
  status?: string;
}
export function backLink(label: string, route: string) {
  return `<a class="back-link" data-back href="${h(route)}">${icon("arrow", 18)}<span>${h(label)}</span></a>`;
}
export function backBar(label: string, route: string, aside = "") {
  return `<div class="cbar">${backLink(label, route)}${aside}</div>`;
}
export const mobileMenuButton =
  '<button type="button" class="mobile-menu" popovertarget="reader-actions" aria-label="Меню"><svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button>';
export function cabinetPage(page: CabinetPage) {
  const { cabinet, section, screen = "page" } = page;
  const menu = page.menu ?? [];
  const signedIn = cabinet && !cabinet.unavailable;
  const solo = screen === "solo";
  const publicPage = isPublic(cabinet);
  const panel =
    page.panelCourse && !publicPage
      ? `<a class="pch" href="${h(page.panelCourse.route)}"><b>${h(page.panelCourse.title)}</b><span class="chp">${progressBar(page.panelCourse.pct)}<span class="mono">${h(page.panelCourse.text)}</span></span></a>`
      : "";
  const programme = publicPage ? "" : (page.panelProgramme ?? "");
  const menuVisible =
    !publicPage || Boolean(signedIn && (page.profile || section === "home"));
  const menuHtml = menuVisible ? contextMenu(menu) : "";
  const context =
    panel + menuHtml + (programme ? `<div class="pgm">${programme}</div>` : "");
  const cls = [
    "app",
    "nv-mix",
    "nv-top",
    section === "knowledge" && !page.profile ? "library-nav" : "",
    signedIn && !cabinet.author ? "reader" : "",
    menuHtml ? "fm" : "",
    solo ? "solo" : "",
    screen === "lesson" ? "im" : "",
    // A page without its own navigation gives the whole width to its content.
    context && !solo ? "ctx" : "",
    programme ? "pgmd" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const current = (key: Section) =>
    key === section && !page.profile ? " on" : "";
  const mark = (key: Section) =>
    key === section && !page.profile ? ' aria-current="page"' : "";
  const profile = cabinet
    ? `<a class="gcab${page.profile ? " on" : ""}" href="/account"${page.profile ? ' aria-current="page"' : ""}>${avatar(cabinet, "sava")}<span>Кабинет</span></a>`
    : `<a class="gcab" data-guest-sign-in href="/account">${icon("person", 18)}<span>Войти</span></a>`;
  // The author leaves for the cabinet where content is edited.
  const author = cabinet?.author
    ? `<a class="gadm" href="/author" aria-label="Админка">${workIcon("edit", 18)}<span>Админка</span></a>`
    : "";
  const globalLinks = (bottom: boolean) =>
    sections
      .map((s) => {
        const symbol = icon(s.icon, bottom ? 22 : 18);
        return `<a class="${bottom ? "tab" : "gitem"}${current(s.key)}" href="${s.route}"${mark(s.key)}>${bottom ? `<span class="tpill">${symbol}</span>` : symbol}<span>${s.label}</span></a>`;
      })
      .join("");
  const sectionTabs =
    !solo && !programme && menuVisible && menu.length
      ? `<nav class="section-tabs" aria-label="Навигация раздела">${menu.map((item) => `<a href="${h(item.route)}"${item.on ? ' aria-current="page"' : ""}>${h(item.tabLabel ?? item.label)}</a>`).join("")}</nav>`
      : "";
  const body =
    typeof page.body === "function" ? page.body(sectionTabs) : page.body;
  const topTabs = typeof page.body === "string" ? sectionTabs : "";
  const mobileActions =
    readerPreview && !solo
      ? `<div id="reader-actions" popover>${author}<button type="button" data-theme-flip>${icon("theme")}Сменить тему</button></div>`
      : "";
  const header = solo
    ? ""
    : `<header class="ghead"><a class="logo" href="/" aria-label="На главную">sachkov<span>.dev</span></a><nav class="gnav" aria-label="Основная навигация">${globalLinks(false)}</nav><div class="gside">${author}<button type="button" class="gthm" data-theme-flip aria-label="Сменить тему">${icon("theme")}</button>${profile}</div>${mobileActions ? mobileMenuButton : ""}</header>`;
  const member = cabinet?.club.lifetime
    ? "Бессрочный доступ"
    : cabinet?.club.expires
      ? "В клубе до " + longDate(cabinet.club.expires, false)
      : "";
  const active = page.profile ? "account" : (section ?? "home");
  const groups = [
    ...sections,
    {
      key: "account",
      route: "/account",
      label: signedIn ? "Кабинет" : "Войти",
      icon: "profile",
    },
  ];
  const fold =
    '<button class="fold" type="button" aria-label="Свернуть или развернуть меню" data-fold><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="4" width="18" height="16" rx="4"/><path d="M9 4v16"/></svg></button>';
  const items = groups.map((s) => {
    const selected = s.key === active;
    const alt: PanelItem[] =
      !cabinet || publicPage
        ? []
        : s.key === "courses"
          ? [
              { label: "Все курсы", route: "/courses", icon: "grid" },
              { label: "В процессе", route: "/courses?mine=1", icon: "book" },
              {
                label: "Завершённые",
                route: "/courses?completed=1",
                icon: "book",
              },
            ]
          : s.key === "knowledge"
            ? knowledgeMenu(cabinet)
            : s.key === "home"
              ? personalMenu()
              : profileMenu("profile");
    const content = selected
      ? context
      : contextMenu(alt.map((item) => ({ ...item, on: false })));
    const primary =
      '<a class="dest" href="' +
      s.route +
      '" title="' +
      s.label +
      '" aria-label="' +
      s.label +
      '"' +
      (selected ? ' aria-current="true"' : "") +
      ">" +
      icon(s.icon, 20) +
      "<span>" +
      s.label +
      "</span></a>";
    const expand =
      content && (!selected || !programme)
        ? '<button type="button" data-expand aria-label="Подразделы" aria-expanded="' +
          (selected ? "true" : "false") +
          '">' +
          icon("arrowsmall", 15) +
          "</button>"
        : "";
    return {
      primary,
      html:
        '<div class="navgroup' +
        (selected ? " selected" : "") +
        '"><div class="navline">' +
        primary +
        expand +
        "</div>" +
        (content
          ? '<div class="navchildren"' +
            (selected ? "" : " hidden") +
            ">" +
            content +
            "</div>"
          : "") +
        "</div>",
    };
  });
  const side = !readerPreview
    ? solo || !context
      ? ""
      : `<nav class="side" aria-label="${programme ? "Программа урока" : "Навигация раздела"}">${context}</nav>`
    : solo
      ? ""
      : `<nav class="side" aria-label="Разделы и подразделы"><div class="brandline"><a href="/" class="wordmark">sachkov<span>.dev</span></a>${fold}</div><div class="splitrail">${items.map((i) => i.primary).join("")}</div><div class="navtree">${items.map((i) => i.html).join("")}</div><div class="railfoot">${member ? '<a class="term" href="/club">' + icon("crown", 16) + h(member) + "</a>" : ""}${author}<button type="button" title="Сменить тему" data-theme-flip>${icon("theme", 19)}<span>Сменить тему</span></button></div></nav>`;
  const profileTab = signedIn
    ? `<a class="tab${page.profile ? " on" : ""}" href="/account"${page.profile ? ' aria-current="page"' : ""}><span class="tpill">${icon("profile", 22)}</span><span>${readerPreview ? "Кабинет" : "Профиль"}</span></a>`
    : "";
  const bottom = solo
    ? ""
    : `<nav class="nav" aria-label="Основная навигация">${globalLinks(true)}${profileTab}</nav>`;
  // Overview filtering and replay paging are local even during inspection.
  const scripts = (page.scripts ?? [])
    .filter((src) => !inspection() || src === "/home.js")
    .map((src) => `<script type="module" src="${src}"></script>`)
    .join("");
  return `<!doctype html><html lang="ru" data-scheme="light"${readerPreview ? ' data-layout="D" data-cards="A" data-tools="B"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>${h(page.title)} · Учебный кабинет</title>${inspection() ? `<meta http-equiv="Content-Security-Policy" content="connect-src 'none'; form-action 'none'">` : ""}${cabinetHead}</head><body class="${cls}">${viewSwitch(cabinet)}${mobileActions}${header}${side}<div class="main">${topTabs}${page.bars ? `<div class="bars">${page.bars}</div>` : ""}<main class="view">${rolePanel(!signedIn ? "guest" : cabinet.author ? "author" : "buyer")}${body}</main>${page.dock ?? ""}<div class="skel" data-skeleton hidden aria-busy="true" aria-label="Загрузка"><i style="height: 34px; width: 46%"></i><i style="height: 190px"></i><div class="skrow"><i style="height: 14px; flex: 1"></i><i style="height: 14px; width: 30%"></i></div><i style="height: 14px; width: 80%"></i><i style="height: 130px"></i><i style="height: 130px"></i></div></div>${skeletons}${bottom}${page.sheets ?? ""}<div data-toasts role="status" aria-live="polite">${page.status ?? ""}</div>${scripts}</body></html>`;
}

export function sectionHead(
  title: string,
  link?: { label: string; route: string },
) {
  return `<div class="sechead"><h2 class="h2">${h(title)}</h2>${link ? `<a class="link" href="${h(link.route)}">${h(link.label)}${icon("arrowsmall", 16)}</a>` : ""}</div>`;
}
export function personalMenu(tab?: "overview" | "courses" | "materials") {
  return [
    { label: "Обзор", route: "/", icon: "home", on: tab === "overview" },
    {
      label: "Мои курсы",
      route: "/?tab=courses",
      icon: "grid",
      on: tab === "courses",
    },
    {
      label: "Мои материалы",
      route: "/?tab=materials",
      icon: "mark",
      on: tab === "materials",
    },
  ];
}
export function knowledgeMenu(
  cabinet: Cabinet,
  on: "all" | "collections" | "navigator" | "lives" | "saved" = "all",
): PanelItem[] {
  return [
    {
      label: "Все материалы",
      ...(readerPreview ? { tabLabel: "Все" } : {}),
      icon: "files",
      route: "/courses/library",
      on: on === "all" || (!!readerPreview && on === "collections"),
    },
    ...(readerPreview
      ? []
      : [
          {
            label: "Подборки",
            icon: "star",
            route: "/courses/library?view=collections",
            on: on === "collections",
          },
        ]),
    ...(cabinet.navigator
      ? [
          {
            label: readerPreview ? "Маршруты" : "Навигация",
            icon: "compass",
            route: "/club/navigation?from=knowledge",
            on: on === "navigator",
          },
        ]
      : []),
    ...(cabinet.lives || isMember(cabinet)
      ? [
          {
            label: "Эфиры",
            icon: "radio",
            route: "/courses/live?from=knowledge",
            on: on === "lives",
          },
        ]
      : []),
    {
      label: readerPreview ? "Закладки" : "Сохранённое",
      icon: "mark",
      route: "/courses/library?filter=saved",
      on: on === "saved",
      count: cabinet.saved || "",
    },
  ];
}

export function profileMenu(
  active: "profile" | "purchases" | "notifications",
): PanelItem[] {
  return [
    {
      label: "Профиль",
      route: "/account",
      icon: "person",
      on: active === "profile",
    },
    {
      label: "Мои покупки",
      route: "/account?tab=purchases",
      icon: "card",
      on: active === "purchases",
    },
    {
      label: "Уведомления",
      route: "/account?tab=notifications",
      icon: "bell",
      on: active === "notifications",
    },
  ];
}
