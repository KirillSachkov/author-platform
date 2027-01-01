// The blocks of Home. The page puts them together. Every kind of information has its own
// form: the course is a card with steps, the news a list, the sessions one strip.
import { newsKind, newsRoute } from "./announcements-page.js";
import { cardArt, fallbackCover } from "./catalogue-cover.js";
import { chaptersOf } from "./chapter-block.js";
import { cover } from "./course-art.js";
import { recordedOf, type Recorded } from "./event-tile.js";
import { communityLink, type HomeData } from "./home-data.js";
import {
  clock,
  isMember,
  longDate,
  shortDate,
  progressOf,
} from "./cabinet-shell.js";
import {
  cardBadge,
  artBadge,
  lessonsCount,
  cardLength,
  courseCard,
  courseInProgress,
  courseRoute,
  inGeneralFeed,
} from "./course-cards.js";
import { artwork, icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { finishedCurrentProgramme } from "./learner-page.js";
import {
  liveRoute,
  nextSession,
  piece,
  recordingRoute,
  whenSession,
} from "./live-parts.js";
import { entryIcon, kindNames, setRoute, toolsRoute } from "./tools.js";
import { onboardingDone, renderSteps, onboarding } from "./onboarding.js";
import type {
  KnowledgeCard,
  LearnerProgramme,
} from "../../packages/contracts/learning.js";
import type { LiveItem } from "../../packages/contracts/live.js";

type Courses = HomeData["cabinet"]["courses"];
export function byLastVisit(a: Courses[number], b: Courses[number]) {
  return (b.progress?.visitedAt ?? "").localeCompare(
    a.progress?.visitedAt ?? "",
  );
}
export function currentCourse(courses: Courses) {
  return (
    courses
      .filter(
        (c) =>
          (c.progress?.visitedAt && c.progress.resume) || courseInProgress(c),
      )
      .sort(byLastVisit)[0] ??
    courses.find((c) => !c.progress?.completedAt) ??
    courses[0]
  );
}
const more = (label: string, route: string) =>
  `<a class="hm-more" href="${route}">${label}${icon("chevron", 16)}</a>`;
export const heading = (title: string, link = "") =>
  `<div class="hm-head"><h2>${title}</h2>${link}</div>`;
// The name of a card stands inside it, quieter than the name of a section.
const caption = (symbol: string, title: string, link = "") =>
  `<header class="hm-cap">${icon(symbol, 17)}<h2>${title}</h2>${link}</header>`;
const unseen = '<i class="hm-dot" role="img" aria-label="Не просмотрено"></i>';
const fresh = '<i class="kc-new" role="img" aria-label="Новое"></i>';

// A long chapter shows the lessons around the current one.
const omitted = '<li class="hm-gap" aria-label="Пропущенные уроки">…</li>';
function steps(
  programme: LearnerProgramme,
  started: boolean,
  current: string | undefined,
) {
  const facts = new Map(programme.materials.map((m) => [m.id, m]));
  const chapters = chaptersOf(programme).filter((c) => c.lessons.length);
  const chapter =
    (started &&
      chapters.find((c) => c.lessons.some((l) => l.materialId === current))) ||
    chapters[0];
  if (!chapter) return "";
  const title = chapter.number
    ? `Глава ${chapter.number}. ${chapter.title}`
    : "";
  const { lessons } = chapter;
  const known = lessons.flatMap((l) => facts.get(l.materialId) ?? []);
  if (!known.length) return "";
  const at = Math.max(
    known.findIndex((m) => m.id === current),
    0,
  );
  const from = started ? Math.max(0, at - 2) : 0;
  const end = started ? at + 3 : 4;
  const rows = known.slice(from, end).map((m, index) => {
    const now = index + from === at && m.id === current;
    const state = now ? "now" : m.completed ? "done" : "";
    const mark = m.completed && !now ? icon("check", 11) : "";
    const name = m.route
      ? `<a href="${h(m.route)}">${h(m.title)}</a>`
      : `<span>${h(m.title)}</span>`;
    return `<li class="${state}"${now ? ' aria-current="step"' : ""}><i>${mark}</i>${name}<small>${cardLength(m)}</small></li>`;
  });
  if (from) rows.unshift(omitted);
  if (end < known.length) rows.push(omitted);
  return `<div class="hm-chapter">${title ? `<h3>${h(title)}</h3>` : ""}<ol class="hm-steps">${rows.join("")}</ol></div>`;
}
export function study({ cabinet, programme }: HomeData) {
  const c = currentCourse(cabinet.courses);
  if (!c) return "";
  const { started, pct } = progressOf(c);
  const resume = c.progress?.resume;
  const finished = finishedCurrentProgramme(c.progress);
  const label = finished
    ? "Курс завершён"
    : started
      ? "Продолжить обучение"
      : "Начать обучение";
  const route = courseRoute(c.id);
  const total = c.progress?.total ?? c.lessons;
  const done = c.progress?.done ?? 0;
  const lessons =
    programme?.id === c.id && !finished
      ? steps(programme, started, resume?.id)
      : "";
  // Without the programme the lesson to return to still has a name.
  const place =
    !lessons && resume && resume.title !== c.title
      ? `<p>${h(resume.title)}</p>`
      : "";
  return `<section class="hm-card hm-study" aria-label="${label}"><a class="hm-cover" href="${route}" tabindex="-1" aria-hidden="true">${cover(c.cover)}</a><div><h2><a href="${route}">${h(c.title)}</a></h2>${place}${lessons}<div class="hm-progress"><small>${finished ? label : started ? `Пройдено ${done} из ${total}` : "Ещё не начат"}</small><small>${pct}%</small><span class="hm-bar" role="progressbar" aria-label="Прогресс курса" aria-valuenow="${done}" aria-valuemax="${total || 1}"><i style="width:${pct}%"></i></span></div><a class="hm-go" href="${h(resume?.route ?? route)}">${icon("play", 14)}${finished ? "Повторить" : started ? "Продолжить" : "Начать"}${c.stopped ? " с " + clock(c.stopped.position) : ""}</a></div></section>`;
}

type Community = NonNullable<HomeData["community"]>;
const chatRow = (title: string, sub: string, action: string, link: string) =>
  `<a class="hm-card hm-chat" ${link}><i>${icon("tg", 22)}</i><span><b>${h(title)}</b><small>${sub}</small></span><u>${action}</u></a>`;
// Two targets may lead to one chat of Telegram.
function chats(community: Community | null, except?: Community | null) {
  const shown = new Set(except?.rows.flatMap((r) => [r.id, r.url]));
  return (community?.rows ?? [])
    .filter((chat) => !shown.has(chat.id) && !(chat.url && shown.has(chat.url)))
    .map((chat) => {
      const { route, external } = communityLink(chat);
      return chatRow(
        chat.title,
        chat.state === "unavailable"
          ? "Пока не удалось проверить"
          : chat.kind === "channel"
            ? "Новости и анонсы"
            : "Вопросы и общение",
        external || chat.state === "unavailable"
          ? "Открыть"
          : community?.linked
            ? "Вступить"
            : "Подключить",
        `href="${h(route)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ""}`,
      );
    })
    .join("");
}
// The first steps stay until they are passed. Then the chat takes their place.
export function people(data: HomeData): { steps: string; chats: string } {
  const { cabinet, seen, authorChat, authorClub } = data;
  if (!isMember(cabinet))
    return {
      steps: "",
      chats:
        (authorClub?.rows.length
          ? chats(authorClub)
          : authorChat
            ? chatRow(
                "Чат клуба",
                "Вопросы и общение",
                "Открыть",
                `href="${h(authorChat)}" target="_blank" rel="noopener noreferrer"`,
              )
            : "") + chats(data.community, authorClub),
    };
  const { community } = data;
  if (!community) return { steps: "", chats: "" };
  if (onboardingDone(community, seen))
    return { steps: "", chats: chats(community) };
  return {
    steps: `<section class="hm-card clubPanel">${caption("compass", "С чего начать")}<div class="steps">${onboarding("club", renderSteps(community, { scope: "club", seen, widget: true }))}</div></section>`,
    chats: "",
  };
}

function localLink(link: string | null, host?: string) {
  if (!link || link.startsWith("/")) return link;
  const url = URL.parse(link);
  return url && url.host === host?.toLowerCase() ? url.pathname : null;
}
const lessonOf = (link: string | null) =>
  /^\/(?:courses\/[\da-f-]{36}\/)?lessons\/([\da-f-]{36})/.exec(
    link ?? "",
  )?.[1];
const courseOf = (link: string | null) =>
  /^\/courses\/([\da-f-]{36})(?:[?#]|$)/.exec(link ?? "")?.[1];
type News = NonNullable<HomeData["news"]>;
// What the author keeps on Home. A row opens the material itself.
export function pinned(data: HomeData, news: News) {
  if (!news.length) return "";
  const cards = new Map(data.cards?.map((c) => [c.id, c]));
  const rows = news.map((n) => {
    const link = localLink(n.link, data.host);
    const card = cards.get(lessonOf(link) ?? "");
    const courseId = courseOf(link);
    const course = data.cabinet.courses.find((c) => c.id === courseId);
    const { cls, art } = newsKind(n);
    const picture = card
      ? cardArt(card, !!card.route, "84px")
      : course
        ? cover(course.cover)
        : `<span class="hm-kind ${cls}">${artwork("anDart-" + art)}</span>`;
    return `<a class="hm-pin" href="${newsRoute}/${n.id}${n.link ? "?open=1" : ""}"><span class="hm-pic" aria-hidden="true">${picture}</span><span><b>${data.openedNews.has(n.id) ? "" : unseen}${h(n.title)}</b><span class="hm-text">${h(n.text)}</span></span><small>${longDate(n.publishedAt, "ifDifferent")}</small></a>`;
  });
  return `<section class="hm-card">${caption("pin", "Закреплённое")}${rows.join("")}</section>`;
}

function row(
  href: string,
  art: string,
  title: string,
  meta: string,
  mark = "",
) {
  return `<a class="hm-row" href="${h(href)}"><span class="hm-pic" aria-hidden="true">${art}</span><span><b>${mark}${h(title)}</b><small>${meta}</small></span></a>`;
}
// Keep the dates of course releases independent of their individual lessons.
export function latest(data: HomeData, news: News) {
  const links = news.map((n) => localLink(n.link, data.host));
  const told = new Set([
    ...links.map(lessonOf),
    ...(data.lives ?? []).flatMap((e) => e.materials),
  ]);
  const pinnedCourses = new Set(links.map(courseOf));
  const items = [
    ...(data.cards ?? []).flatMap((card) =>
      card.route && !card.live && inGeneralFeed(card) && !told.has(card.id)
        ? [{ card, route: card.route, date: card.fact?.publishedAt ?? "" }]
        : [],
    ),
    ...data.cabinet.courses.flatMap((course) =>
      course.publishedAt && !pinnedCourses.has(course.id)
        ? [{ course, route: courseRoute(course.id), date: course.publishedAt }]
        : [],
    ),
  ].sort((a, b) => b.date.localeCompare(a.date));
  if (!items.length) return "";
  const rows = (data.allLatest ? items : items.slice(0, 7)).map((item) => {
    const { route, date } = item;
    const c = "card" in item ? item.card : item.course;
    // Home marks unread items even after the catalogue's five-day "new" window.
    const unread =
      "card" in item
        ? (item.card.unread ?? item.card.fresh)
        : !progressOf(item.course).started &&
          !data.openedCourses?.has(item.course.id);
    const [art, source] =
      "card" in item
        ? [
            cardArt(item.card, true, "116px") + cardBadge(item.card),
            item.card.courses[0]?.title ?? item.card.fact?.topic ?? "Знания",
          ]
        : [
            cover(item.course.cover) + artBadge("Курс"),
            lessonsCount(item.course.lessons),
          ];
    return `<a class="hm-row" href="${h(route)}"><span class="hm-pic">${art}</span><b>${unread ? unseen : ""}${h(c.title)}</b><small>${h(source)}</small>${date ? `<time datetime="${date}">${shortDate(date)}</time>` : ""}</a>`;
  });
  const link =
    items.length <= 7
      ? ""
      : data.allLatest
        ? more("Свернуть", "/#latest")
        : more("Все новинки", "/?tab=latest#latest");
  return `<section class="hm-card hm-latest" id="latest"><header class="hm-cap"><h2>${isMember(data.cabinet) ? "Новое в клубе" : "Новинки"}</h2>${link}</header>${rows.join("")}</section>`;
}

function coming(event: LiveItem) {
  const [day, month] = longDate(event.at).split(" ");
  const soon = whenSession(event);
  const kicker =
    soon === "уже начался" ? "Эфир уже начался" : "Ближайший эфир · " + soon;
  const weekday = piece(event.at, { weekday: "long" });
  const time = piece(event.at, { hour: "2-digit", minute: "2-digit" });
  return `<a class="hm-soon" href="${liveRoute}/${event.id}"><span class="hm-date"><b>${day}</b>${month}</span><span><small>${kicker}</small><b>${h(event.title)}</b><small>${weekday.charAt(0).toUpperCase() + weekday.slice(1)}, ${time} МСК</small></span></a>`;
}
function recording(r: Recorded) {
  const card = r.card?.route ? { ...r.card, live: true } : undefined;
  const length = card ? cardLength(card) : "";
  return row(
    recordingRoute(r.id),
    card ? cardArt(card, true, "104px") : fallbackCover(r.title, r.id, "live"),
    r.title,
    ["Запись", r.at && longDate(r.at, "ifDifferent"), length]
      .filter(Boolean)
      .join(" · "),
    card?.fresh ? fresh : "",
  );
}
/** On a phone it is the main way into the section. */
export function tools({ tools = [] }: HomeData) {
  const items = tools.map((tool) => {
    const icon = entryIcon(
      { id: tool.bundleId, version: tool.version },
      tool.kind,
      tool.icon,
    );
    return `<a href="${h(setRoute({ id: tool.bundleId }, tool.id))}" title="${h(tool.summary)}">${icon(40)}<span><b>${h(tool.title)}</b><small>${kindNames[tool.kind].one}</small></span></a>`;
  });
  return items.length
    ? `<section>${heading("Инструменты", more("Все инструменты", toolsRoute))}<div class="hm-card hm-tools">${items.join("")}</div></section>`
    : "";
}

export function sessions(data: HomeData) {
  const lives = data.lives ?? [];
  const event = nextSession(lives);
  const cards = new Map(data.cards?.map((c) => [c.id, c]));
  const items = [
    ...(event ? [coming(event)] : []),
    ...recordedOf(lives, cards).map(recording),
  ].slice(0, 3);
  return items.length
    ? `<section>${heading("Эфиры", more("Все эфиры", liveRoute))}<div class="hm-card hm-air">${items.join("")}</div></section>`
    : "";
}

export function shelf({ cabinet }: HomeData) {
  const { courses } = cabinet;
  const current = currentCourse(courses);
  // The course already on the page is repeated only while there are few of them.
  const list = (
    courses.length > 3 ? courses.filter((c) => c !== current) : courses
  ).toSorted(byLastVisit);
  return courses.length > 1
    ? `<section>${heading("Курсы", more("Все курсы", "/courses"))}<div class="ccards">${list.slice(0, 3).map(courseCard).join("")}</div></section>`
    : "";
}

export function own(data: HomeData) {
  const open = (data.cards ?? []).filter((c) => c.route);
  const resume = currentCourse(data.cabinet.courses)?.progress?.resume?.id;
  const recent = open
    .filter((c) => c.recent && c.id !== resume)
    .sort((a, b) => b.recent!.localeCompare(a.recent!));
  const list = (
    symbol: string,
    title: string,
    cards: KnowledgeCard[],
    link = "",
  ) =>
    cards.length
      ? `<section class="hm-card hm-list">${caption(symbol, title, link)}${cards
          .slice(0, 4)
          .map(
            (c) =>
              `<a href="${h(c.route!)}"><b>${h(c.title)}</b><small>${cardLength(c)}</small></a>`,
          )
          .join("")}</section>`
      : "";
  const lists =
    list("clock", "Недавно открывал", recent) +
    list(
      "mark",
      "Закладки",
      open.filter((c) => c.saved),
      more("Все", "/courses/library?filter=saved"),
    );
  return lists ? `<div class="hm-half">${lists}</div>` : "";
}
