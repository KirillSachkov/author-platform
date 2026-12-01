import {
  cabinetView,
  type Cabinet,
  type CourseCard,
} from "../../packages/contracts/cabinet.js";
import { icon, workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { skeletons } from "./skeleton.js";

export const cabinetHead =
  '<link rel="stylesheet" href="/cabinet.css"><script src="/cabinet-theme.js"></script><script type="module" src="/cabinet.js"></script>';
const policy = (script: string, frames: string) =>
  `default-src 'none'; script-src 'self'${script}; style-src 'self'; style-src-attr 'unsafe-inline'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none';${frames} frame-ancestors 'none'`;
export const pagePolicy = policy("", "");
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
    email: "",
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
  Boolean(cabinet?.club.expires);
// Without a course or the club a reader has the open part only, as a guest does.
export const isPublic = (cabinet: Cabinet | null) =>
  !cabinet ||
  (!cabinet.author && !cabinet.club.expires && !cabinet.courses.length);
export function longDate(value: string, year = false) {
  return new Intl.DateTimeFormat("ru", {
    timeZone: "Europe/Moscow",
    day: "numeric",
    month: "long",
    ...(year ? { year: "numeric" as const } : {}),
  }).format(new Date(value));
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
  return `<${tag} class="${cls}${member ? " club" : ""}" ${attributes}>${h(cabinet.email.charAt(0).toUpperCase())}${member ? `<span class="crown" aria-hidden="true">${icon("crown", 16)}</span>` : ""}</${tag}>`;
}
export const profileAvatar = (cabinet: Cabinet) => avatar(cabinet, "pava");

// The heading row of the three sections; on a phone it leads to the account.
export function hero(title: string, cabinet: Cabinet | null) {
  const label = isMember(cabinet) ? "Кабинет · участник клуба" : "Кабинет";
  return `<div class="hero"><h1 class="h1">${h(title)}</h1>${cabinet ? avatar(cabinet, "ava", "a", `href="/account" aria-label="${label}"`) : '<a class="login" href="/account">Войти</a>'}</div>`;
}
export interface PanelItem {
  label: string;
  route: string;
  on?: boolean;
  count?: string | number;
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
    ? `<div class="fmenu">${items.map((i) => `<a class="fmi${i.on ? " on" : ""}" href="${h(i.route)}"${i.on ? ' aria-current="true"' : ""}><span>${h(i.label)}</span><span class="fmc">${i.count ?? ""}</span></a>`).join("")}</div>`
    : "";
}

export interface CabinetPage {
  title: string;
  cabinet: Cabinet | null;
  section?: Section;
  body: string;
  // The fixed bars above and below a screen.
  bars?: string;
  dock?: string;
  sheets?: string;
  menu?: PanelItem[];
  // The programme shown in the desktop panel.
  panelCourse?: {
    title: string;
    route: string;
    pct: number;
    text: string;
    // Inside a lesson the same place leads back to the programme.
    back?: boolean;
  };
  panelProgramme?: string;
  screen?: "page" | "lesson" | "solo" | "immersive";
  profile?: boolean;
  scripts?: string[];
  status?: string;
}
export function backBar(
  label: string,
  route: string,
  aside = "",
  compact = "",
) {
  return `<div class="cbar"><a class="iconbtn" data-back aria-label="Назад" href="${h(route)}">${icon("arrow", 22)}</a><span class="tbt"><a class="bkl" data-back tabindex="-1" href="${h(route)}"${compact ? ` data-compact="${h(compact)}"` : ""}>${h(label)}</a></span>${aside}</div>`;
}
export function cabinetPage(page: CabinetPage) {
  const { cabinet, section, screen = "page" } = page;
  const menu = page.menu ?? [];
  const solo = screen === "solo";
  const bare = screen !== "page";
  const publicPage = isPublic(cabinet);
  const cls = [
    "app",
    "nv-mix",
    menu.length && !publicPage ? "fm" : "",
    solo ? "solo" : "",
    screen === "lesson" ? "im" : "",
    // The menu holds the programme, so the lesson needs no bar of its own.
    page.panelCourse && page.panelProgramme && !publicPage ? "pgmd" : "",
    bare ? "" : "withnav",
  ]
    .filter(Boolean)
    .join(" ");
  const current = (key: Section) =>
    key === section && !page.profile ? " on" : "";
  const mark = (key: Section) =>
    key === section ? ' aria-current="page"' : "";
  const subtitle = isMember(cabinet)
    ? "Участник клуба"
    : (cabinet?.email ?? "");
  const course = publicPage ? undefined : page.panelCourse;
  // The whole course is counted on its own page; a lesson counts its module.
  const panel = !course
    ? ""
    : course.back
      ? `<a class="pch back" data-back href="${h(course.route)}"><span class="pbk">${icon("arrow", 18)}Программа</span><b>${h(course.title)}</b></a>`
      : `<a class="pch" href="${h(course.route)}"><b>${h(course.title)}</b><span class="chp">${progressBar(course.pct)}<span class="mono">${h(course.text)}</span></span></a>`;
  const profile = cabinet
    ? `<a class="sprof${page.profile ? " on" : ""}" href="/account">${avatar(cabinet, "sava")}<span class="stxt"><span>Кабинет</span><span class="ssub">${h(subtitle)}</span></span></a>`
    : `<a class="sprof" href="/account"><span class="sava" style="background: var(--sidea)">${icon("person", 18)}</span><span class="stxt"><span>Войти</span><span class="ssub">почта или Telegram</span></span></a>`;
  // The author leaves for the cabinet where content is edited.
  const author = cabinet?.author
    ? `<a class="sitem sauth" href="/author">${workIcon("edit", 22)}<span>Админка</span></a>`
    : "";
  const side = solo
    ? ""
    : `<nav class="side" aria-label="Основная навигация"><a class="logo" href="/" aria-label="На главную">sachkov<span>.dev</span></a>${sections
        .map(
          (s) =>
            `<a class="sitem${current(s.key)}" href="${s.route}"${mark(s.key)}>${icon(s.icon, 22)}<span>${s.label}</span></a>`,
        )
        .join(
          "",
        )}${profile}${author}${panel}${publicPage ? "" : contextMenu(menu)}${page.panelProgramme && !publicPage ? `<div class="pgm">${page.panelProgramme}</div>` : ""}<div class="sgrow"></div><button type="button" class="sthm" data-theme-flip aria-label="Сменить тему">${icon("theme")}</button></nav>`;
  const bottom = bare
    ? ""
    : `<nav class="nav" aria-label="Основная навигация">${sections
        .map(
          (s) =>
            `<a class="tab${current(s.key)}" href="${s.route}"${mark(s.key)}><span class="tpill">${icon(s.icon, 22)}</span><span>${s.label}</span></a>`,
        )
        .join("")}</nav>`;
  const scripts = (page.scripts ?? [])
    .map((src) => `<script type="module" src="${src}"></script>`)
    .join("");
  return `<!doctype html><html lang="ru" data-scheme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>${h(page.title)} · Учебный кабинет</title>${cabinetHead}</head><body class="${cls}">${side}<div class="main">${page.bars ? `<div class="bars">${page.bars}</div>` : ""}<main class="view">${page.body}</main>${page.dock ?? ""}<div class="skel" data-skeleton hidden aria-busy="true" aria-label="Загрузка"><i style="height: 34px; width: 46%"></i><i style="height: 190px"></i><div class="skrow"><i style="height: 14px; flex: 1"></i><i style="height: 14px; width: 30%"></i></div><i style="height: 14px; width: 80%"></i><i style="height: 130px"></i><i style="height: 130px"></i></div></div>${skeletons}${bottom}${page.sheets ?? ""}<div data-toasts role="status" aria-live="polite">${page.status ?? ""}</div>${scripts}</body></html>`;
}

export function sectionHead(
  title: string,
  link?: { label: string; route: string },
) {
  return `<div class="sechead"><h2 class="h2">${h(title)}</h2>${link ? `<a class="link" href="${h(link.route)}">${h(link.label)}${icon("arrowsmall", 16)}</a>` : ""}</div>`;
}
// Navigation items available in both the home and the knowledge panels.
export function commonMenu(
  cabinet: Cabinet,
  on?: "navigator" | "lives" | "saved",
): PanelItem[] {
  return [
    ...(cabinet.navigator
      ? [
          {
            label: "Навигация",
            route: "/club/navigation",
            on: on === "navigator",
          },
        ]
      : []),
    ...(cabinet.lives || isMember(cabinet)
      ? [{ label: "Эфиры", route: "/courses/live", on: on === "lives" }]
      : []),
    {
      label: "Сохранённое",
      route: "/courses/library?filter=mine",
      on: on === "saved",
      count: cabinet.mine || "",
    },
  ];
}
export function homeMenu(
  cabinet: Cabinet,
  on?: "navigator" | "lives",
): PanelItem[] {
  return [
    ...(isMember(cabinet)
      ? []
      : cabinet.courses.map((c) => ({
          label: c.title,
          route: `/courses/${c.id}?published=1`,
          count: progressOf(c).pct + "%",
        }))),
    ...commonMenu(cabinet, on),
  ];
}
export function knowledgeMenu(
  cabinet: Cabinet,
  on?: "all" | "navigator" | "lives" | "saved",
): PanelItem[] {
  return [
    { label: "Все материалы", route: "/courses/library", on: on === "all" },
    ...commonMenu(cabinet, on === "all" ? undefined : on),
  ];
}
