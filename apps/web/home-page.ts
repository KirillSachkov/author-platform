import {
  heading,
  latest,
  own,
  people,
  pinned,
  sessions,
  shelf,
  study,
  tools,
} from "./home-blocks.js";
import { liveRoute, nextSession } from "./live-parts.js";
import { type HomeData, communityLink } from "./home-data.js";
export type { HomeData } from "./home-data.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import { cabinetPage, homeRole, isMember } from "./cabinet-shell.js";
import { lead, row } from "./course-cards.js";
import { artwork, icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

export const failed = (text: string, route = "/") =>
  `<div class="errcard" role="status"><div class="bt">${text}</div><a class="btn btn-pri" href="${h(route)}">Повторить</a></div>`;

export function communityLinks(community: HomeData["community"]) {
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
export function renewal(cabinet: Cabinet) {
  return !isMember(cabinet) && cabinet.club.previous && !cabinet.author
    ? `<div class="lapse">${icon("crown", 20)}<b>Клуб закончился</b><a class="btn sm btn-acc" href="/club">Продлить</a></div>`
    : "";
}
// What is new stands on the left, the reader's own course on the right.
function top(data: HomeData) {
  const event = nextSession(data.lives ?? []);
  // The session on the page is not announced a second time.
  const news = (data.news ?? []).filter(
    (n) => n.pinned && (!event || n.link !== `${liveRoute}/${event.id}`),
  );
  const { steps, chats } = people(data);
  const main = latest(data, news) + pinned(data, news);
  const side = steps + study(data) + chats;
  if (!main || !side)
    return main || side ? `<div class="hm-top one">${main}${side}</div>` : "";
  return `<div class="hm-top"><div class="hm-main">${main}</div><div class="hm-side">${side}</div></div>`;
}
// Home uses the reader's existing routes. No local role is required.
export function homePage(data: HomeData) {
  const { cabinet, community } = data;
  const errors = [
    !community && failed("Не удалось загрузить сообщества"),
    !data.news && failed("Не удалось загрузить закреплённое"),
    !data.cards && failed("Не удалось загрузить материалы"),
    !data.lives && failed("Не удалось загрузить эфиры"),
  ]
    .filter(Boolean)
    .join("");
  const body =
    top(data) +
      (errors ? `<div class="hm-errors">${errors}</div>` : "") +
      shelf(data) +
      sessions(data) +
      tools(data) +
      own(data) ||
    `<div class="emptycard hm-empty"><span>${artwork("cover-first")}</span><div>${heading("Здесь появятся твои курсы и материалы")}<a class="hm-go" href="/courses">Посмотреть курсы</a></div></div>`;
  return cabinetPage({
    title: "Главная",
    cabinet,
    section: "home",
    body: `<div class="hm" data-home="dashboard" data-home-role="${homeRole(cabinet)}"><h1 class="visually-hidden">Главная</h1>${data.payment ?? ""}${data.clubOrder ? "" : renewal(cabinet)}${body}</div>`,
    scripts: ["/home.js", "/community.js"],
  });
}
