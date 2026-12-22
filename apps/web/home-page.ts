import { fallbackCover } from "./catalogue-cover.js";
import { byLastVisit, homePrototype } from "./home-prototype.js";
import { type HomeData, communityLink } from "./home-data.js";
export type { HomeData } from "./home-data.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import { newsBoard } from "./announcements-page.js";
import {
  cabinetPage,
  hero,
  isMember,
  personalMenu,
  sectionHead,
} from "./cabinet-shell.js";
import {
  courseCard,
  lead,
  previewTile,
  materialCard,
  row,
} from "./course-cards.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

const failed = (text: string, route = "/") =>
  `<div class="errcard" role="status"><div class="bt">${text}</div><a class="btn btn-pri" href="${h(route)}">Повторить</a></div>`;

interface Tile {
  label: string;
  route: string;
  icon: string;
  cls?: string;
}
export function tiles(items: Tile[]) {
  return `<div class="navtiles">${items.map((t) => `<a class="navt${t.cls ? " " + t.cls : ""}" href="${h(t.route)}"><span class="navti">${icon(t.icon, 22)}</span><span class="navtl">${h(t.label)}</span></a>`).join("")}</div>`;
}
function personalMaterialRows(data: Pick<HomeData, "cards" | "files">) {
  const own = (data.cards ?? [])
    .filter((c) => c.saved || c.received.length)
    .sort((a, b) => (b.recent ?? "").localeCompare(a.recent ?? ""));
  return [
    ...(data.files ?? []).map(
      (f) =>
        `<a class="kc" href="/courses/library${f.id ? "?filter=received#file-" + h(f.id) : "?filter=mine"}">${previewTile(h(f.title), "Файл", fallbackCover(f.title, f.id ?? f.title, "file"), "template")}</a>`,
    ),
    ...own.map((c) => materialCard(c)),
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
// Home uses the reader's existing routes. No local role is required.
export function homePage(data: HomeData) {
  const member = isMember(data.cabinet);
  const { cabinet, community, lives, cards, news } = data;
  const heading = (name: string, route: string) =>
    sectionHead(name, { label: "Все", route });
  const notices = news?.length
    ? `<section>${heading("Объявления", "/courses/announcements")}${newsBoard(news.slice(0, 2), lives ?? [])}</section>`
    : "";
  const errors = [
    !community && failed("Не удалось загрузить сообщества"),
    !news && failed("Не удалось загрузить объявления"),
    !cards && failed("Не удалось загрузить материалы"),
    !data.files && failed("Не удалось загрузить полученные файлы"),
    !lives && failed("Не удалось загрузить эфиры"),
  ]
    .filter(Boolean)
    .join("");
  return cabinetPage({
    title: "Главная",
    cabinet,
    section: "home",
    menu: personalMenu("overview"),
    body: homePrototype(data, {
      notices,
      errors,
      community: member ? "" : communityLinks(community),
      renewal: renewal(cabinet),
    }),
    scripts: ["/home.js", "/live.js", "/knowledge.js", "/community.js"],
  });
}
