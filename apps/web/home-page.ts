import { lessonSource } from "./lesson-source.js";
import { fallbackCover } from "./catalogue-cover.js";
import { cover, ring } from "./course-art.js";
import { posterTile, recordedOf, recordingTile, tiles } from "./event-tile.js";
import {
  byLastVisit,
  club,
  currentCourse,
  library,
  stories,
  study,
} from "./home-blocks.js";
import { liveRoute, nextSession } from "./live-parts.js";
import { type HomeData, communityLink } from "./home-data.js";
export type { HomeData } from "./home-data.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import {
  cabinetPage,
  hero,
  homeRole,
  isMember,
  personalMenu,
  progressOf,
} from "./cabinet-shell.js";
import {
  courseCard,
  courseMeta,
  courseRoute,
  lead,
  previewTile,
  materialCard,
  row,
} from "./course-cards.js";
import { artwork, icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

const failed = (text: string, route = "/") =>
  `<div class="errcard" role="status"><div class="bt">${text}</div><a class="btn btn-pri" href="${h(route)}">Повторить</a></div>`;

function personalMaterialRows(data: Pick<HomeData, "cards" | "files">) {
  const source = lessonSource("/?tab=materials", null);
  const own = (data.cards ?? [])
    .filter((c) => c.saved || c.received.length)
    .sort((a, b) => (b.recent ?? "").localeCompare(a.recent ?? ""));
  return [
    ...(data.files ?? []).map(
      (f) =>
        `<a class="kc" href="/courses/library${f.id ? "?filter=received#file-" + h(f.id) : "?filter=mine"}">${previewTile(h(f.title), "Файл", fallbackCover(f.title, f.id ?? f.title, "file"), "template")}</a>`,
    ),
    ...own.map((c) => materialCard(c, { source })),
  ];
}
function communityLinks(community: HomeData["community"]) {
  if (!community?.rows.length) return "";
  const links = community.rows.map((chat) => {
    const link = communityLink(chat);
    return row({
      title:
        community.rows.length === 1 ? "Сообщество sachkov.dev" : h(chat.title),
      sub: link.external
        ? "Открыть в Telegram"
        : community.linked
          ? "Доступ к сообществу"
          : "Подключить Telegram",
      ...link,
      lead: lead("tg", "ic-tg"),
    });
  });
  return `<div class="rows home-communities">${links.join("")}</div>`;
}
function renewal(cabinet: Cabinet) {
  return !isMember(cabinet) && cabinet.club.previous && !cabinet.author
    ? `<div class="lapse">${icon("crown", 20)}<b>Клуб закончился</b><a class="btn sm btn-acc" href="/club">Продлить</a></div>`
    : "";
}
export function personalHomePage(
  cabinet: Cabinet,
  tab: "courses" | "materials",
  materials?: { cards: HomeData["cards"]; files: HomeData["files"] },
) {
  const title = tab === "courses" ? "Мои курсы" : "Мои материалы";
  const rows = materials
    ? personalMaterialRows({
        cards: materials.cards,
        files: materials.files ?? [],
      })
    : cabinet.courses.toSorted(byLastVisit).map(courseCard);
  const error =
    materials && (!materials.cards || !materials.files)
      ? failed("Не удалось загрузить материалы", "/?tab=materials")
      : "";
  const list = rows.length
    ? `<div class="sec ${tab === "courses" ? "ccards" : "kc-grid"}">${rows.join("")}</div>`
    : error
      ? ""
      : `<p class="empty">${tab === "courses" ? "Пока нет курсов" : "Пока нет материалов"}</p>`;
  return cabinetPage({
    title,
    cabinet,
    section: "home",
    menu: personalMenu(tab),
    scripts: materials ? ["/knowledge.js"] : [],
    body: `<div class="page personal-home${materials ? " kp" : ""}">${hero(title, cabinet, "navigation")}${list}${error}</div>`,
  });
}
const block = (title: string, route: string, body: string, more = "Все") =>
  body
    ? `<section class="nh-block"><div class="nh-head"><h2>${title}</h2><a class="ilink" href="${route}">${more} ${icon("chevron", 16)}</a></div>${body}</section>`
    : "";
// The lesson, the news, sessions and materials on the left. What changes rarely,
// the other courses and the club, stays on the right.
function columns(data: HomeData, errors: string, chats: string) {
  const { cabinet, community } = data;
  const lives = data.lives ?? [];
  const event = nextSession(lives);
  const cards = new Map(data.cards?.map((c) => [c.id, c]));
  // The session on the page is not announced a second time.
  const news = (data.news ?? []).filter(
    (n) => !event || n.link !== `${liveRoute}/${event.id}`,
  );
  const sessions = [
    ...(event ? [posterTile(event)] : []),
    ...recordedOf(lives, cards).map((r) => recordingTile(r)),
  ].slice(0, 3);
  const current = currentCourse(cabinet.courses);
  const others = cabinet.courses
    .filter((c) => c.id !== current?.id)
    .toSorted(byLastVisit)
    .slice(0, 3)
    .map((c) => {
      const { pct } = progressOf(c);
      return `<a class="nh-row" href="${courseRoute(c.id)}"><span class="nh-thumb">${cover(c.cover)}</span><span><b>${h(c.title)}</b><small>${courseMeta(c)}</small></span>${ring(pct, pct + "%")}</a>`;
    });
  // Unfinished first steps lead, a settled member sees the club itself.
  const settled =
    !community ||
    (community.linked && community.rows.some((c) => c.state === "member"));
  const side = [
    block(
      "Другие курсы",
      "/?tab=courses",
      others.length ? `<div class="nh-rows">${others.join("")}</div>` : "",
    ),
    block(
      settled ? "Клуб" : "С чего начать",
      "/club",
      club(data),
      "Открыть клуб",
    ),
    chats,
  ].join("");
  const main = [
    study(data),
    stories(news, data.openedNews),
    block("Эфиры", liveRoute, sessions.length ? tiles(sessions) : ""),
    library(data),
    errors ? `<div class="nh-errors">${errors}</div>` : "",
  ].join("");
  if (!main) return side;
  return `<div class="nh-cols${side ? "" : " one"}"><div class="nh-main">${main}</div>${side ? `<div class="nh-side">${side}</div>` : ""}</div>`;
}
// Home uses the reader's existing routes. No local role is required.
export function homePage(data: HomeData) {
  const { cabinet, community } = data;
  const errors = [
    !community && failed("Не удалось загрузить сообщества"),
    !data.news && failed("Не удалось загрузить объявления"),
    !data.cards && failed("Не удалось загрузить материалы"),
    !data.files && failed("Не удалось загрузить полученные файлы"),
    !data.lives && failed("Не удалось загрузить эфиры"),
  ]
    .filter(Boolean)
    .join("");
  const body =
    columns(data, errors, isMember(cabinet) ? "" : communityLinks(community)) ||
    `<div class="emptycard nh-empty"><span class="iposter">${artwork("cover-first")}</span><div><b>Здесь появятся твои курсы и материалы</b><a class="iprimary" href="/courses">Посмотреть курсы</a></div></div>`;
  return cabinetPage({
    title: "Главная",
    cabinet,
    section: "home",
    menu: personalMenu("overview"),
    body: `<div class="day-page hp nh" id="islands" data-home="dashboard" data-home-role="${homeRole(cabinet)}"><h1 class="visually-hidden">Главная</h1>${data.payment ?? ""}${renewal(cabinet)}${body}</div>`,
    scripts: ["/home.js", "/knowledge.js", "/community.js"],
  });
}
