import { cardArt, fallbackCover } from "./catalogue-cover.js";
import { type HomeData, mainChat } from "./home-data.js";
import { isMember, progressOf, clock, longDate } from "./cabinet-shell.js";
import {
  courseRoute,
  courseInProgress,
  courseMeta,
  cardLabel,
} from "./course-cards.js";
import { icon, artwork } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { finishedCurrentProgramme, lessonPlace } from "./learner-page.js";
import {
  recordingId,
  recordingRoute,
  upcoming,
  nextSession,
  shortTime,
  liveRoute,
} from "./live-page.js";
import { clubProgress, renderSteps, onboarding } from "./onboarding.js";
import { recordingFor } from "./linked-recording.js";
import type { KnowledgeCard } from "../../packages/contracts/learning.js";

type Courses = HomeData["cabinet"]["courses"];
export function currentCourse(courses: Courses) {
  return (
    courses
      .filter(
        (c) =>
          (c.progress?.visitedAt && c.progress.resume) || courseInProgress(c),
      )
      .sort((a, b) =>
        (b.progress?.visitedAt ?? "").localeCompare(
          a.progress?.visitedAt ?? "",
        ),
      )[0] ??
    courses.find((c) => !c.progress?.completedAt) ??
    courses[0]
  );
}
const copy = (name: string, meta: string) =>
  `<span class="icopy"><strong>${h(name)}</strong><small>${h(meta)}</small></span>`;
const bar = (pct: number) =>
  `<span class="imeter"><i style="width:${pct}%"></i></span>`;
export function personalLinks(active?: "courses" | "materials") {
  const link = (
    tab: "courses" | "materials",
    symbol: "grid" | "mark",
    title: string,
  ) =>
    `<a href="/?tab=${tab}"${active === tab ? ' aria-current="page"' : ""}>${icon(symbol, 18)}${title}</a>`;
  return `<nav class="imobile" aria-label="Личные разделы">${link("courses", "grid", "Мои курсы")}${link("materials", "mark", "Мои материалы")}</nav>`;
}
const links = personalLinks();
function study({ cabinet, programme }: HomeData) {
  const c = currentCourse(cabinet.courses);
  if (!c) return "";
  const { pct, text, started } = progressOf(c);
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
  return `<section class="isle i-study"><div class="ihead">${title}</div>
 <div class="ifocus"><div class="ithumb">${artwork("cover-" + c.cover)}</div><div class="igrow">${resume ? `<small>${h(c.title)}</small>` : ""}<h2>${h(resume?.title ?? c.title)}</h2><small>${h([place, text ? text + " пройдено" : courseMeta(c)].filter(Boolean).join(" · "))}</small></div>
 <div class="iactions"><a class="iprimary" href="${h(resume?.route ?? route)}">${icon("play", 15)}${finished ? "Повторить" : started ? "Продолжить" : "Начать"}${c.stopped ? " с " + clock(c.stopped.position) : ""}</a>${resume ? `<a class="isecond" href="${route}">Программа</a>` : ""}</div></div><div class="iline">${bar(pct)}<b>${pct}%</b></div>${links}</section>`;
}
function courses(items: Courses) {
  if (!items.length) return "";
  return `<div class="boardMid"><section class="isle i-courses" data-block="courses"><div class="ihead">Мои курсы<a class="ilink" href="/?tab=courses">Все ${icon("chevron", 16)}</a></div><div class="ishelf">${items
    .slice(0, 3)
    .map((c) => {
      const { pct, text } = progressOf(c);
      return `<a class="itile" href="${courseRoute(c.id)}"><span class="iposter">${artwork("cover-" + c.cover)}</span>${copy(c.title, courseMeta(c))}<span class="iline">${bar(pct)}${text || "Не начат"}</span></a>`;
    })
    .join("")}</div></section></div>`;
}
function club(data: HomeData) {
  const { cabinet, community, seen } = data;
  if (!isMember(cabinet)) return "";
  const chat = mainChat(community);
  const { steps, done } = community
    ? clubProgress(community, seen)
    : { steps: 0, done: 0 };
  const info = cabinet.club.expires
    ? "Доступ до " + longDate(cabinet.club.expires, true)
    : "Бессрочный доступ";
  const navigation = data.guides.some((g) => g.kind === "navigation")
    ? "/club/navigation"
    : null;
  return `<aside class="clubPanel"><div class="clubHead"><strong>Клуб</strong>${navigation ? '<a class="ilink" href="/club/navigation">Маршруты</a>' : ""}</div>
 ${chat ? `<a class="irow" href="${h(chat.route)}"><span class="istamp t1">${icon("tg", 19)}</span>${copy("Сообщество", chat.title)}${icon("chevron", 16)}</a>` : ""}
 <a class="irow" href="/club"><span class="istamp t2">${icon("crown", 19)}</span>${copy("Подписка", info)}${icon("chevron", 16)}</a>
 ${steps ? `<section class="isle i-start"><details><summary><span class="meter" style="--pct:${(100 * done) / steps}%"><b>${done}/${steps}</b></span>Знакомство с клубом ${icon("down", 18)}</summary><div class="steps">${onboarding("club", renderSteps(community, { scope: "club", seen }))}</div></details></section>` : ""}</aside>`;
}
function broadcasts(data: HomeData) {
  const lives = data.lives ?? [];
  const next = nextSession(
    lives.filter(upcoming).sort((a, b) => a.at.localeCompare(b.at)),
  );
  const cards = new Map(data.cards?.map((c) => [c.id, c]));
  const records = new Map<
    string,
    { title: string; route: string; at: string }
  >();
  for (const e of lives) {
    const id = recordingId(e);
    if (id)
      records.set(id, {
        title: cards.get(id)?.title ?? e.title,
        route: recordingRoute(id),
        at: e.at,
      });
  }
  for (const c of cards.values())
    if (
      c.route &&
      c.live &&
      !records.has(c.id) &&
      !lives.some((e) => e.materials.includes(c.id))
    )
      records.set(c.id, {
        title: c.title,
        route: c.route,
        at: c.fact?.publishedAt ?? "",
      });
  if (!next && !records.size)
    return data.cabinet.lives
      ? `<a class="ilink" href="${liveRoute}">Все эфиры ${icon("chevron", 16)}</a>`
      : "";
  const visible = 2;
  const tiles = [...records]
    .sort((a, b) => b[1].at.localeCompare(a[1].at))
    .map(([id, e], i) => {
      const time =
        recordingFor(id, cards.get(id)?.fact?.publishedAt)?.seconds ??
        cards.get(id)?.fact?.seconds;
      const card = cards.get(id);
      const artwork = card?.route
        ? cardArt({ ...card, live: true }, true)
        : fallbackCover(e.title, id, "live");
      return `<a class="itile" href="${h(e.route)}" ${i >= visible ? "hidden" : ""}><span class="iposter catalogue-art">${artwork}<span class="catalogue-kind">Эфир${time ? " · " + clock(time) : ""}</span></span>${copy(e.title, e.at ? longDate(e.at) : "Запись")}${!next && records.size === 1 ? `<span class="watchReplay">${icon("play", 15)}Смотреть</span>` : ""}</a>`;
    });
  return `<section class="replay" aria-label="Эфиры"><div class="ihead"><a href="${liveRoute}">Эфиры ${icon("chevron", 16)}</a>${tiles.length > visible ? `<div class="replayNav"><button data-shift="-1" aria-label="Предыдущая запись">${icon("prev", 18)}</button><button data-shift="1" aria-label="Следующая запись">${icon("next", 18)}</button></div>` : ""}</div>
 <div class="airGrid">${next ? `<a class="airPlan" href="${liveRoute}/${next.id}"><span class="airTag">${icon("radio", 19)} Ближайший эфир</span><strong>${h(next.title)}</strong><span class="airDate">${shortTime(next.at)} МСК ${icon("chevron", 16)}</span></a>` : ""}
 ${tiles.length ? `<div class="airRecords" aria-live="polite"><div class="ishelf" data-visible="${visible}">${tiles.join("")}</div></div>` : ""}</div></section>`;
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
  return `<article class="libItem" data-latest="${latest}" ${latest ? "" : "hidden"} data-received="${received}"><a class="libOpen" href="${h(c.route!)}"><span class="libArt t${(i + 1) % 4}">${img}</span><span class="libText"><small>${icon(video ? "video" : "book", 16)}${h(label)}${f?.publishedAt ? " · " + longDate(f.publishedAt) : ""}</small><strong>${h(c.title)}</strong>${f?.excerpt ? `<span>${h(f.excerpt)}</span>` : ""}</span></a><button class="libMark" data-bookmark="${c.id}" aria-label="${c.saved ? "Убрать из сохранённого" : "Сохранить"}" aria-pressed="${c.saved}">${icon("mark", 18)}</button></article>`;
}
function library(data: HomeData) {
  const available = (data.cards ?? [])
    .filter((c) => c.route)
    .sort((a, b) =>
      (b.fact?.publishedAt ?? "").localeCompare(a.fact?.publishedAt ?? ""),
    );
  const latest = new Set(available.filter((c) => !c.live).slice(0, 6));
  const items = available.flatMap((c) => {
    const received = c.received.some((r) => r.active);
    return latest.has(c) || c.saved || received ? [{ c, received }] : [];
  });
  if (!items.length && !data.files?.length) return "";
  const files = (data.files ?? [])
    .map(
      (f) =>
        `<article class="libItem" data-received="true" hidden><a class="libOpen" href="/courses/library${f.id ? "#file-" + h(f.id) : "?filter=mine"}"><span class="libArt t2">${fallbackCover(f.title, f.id ?? f.title, "file")}</span><span class="libText"><small>Файл</small><strong>${h(f.title)}</strong></span></a></article>`,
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
    )}</nav></div><div class="libGrid">${items.map(({ c, received }, i) => material(c, i, latest.has(c), received)).join("")}${files}</div><p class="empty" ${latest.size ? "hidden" : ""}>${data.files && data.cards ? "Здесь пока нет материалов" : "Часть материалов недоступна"}</p></section>`;
}
export function homePrototype(
  data: HomeData,
  sections: {
    notices: string;
    errors: string;
    community: string;
    renewal: string;
  },
) {
  const top = study(data) + club(data);
  const body =
    (top ? `<div class="boardTop">${top}</div>` : "") +
    courses(data.cabinet.courses) +
    sections.notices +
    sections.community +
    broadcasts(data) +
    library(data);
  return `<div class="day-page hp" id="islands" data-home="dashboard"><h1 class="visually-hidden">Главная</h1>${data.payment ?? ""}${sections.renewal}${data.cabinet.courses.length ? "" : links}${body || (sections.errors ? "" : '<div class="emptycard">Здесь появятся твои курсы и материалы</div>')}${sections.errors}</div>`;
}
