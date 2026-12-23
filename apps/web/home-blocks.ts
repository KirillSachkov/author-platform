// The blocks of Home. The page puts them together.
import { newsKind, newsRoute } from "./announcements-page.js";
import { cardArt, fallbackCover } from "./catalogue-cover.js";
import { cover } from "./course-art.js";
import type { HomeData } from "./home-data.js";
import {
  canPreviewClub,
  clock,
  isMember,
  longDate,
  progressOf,
  shortDate,
} from "./cabinet-shell.js";
import {
  cardLabel,
  courseInProgress,
  courseMeta,
  courseRoute,
  inGeneralFeed,
} from "./course-cards.js";
import { artwork, icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { finishedCurrentProgramme, lessonPlace } from "./learner-page.js";
import { renderSteps, onboarding } from "./onboarding.js";
import { recordingFor } from "./linked-recording.js";
import type { KnowledgeCard } from "../../packages/contracts/learning.js";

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
const copy = (name: string, meta: string) =>
  `<span class="icopy"><strong>${h(name)}</strong><small>${h(meta)}</small></span>`;
function bar(course: Courses[number], segmented = false) {
  const { pct } = progressOf(course);
  const total = course.progress?.total ?? course.lessons;
  const done = course.progress?.done ?? 0;
  const fill = total ? (100 * done) / total : 0;
  const steps =
    segmented && total > 1 && total <= 12
      ? ` style="--step:${100 / total}%"`
      : "";
  return `<span class="iline"><span class="imeter" role="progressbar" aria-label="Прогресс курса" aria-valuenow="${done}" aria-valuemax="${total || 1}"${steps}><i style="width:${fill}%"></i></span><b>${pct}%</b></span>`;
}
export function study({ cabinet, programme }: HomeData) {
  const c = currentCourse(cabinet.courses);
  if (!c) return "";
  const { started } = progressOf(c);
  const resume = c.progress?.resume;
  const place =
    resume && programme?.id === c.id ? lessonPlace(programme, resume.id) : "";
  const finished = finishedCurrentProgramme(c.progress);
  const title = finished
    ? "Курс завершён"
    : started
      ? "Продолжить обучение"
      : "Начать обучение";
  const route = courseRoute(c.id);
  return `<section class="isle i-study" aria-label="${title}">
 <div class="ifocus"><a class="ithumb" href="${route}" tabindex="-1" aria-hidden="true">${cover(c.cover)}</a>
 <div class="igrow"><small>${resume && resume.title !== c.title ? `<strong>${h(c.title)}</strong>` : ""}<span>${h(finished ? title : place || courseMeta(c))}</span></small>
 <h2>${h(resume?.title ?? c.title)}</h2>${bar(c, true)}
 <div class="iactions"><a class="iprimary" href="${h(resume?.route ?? route)}">${icon("play", 15)}${finished ? "Повторить" : started ? "Продолжить" : "Начать"}${c.stopped ? " с " + clock(c.stopped.position) : ""}</a>${resume ? `<a class="isecond" href="${route}">Программа</a>` : ""}</div></div></div></section>`;
}
export function club(data: HomeData) {
  const { cabinet, seen } = data;
  const member = isMember(cabinet);
  const community = member ? data.community : data.authorClub;
  if (!member && !community) return "";
  const info = cabinet.club.expires
    ? "Доступ до " + longDate(cabinet.club.expires, true)
    : "Бессрочный доступ";
  const crown = `<span class="istamp t2">${icon("crown", 19)}</span>${copy("Подписка", info)}`;
  // Unlimited access has no payments or renewal to manage.
  const subscription = cabinet.club.expires
    ? `<a class="irow" href="/club">${crown}${icon("chevron", 18)}</a>`
    : `<div class="irow">${crown}</div>`;
  const navigation = data.guides.some((g) => g.kind === "navigation")
    ? "/club/navigation"
    : null;
  return `<aside class="clubPanel" aria-label="С чего начать">
 <div class="steps">${onboarding("club", community ? renderSteps(community, { scope: "club", seen, widget: true, authorShortcut: canPreviewClub(cabinet) }) : undefined)}</div>
 ${navigation ? `<a class="irow" href="/club/navigation"><span class="istamp t3">${icon("compass", 19)}</span>${copy("Маршруты", "С чего начать и куда идти дальше")}${icon("chevron", 18)}</a>` : ""}
 ${member ? subscription : ""}</aside>`;
}
// Announcements as short stories: a ring marks those not opened yet.
export function stories(
  news: NonNullable<HomeData["news"]>,
  opened: Set<string>,
) {
  if (!news.length) return "";
  const list = news.map((n) => {
    const { cls, art, kicker } = newsKind(n);
    const seen = opened.has(n.id);
    return `<a class="ns-one${seen ? " seen" : ""}" href="${newsRoute}/${n.id}" title="${h(n.title)}"><span class="${cls}"><small>${kicker}</small>${artwork("anDart-" + art)}<b>${h(n.title)}</b></span>${seen ? "" : '<span class="sr">Не просмотрено</span>'}</a>`;
  });
  return `<nav class="ns" aria-label="Объявления">${list.join("")}<a class="ns-one ns-all" href="${newsRoute}"><span>${icon("bell", 22)}<b>Все объявления</b></span></a></nav>`;
}

function material(
  c: KnowledgeCard,
  i: number,
  latest: boolean,
  received: boolean,
) {
  const f = c.fact;
  const linked = recordingFor(c.id, f?.publishedAt);
  const video = linked || f?.kind === "video";
  const label = cardLabel(c);
  const img = cardArt(c, !!c.route);
  // An excerpt that only repeats the title says nothing new.
  const excerpt = f?.excerpt?.includes(c.title.trim()) ? "" : f?.excerpt;
  return `<article class="libItem" data-latest="${latest}" ${latest ? "" : "hidden"} data-received="${received}"><a class="libOpen" href="${h(c.route!)}"><span class="libArt t${(i + 1) % 4}">${img}</span><span class="libText"><small>${icon(video ? "video" : "book", 16)}${h(label)}${f?.publishedAt ? " · " + shortDate(f.publishedAt) : ""}</small><strong>${h(c.title)}</strong>${excerpt ? `<span>${h(excerpt)}</span>` : ""}</span></a><button class="libMark" data-bookmark="${c.id}" aria-label="${c.saved ? "Убрать из сохранённого" : "Сохранить"}" aria-pressed="${c.saved}">${icon("mark", 18)}</button></article>`;
}
export function library(data: HomeData) {
  const available = (data.cards ?? [])
    .filter((c) => c.route)
    .sort((a, b) =>
      (b.fact?.publishedAt ?? "").localeCompare(a.fact?.publishedAt ?? ""),
    );
  const latest = new Set(
    available.filter((c) => !c.live && inGeneralFeed(c)).slice(0, 6),
  );
  const items = available.flatMap((c) => {
    const received = c.received.some((r) => r.active);
    return latest.has(c) || c.saved || received ? [{ c, received }] : [];
  });
  if (!items.length && !data.files?.length) return "";
  const files = (data.files ?? [])
    .map(
      (f) =>
        `<article class="libItem" data-received="true" hidden><a class="libOpen" href="/courses/library${f.id ? "?filter=received#file-" + h(f.id) : "?filter=mine"}"><span class="libArt t2">${fallbackCover(f.title, f.id ?? f.title, "file")}</span><span class="libText"><small>Файл</small><strong>${h(f.title)}</strong></span></a></article>`,
    )
    .join("");
  return `<section class="libraryBlock"><div class="libHead"><h2>Материалы</h2><nav aria-label="Выбор материалов">${Object.entries(
    { latest: "Последние", saved: "Сохранённые", received: "Полученные" },
  )
    .map(
      ([key, title]) =>
        `<button data-library="${key}" aria-pressed="${key === "latest"}">${title}</button>`,
    )
    .join(
      "",
    )}</nav><a class="ilink" href="/courses/library">Все материалы ${icon("chevron", 16)}</a></div><div class="libGrid">${items.map(({ c, received }, i) => material(c, i, latest.has(c), received)).join("")}${files}</div><p class="empty" ${latest.size ? "hidden" : ""}>${data.files && data.cards ? "Здесь пока нет материалов" : "Часть материалов недоступна"}</p></section>`;
}
