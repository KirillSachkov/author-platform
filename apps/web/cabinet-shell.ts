import { playerScripts } from "./kinescope-scripts.js";
import {
  moduleParts,
  moduleScript,
  releaseMark,
  styleLink,
  themeScript,
} from "./assets.js";
import { cover, ring } from "./course-art.js";
import { clubWindowMark } from "./club-window.js";
import { currentRole, rolePanel } from "./local-roles.js";
import {
  cabinetView,
  type Cabinet,
  type CourseCard,
} from "../../packages/contracts/cabinet.js";
import { icon, workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

const cabinetScripts = ["/navigation-prototype.js", "/cabinet.js"];
export const cabinetHead =
  releaseMark +
  styleLink("/cabinet.css") +
  themeScript() +
  cabinetScripts.map(moduleScript).join("");
const policy = (script: string, frames: string) =>
  `default-src 'none'; script-src 'self'${script}; style-src 'self'; style-src-attr 'unsafe-inline'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none';${frames} frame-ancestors 'none'`;
export const pagePolicy = policy("", " media-src 'self';");
// Only pages that may hold a lesson load the provider's player.
export const lessonPolicy = policy(
  " " + playerScripts,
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
  {
    key: "resources",
    label: "Инструменты",
    route: "/courses/resources",
    icon: "template",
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
  !!cabinet?.author && !isMember(cabinet);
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
// The site belongs to subscribers and owners of courses. Everyone else reads single
// pages without its navigation. Rights that could not be read do not take it away.
export const hasSite = (cabinet: Reader | null) =>
  Boolean(cabinet?.unavailable) || !isPublic(cabinet);
// The sections of the site. A lesson keeps its own address and its own answer.
const siteSection =
  /^\/(?:account|courses(?:\/.*)?|club\/(?:navigation|collections\/.*))$/;
// Where a signed-in reader without the site goes from its address.
export function outsideSite(cabinet: Reader | null, path: string) {
  if (!cabinet || hasSite(cabinet) || !siteSection.test(path)) return;
  return /^\/courses\/[^/]+(\/lessons\/[^/]+)$/.exec(path)?.[1] ?? "/";
}
const timeZone = "Europe/Moscow";
const calendarYear = new Intl.DateTimeFormat("ru", {
  timeZone,
  year: "numeric",
});
// The date in a narrow card.
export const shortDate = (at: string) =>
  new Intl.DateTimeFormat("ru", {
    timeZone: "Europe/Moscow",
    day: "numeric",
    month: "short",
    ...(calendarYear.format(new Date(at)) === calendarYear.format(new Date())
      ? {}
      : { year: "numeric" as const }),
  })
    .format(new Date(at))
    .replace(/\s?г\.$/, "")
    .replace(".", "");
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
function avatar(
  cabinet: Cabinet,
  cls: string,
  tag = "span",
  attributes = "",
  name = cabinet.email,
) {
  const member = isMember(cabinet);
  return `<${tag} class="${cls}${member ? " club" : ""}" ${attributes}>${h([...(name ?? "")][0]?.toUpperCase() ?? "У")}${member ? `<span class="crown" aria-hidden="true">${icon("crown", 16)}</span>` : ""}</${tag}>`;
}
export const wordmark =
  '<span class="wordmark">sachkov<span>.dev</span></span>';
export const profileAvatar = (cabinet: Cabinet, identity: string) =>
  avatar(cabinet, "pava", "span", "", identity.replace(/^@/, ""));

// The course to come back to stays at hand outside Home.
function resumeCard(cabinet: Cabinet | null) {
  const course = cabinet?.courses
    .filter((c) => c.progress?.visitedAt && c.progress.resume)
    .sort((a, b) =>
      b.progress!.visitedAt!.localeCompare(a.progress!.visitedAt!),
    )[0];
  const resume = course?.progress?.resume;
  return course && resume
    ? `<a class="side-resume" href="${h(resume.route)}"><span class="side-resume-art">${cover(course.cover)}</span><span class="side-resume-text"><small>Продолжить</small><b>${h(resume.title)}</b></span>${ring(progressOf(course).pct, icon("play", 12))}</a>`
    : "";
}

// The heading row of the three sections; on a phone it leads to the account.
export function hero(
  title: string,
  cabinet: Cabinet | null,
  mode: "page" | "navigation" = "page",
) {
  if (cabinet && mode === "navigation")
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

const groupsOf = (
  signedIn: unknown,
  visible: readonly (typeof sections)[number][],
) => [
  ...visible.map((s) => ({ ...s, attributes: "" })),
  {
    key: "account",
    route: "/account",
    label: signedIn ? "Кабинет" : "Войти",
    icon: "profile",
    // The browser adds the page to return to after the sign-in.
    attributes: signedIn ? "" : " data-guest-sign-in",
  },
];

export interface CabinetPage {
  title: string;
  cabinet: Reader | null;
  section?: Section;
  // A page may place its section tabs beside the content they switch or, being a
  // detail with its own way back, leave them out.
  body: string | ((sectionTabs: string) => string);
  // The fixed bars above and below a screen.
  bars?: string;
  dock?: string;
  sheets?: string;
  menu?: PanelItem[];
  // The course whose page or lesson is open.
  panelCourse?: {
    title: string;
    route: string;
    pct: number;
    text: string;
    cover?: string;
    // The chapter being read, only beside a lesson.
    tree?: string;
  };
  screen?: "page" | "lesson" | "solo" | "immersive";
  // Keeps the navigation when the rights could not be read.
  site?: true;
  profile?: boolean;
  // A material being read outside a lesson.
  reading?: true;
  scripts?: string[];
  status?: string;
}
export function backLink(label: string, route: string) {
  return `<a class="back-link" data-back href="${h(route)}">${icon("arrow", 18)}<span>${h(label)}</span></a>`;
}
export function backBar(label: string, route: string, aside = "") {
  return `<div class="cbar">${backLink(label, route)}${aside}</div>`;
}
/** The way up from a page that stands under Home, by the name Home has for this person. */
export const homePlace = (cabinet: Cabinet | null) => ({
  label: cabinet && !hasSite(cabinet) ? "Твои материалы" : "Главная",
  route: "/",
});
export const homeBar = (cabinet: Cabinet | null) => {
  const { label, route } = homePlace(cabinet);
  return backBar(label, route);
};
export function cabinetPage(page: CabinetPage) {
  const { cabinet, section, screen = "page" } = page;
  const menu = page.menu ?? [];
  const signedIn = cabinet && !cabinet.unavailable;
  const solo = screen === "solo" || !(page.site ?? hasSite(cabinet));
  const publicPage = isPublic(cabinet);
  const panel =
    page.panelCourse && !publicPage
      ? `<a class="pch" href="${h(page.panelCourse.route)}"><b>${h(page.panelCourse.title)}</b><span class="chp">${progressBar(page.panelCourse.pct)}<span class="mono">${h(page.panelCourse.text)}</span></span></a>`
      : "";
  const menuVisible =
    !publicPage || Boolean(signedIn && (page.profile || section === "home"));
  const menuHtml = menuVisible ? contextMenu(menu) : "";
  // Inside a course the sidebar belongs to the course, not to the site.
  const course = page.panelCourse;
  const courseSide =
    course && !page.profile && !publicPage
      ? `<a class="nc-course" href="${h(course.route)}"><span class="nc-thumb">${cover(course.cover ?? "first")}</span><b>${h(course.title)}</b><span class="chp" data-live="side-course">${progressBar(course.pct)}<span class="mono">${h(course.text)}</span></span></a>${menuHtml}${course.tree ?? ""}`
      : "";
  const context = panel + menuHtml;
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
    courseSide ? "in-course" : "",
    solo ? "" : "nf",
  ]
    .filter(Boolean)
    .join(" ");
  const profile = cabinet
    ? `<a class="gcab${page.profile ? " on" : ""}" href="/account"${page.profile ? ' aria-current="page"' : ""}>${avatar(cabinet, "sava")}<span>Кабинет</span></a>`
    : `<a class="gcab" data-guest-sign-in href="/account">${icon("person", 18)}<span>Войти</span></a>`;
  // The author leaves for the cabinet where content is edited.
  const author = cabinet?.author
    ? `<a class="gadm" href="/author" aria-label="Админка">${workIcon("edit", 18)}<span>Админка</span></a>`
    : "";
  const visible = sections.filter(
    (s) => s.key !== "resources" || cabinet?.author || isMember(cabinet),
  );
  const dockLink = (
    route: string,
    label: string,
    symbol: string,
    selected: boolean,
  ) =>
    `<a class="tab${selected ? " on" : ""}" href="${h(route)}" aria-label="${h(label)}"${selected ? ' aria-current="page"' : ""}><span class="tpill">${icon(symbol, 22)}</span><span class="tab-label">${h(label)}</span></a>`;
  const globalLinks = (bottom: boolean) =>
    visible
      .map((s) => {
        const selected = s.key === section && !page.profile;
        if (bottom)
          return dockLink(
            s.route,
            s.label,
            s.key === "resources" ? "toolbox" : s.icon,
            selected,
          );
        return `<a class="gitem${selected ? " on" : ""}" href="${s.route}"${selected ? ' aria-current="page"' : ""}>${icon(s.icon, 18)}<span>${s.label}</span></a>`;
      })
      .join("");
  const sectionTabs =
    !solo && menuVisible && menu.length
      ? `<nav class="section-tabs" aria-label="Навигация раздела">${menu.map((item) => `<a href="${h(item.route)}"${item.on ? ' aria-current="page"' : ""}>${h(item.tabLabel ?? item.label)}</a>`).join("")}</nav>`
      : "";
  const body =
    typeof page.body === "function" ? page.body(sectionTabs) : page.body;
  const topTabs = typeof page.body === "string" ? sectionTabs : "";
  const role = currentRole(signedIn ? cabinet : null);
  const header = solo
    ? ""
    : `<header class="ghead"><div class="gbrand"><a class="logo" href="/" aria-label="На главную">sachkov<span>.dev</span></a>${rolePanel(role, "header")}</div><nav class="gnav" aria-label="Основная навигация">${globalLinks(false)}</nav><div class="gside">${author}${profile}</div></header>`;
  const member = cabinet?.club.lifetime
    ? "Бессрочный доступ"
    : cabinet?.club.expires
      ? "В клубе до " + longDate(cabinet.club.expires, false)
      : "";
  const active = page.profile ? "account" : (section ?? "home");
  const groups = groupsOf(signedIn, visible);
  const fold =
    '<button class="fold" type="button" aria-label="Свернуть или развернуть меню" data-fold><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="4" width="18" height="16" rx="4"/><path d="M9 4v16"/></svg></button>';
  const items = groups.map((s) => {
    const selected = s.key === active;
    const alt: PanelItem[] =
      !cabinet || publicPage
        ? []
        : s.key === "knowledge"
          ? knowledgeMenu(cabinet)
          : s.key === "account"
            ? profileMenu("profile")
            : [];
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
      s.attributes +
      ">" +
      icon(s.icon, 20) +
      "<span>" +
      s.label +
      "</span></a>";
    const expand = content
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
  const foot = rolePanel(role, "sidebar") + author;
  const label = icon("crown", 16) + h(member);
  // Only a limited subscription has a page to manage it.
  const term = !member
    ? ""
    : cabinet?.club.expires
      ? `<a class="term" href="/club">${label}</a>`
      : `<span class="term">${label}</span>`;
  const side = solo
    ? ""
    : courseSide
      ? `<nav class="side" aria-label="Навигация курса"><div class="nc-jump">${groups.map((g) => `<a href="${g.route}"${g.key === active ? ' aria-current="true"' : ""}${g.attributes}>${icon(g.icon, 20)}<span>${g.label}</span></a>`).join("")}</div>${courseSide}${foot ? `<div class="nc-foot">${foot}</div>` : ""}</nav>`
      : `<nav class="side" aria-label="Разделы и подразделы"><div class="brandline"><a href="/" class="wordmark">sachkov<span>.dev</span></a>${fold}</div><div class="splitrail">${items.map((i) => i.primary).join("")}</div><div class="navtree">${items.map((i) => i.html).join("")}</div>${resumeCard(cabinet)}<div class="railfoot">${rolePanel(role, "sidebar")}${term}${author}</div></nav>`;
  const profileTab = signedIn
    ? dockLink("/account", "Кабинет", "profile", !!page.profile)
    : "";
  const bottom = solo
    ? ""
    : `<nav class="nav" aria-label="Основная навигация">${globalLinks(true)}${profileTab}</nav>`;
  // A lesson or another material, a payment and the account, where Telegram is being linked, stay undisturbed.
  const invites =
    isMember(cabinet) &&
    !cabinet?.author &&
    !solo &&
    screen === "page" &&
    !page.reading &&
    !page.profile;
  const scripts = (page.scripts ?? []).map(moduleScript).join("");
  return `<!doctype html><html lang="ru" data-scheme="light" data-layout="D" data-cards="A" data-tools="B"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>${h(page.title)} · Учебный кабинет</title>${cabinetHead}${moduleParts([...cabinetScripts, ...(page.scripts ?? [])])}</head><body class="${cls}">${rolePanel(role, "corner")}${header}${side}<div class="main">${topTabs}${page.bars ? `<div class="bars">${page.bars}</div>` : ""}<main class="view">${body}${page.profile && !solo ? rolePanel(role, "menu") : ""}${invites ? clubWindowMark : ""}</main>${page.dock ?? ""}</div>${bottom}${page.sheets ?? ""}<div data-toasts role="status" aria-live="polite">${page.status ?? ""}</div>${scripts}</body></html>`;
}

export function sectionHead(
  title: string,
  link?: { label: string; route: string },
) {
  return `<div class="sechead"><h2 class="h2">${h(title)}</h2>${link ? `<a class="link" href="${h(link.route)}">${h(link.label)}${icon("arrowsmall", 16)}</a>` : ""}</div>`;
}
export function knowledgeMenu(
  cabinet: Cabinet,
  on: "all" | "collections" | "navigator" | "lives" | "saved" = "all",
): PanelItem[] {
  return [
    {
      label: "Все материалы",
      tabLabel: "Все",
      icon: "files",
      route: "/courses/library",
      on: on === "all" || on === "collections",
    },
    ...(cabinet.navigator
      ? [
          {
            label: "Маршруты",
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
      label: "Закладки",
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
      route: "/orders",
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
