// One page for everything a reader opens to study: a lesson of a course, a material
// of its own, the recording of a session and a session that is still ahead.
// Only the sidebar tells them apart.
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import type {
  LearnerProgramme,
  PublicationFact,
} from "../../packages/contracts/learning.js";
import type { LiveItem } from "../../packages/contracts/live.js";
import {
  cabinetPage,
  wordmark,
  type CabinetPage,
  knowledgeMenu,
  longDate,
  shortDate,
  personalMenu,
} from "./cabinet-shell.js";
import { chapterBlock, lessonsOf, moduleOf } from "./chapter-block.js";
import { cover } from "./course-art.js";
import { courseMenu, coursePanel, courseRoute } from "./course-cards.js";
import { artwork, icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { lessonPlace } from "./learner-page.js";
import { lessonHref, type LessonSource } from "./lesson-source.js";
import { inDays, piece } from "./live-parts.js";

type Lesson = LearnerProgramme["materials"][number];
export interface CourseContext {
  programme: LearnerProgramme;
  count: number | null;
  guide: boolean;
}
const linkIcon =
  '<svg class="i" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13.5a4.2 4.2 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-1.2 1.2"></path><path d="M14 10.5a4.2 4.2 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l1.2-1.2"></path></svg>';
const copyIcon =
  '<svg class="i" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><rect x="8.5" y="8.5" width="11" height="11" rx="3"></rect><path d="M15.5 5.5a2 2 0 0 0-2-2h-7a3 3 0 0 0-3 3v7a2 2 0 0 0 2 2"></path></svg>';
const reading =
  '<div class="rprog" role="progressbar" aria-label="Прочитано" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i style="width: 0%"></i></div>';

export interface LessonView {
  title: string;
  id: string;
  routeCourse: string | null;
  courseContext?: CourseContext | undefined;
  programme: LearnerProgramme | null;
  cabinet: Cabinet | null;
  content: string;
  signIn: string;
  completed: boolean | null;
  saved: boolean | null;
  deferPlayback?: boolean;
  fact?: PublicationFact | undefined;
  club?: boolean;
  received?: { at: string; personal: boolean } | undefined;
  markable?: boolean;
  preview?: string;
  // The page the reader came from, and how the steps of the course keep it.
  source?: LessonSource | null;
  // The courses of a material opened by its own address.
  courses?: { id: string; title: string }[];
  live?: boolean;
  discuss?: string;
}
function signInCard(view: LessonView) {
  if (view.completed !== null || view.preview) return "";
  return `<div class="signcta" style="margin-top: 8px"><div class="rt"><div class="bt">Прогресс сохранится после входа</div></div><a class="btn btn-pri" data-learning-sign-in href="${h(view.signIn)}">Войти</a></div>`;
}

// A signed-in reader's visit keeps the place to return to.
const visits = (view: LessonView) =>
  (view.completed === null ? "" : " data-visit") +
  (view.deferPlayback ? " data-defer-playback" : "");

// A phone keeps the way back in the bar above the page, beside the place in the course,
// so the actions below have room for their words. A computer hides the bar.
function topBar(back: Paper["back"], place = "") {
  const label = h(back.label);
  return `<div class="lbar"><a class="lbk" data-back data-return href="${h(back.route)}" title="${label}"${place ? ` aria-label="Назад: ${label}"` : ""}>${icon("arrow", 18)}${place ? "" : `<span>${label}</span>`}</a>${place ? `<button type="button" class="lpr" data-open-sheet="programme-sheet" aria-haspopup="dialog">${icon("list", 18)}<span>${h(place)}</span>${icon("down", 18)}</button>` : ""}</div>`;
}

// A material stands alone for everyone without the site: a link from the bot opens it for
// whoever has the link, a reader's own page leads to it and takes back.
export function alonePage(view: {
  title: string;
  about: string;
  content: string;
  text: string;
  deferPlayback: boolean;
  // The link of the bot reports that its material was shown.
  delivered?: boolean;
  own?: boolean;
}) {
  const place = view.own
    ? `<a class="ab" href="/">${icon("arrow", 18)}<span>Назад</span></a>`
    : wordmark;
  return cabinetPage({
    title: view.title,
    cabinet: null,
    screen: "solo",
    bars: reading,
    body: `<div class="lwrap"><article class="lpad alone"${view.delivered ? " data-delivered" : ""}${view.own ? " data-visit" : ""}${view.deferPlayback ? " data-defer-playback" : ""}><div class="acts">${place}<button type="button" class="ab go" data-copy-delivery>${copyIcon}<span>Скопировать для агента</span></button></div>${heading(view.title, view.about ? `<p class="mabout"><span>${view.about}</span></p>` : "")}<textarea class="dtext" data-delivery-text hidden readonly rows="10" aria-label="Текст для агента">${h(view.text)}</textarea><div class="prose">${view.content}</div></article></div>`,
    scripts: ["/learning.js", "/delivery.js"],
  });
}

interface Belongs {
  title: string;
  route: string;
  cover: string;
}
interface Paper {
  title: string;
  back: { label: string; route: string };
  // Buttons beside the way back, and the one that leads on.
  tools?: string;
  forward?: string;
  about: string[];
  courses?: Belongs[];
  content: string;
  end?: string;
  attributes?: string;
}
// One course is a link, several fold into a list: the line stays one line.
function belongs(courses: Belongs[]) {
  const art = (c: Belongs) => `<span class="mc-art">${cover(c.cover)}</span>`;
  const [first] = courses;
  if (!first) return "";
  if (courses.length === 1)
    return `<a class="mc" href="${h(first.route)}" title="Открыть в курсе">${art(first)}<b>${h(first.title)}</b>${icon("chevron", 15)}</a>`;
  return `<details class="mc-many"><summary class="mc"><span class="mc-pile">${courses.slice(0, 3).map(art).join("")}</span><b>В ${courses.length} курсах</b>${icon("down", 15)}</summary><nav aria-label="Курсы с этим материалом">${courses.map((c) => `<a href="${h(c.route)}">${art(c)}<b>${h(c.title)}</b>${icon("chevron", 15)}</a>`).join("")}</nav></details>`;
}
const heading = (title: string, line: string) =>
  `<header class="mhd"><h1 class="h1${title.length > 50 ? " long" : ""}">${h(title)}</h1>${line ? `<div class="mline">${line}</div>` : ""}</header>`;
// The way back, the actions, the title and one quiet line about the material.
function paper(p: Paper) {
  const about = p.about
    .filter(Boolean)
    .map((a) => `<span>${a}</span>`)
    .join("");
  const line =
    (about ? `<p class="mabout">${about}</p>` : "") + belongs(p.courses ?? []);
  return `<div class="lwrap"><article class="lpad"${p.attributes ?? ""}><nav class="acts" aria-label="Действия с материалом"><div class="acl"><a class="ab ico bk" data-back data-return href="${h(p.back.route)}" title="${h(p.back.label)}">${icon("arrow", 18)}<span class="abl">Назад</span></a>${p.tools ?? ""}</div>${p.forward ?? ""}</nav>${heading(p.title, line)}${p.content}${p.end ?? ""}</article></div>`;
}
const coverOf = (cabinet: Cabinet | null, id: string) =>
  cabinet?.courses.find((c) => c.id === id)?.cover ?? "first";

// The player and the text speak for themselves: the line keeps the date and the topic.
function aboutMaterial({ fact, live, club }: LessonView) {
  return [
    live ? "Запись эфира" : "",
    fact?.publishedAt ? shortDate(fact.publishedAt) : "",
    fact?.topic
      ? `<a href="/courses/library?topic=${encodeURIComponent(fact.topic)}">${h(fact.topic)}</a>`
      : "",
    club ? "Для участников клуба" : "",
  ];
}
function tools(view: LessonView) {
  const { id, preview } = view;
  const save =
    view.saved === null
      ? ""
      : `<button type="button" class="ab ico sv${view.saved ? " on" : ""}" data-bookmark="${id}" aria-pressed="${view.saved}">${icon("mark", 18)}<span class="abl" data-label>${view.saved ? "Сохранено" : "Сохранить"}</span></button>`;
  const share = preview
    ? ""
    : `<button type="button" class="ab ico" data-share="/lessons/${id}">${linkIcon}<span class="abl" data-label>Поделиться</span></button>`;
  return save + studied(view) + share;
}
function studied(view: LessonView) {
  return view.completed === null || view.markable === false
    ? ""
    : `<button type="button" class="ab st${view.completed ? " on" : ""}" data-completed="${view.completed}" aria-pressed="${view.completed}"><span class="abm">${icon("check", 14, { style: "stroke-width: 2.6" })}</span><span class="abl">Изучено</span></button>`;
}
// The end of the text offers what is left to do: the mark and the next step.
function ending(view: LessonView, kicker: string, title: string, on = "") {
  const mark = studied(view);
  return mark || on
    ? `<nav class="acts end" hidden aria-label="Действия в конце материала"><div class="fin"><small>${kicker}</small><b>${h(title)}</b></div><div class="acl">${mark}${on}</div></nav>`
    : "";
}
const scripts = (view: LessonView) => [
  view.preview ? "/video-client.js" : "/learning.js",
  "/knowledge.js",
  "/learning-sign-in.js",
];
const prose = (view: LessonView) => `<div class="prose">${view.content}</div>`;

function materialPage(view: LessonView) {
  const { cabinet, courseContext, source } = view;
  const back = source ?? {
    label: cabinet ? "К знаниям" : "На главную",
    route: cabinet ? "/courses/library" : "/",
  };
  const parent = back.route;
  const atHome = Boolean(source) && ["/", "/?tab=materials"].includes(parent);
  const current = parent.startsWith("/club/collections/")
    ? "collections"
    : parent.startsWith("/club/navigation")
      ? "navigator"
      : parent.startsWith("/courses/live")
        ? "lives"
        : new URLSearchParams(parent.split("?")[1]).get("filter") === "saved"
          ? "saved"
          : "all";
  return cabinetPage({
    title: view.title,
    cabinet,
    section: courseContext ? "courses" : atHome ? "home" : "knowledge",
    ...(courseContext
      ? { panelCourse: coursePanel(courseContext.programme) }
      : {}),
    bars: reading + topBar(back) + (view.preview ?? ""),
    menu: courseContext
      ? courseMenu(courseContext.programme, {
          active: source?.guide ? "navigation" : "lives",
          lives: courseContext.count,
          guide: courseContext.guide,
        })
      : atHome
        ? personalMenu(parent === "/" ? "overview" : "materials")
        : cabinet
          ? knowledgeMenu(cabinet, current)
          : [],
    body: () =>
      paper({
        title: view.title,
        back,
        tools: tools(view),
        about: aboutMaterial(view),
        // Inside a course the sidebar already names it.
        courses:
          view.preview || courseContext
            ? []
            : (view.courses ?? []).map((c) => ({
                title: c.title,
                route: lessonHref(
                  `/courses/${c.id}/lessons/${view.id}`,
                  source,
                ),
                cover: coverOf(cabinet, c.id),
              })),
        content: prose(view),
        end: ending(view, "Конец материала", view.title) + signInCard(view),
        attributes: visits(view),
      }),
    scripts: scripts(view),
  });
}
export function lessonPage(view: LessonView) {
  const { programme, id, routeCourse, cabinet, preview = "" } = view;
  if (!routeCourse) return materialPage(view);
  const previewing = Boolean(preview);
  const programmeRoute = previewing
    ? "/author/courses/" + routeCourse + "?preview=1"
    : courseRoute(routeCourse);
  const ordered = programme?.materials ?? [];
  const index = ordered.findIndex((m) => m.id === id);
  const next = ordered[index + 1];
  const p = programme?.progress;
  const skipped = ordered.find((m) => m.id === p?.missing && m.id !== id);
  // Steps inside the course keep the page the reader came from.
  const source = view.source;
  const back = source ?? { label: "К программе", route: programmeRoute };
  const address = (m: Lesson) => {
    const route = m.route ?? `/courses/${routeCourse}/lessons/${m.id}`;
    return previewing
      ? "/author" + route + "?preview=1"
      : lessonHref(route, source);
  };
  const here = programme && moduleOf(programme, id);
  const nextModule = next && programme && moduleOf(programme, next.id);
  const optional =
    next &&
    programme?.entries
      .flatMap(lessonsOf)
      .some((l) => l.materialId === next.id && l.optional);
  const kicker = optional
    ? "Дальше · материал"
    : nextModule && nextModule !== here && "title" in nextModule
      ? `Дальше · глава «${h(nextModule.title)}»`
      : "Дальше";
  const hint = next ? `${kicker}: ${h(next.title)}` : "";
  const forward = next
    ? `<a class="ab go" data-next href="${h(address(next))}" aria-label="${hint}" title="${hint}"><span>Дальше</span>${icon("next", 18)}</a>`
    : `<a class="ab go" data-back href="${programmeRoute}"><span>Программа</span>${icon("next", 18)}</a>`;
  const place = programme ? lessonPlace(programme, id) : "";
  const context: Partial<CabinetPage> = programme
    ? {
        panelCourse: coursePanel(programme, {
          route: programmeRoute,
          tree: { here: id, route: address },
        }),
        menu: courseMenu(programme, {
          active: "lesson",
          preview: previewing,
          lives: programme.full && !previewing ? null : undefined,
        }),
        sheets: `<button type="button" class="scrim" data-scrim="programme-sheet" data-close-sheet aria-label="Закрыть программу" hidden></button><div class="sheet" id="programme-sheet" role="dialog" aria-modal="true" aria-label="Программа курса" hidden><div class="grab"></div><div class="shd"><a class="rt" href="${programmeRoute}"><span class="h2">${h(programme.title)}</span><span class="rsub">Страница курса</span></a><button type="button" class="iconbtn" data-close-sheet aria-label="Закрыть">${icon("cross")}</button></div><div class="shch">${chapterBlock(programme, { here: id, scope: "sheet", route: address })}</div></div>`,
      }
    : {};
  return cabinetPage({
    title: view.title,
    cabinet,
    section: "courses",
    screen: "lesson",
    // A phone has no sidebar, so the bar also names the place and opens the programme.
    bars: reading + topBar(back, place) + preview,
    ...context,
    body: () =>
      paper({
        title: view.title,
        back,
        tools: tools(view),
        forward,
        about: [],
        content: prose(view),
        end: `${ending(view, next ? kicker : "Последний урок", next?.title ?? programme?.title ?? view.title, forward)}${signInCard(view)}${view.discuss ?? ""}${skipped?.route && skipped !== next && p?.resume?.id === skipped.id ? `<a class="link" href="${h(address(skipped))}">К пропущенному уроку · ${h(skipped.title)}${icon("arrowsmall", 16)}</a>` : ""}`,
        attributes: visits(view),
      }),
    scripts: scripts(view),
  });
}

// A session ahead is the page of its future recording.
export function sessionPage(view: {
  event: LiveItem;
  cabinet: Cabinet;
  back: LessonSource;
  context?: CourseContext | undefined;
  // Materials of a finished session, the recording first.
  materials: { title: string; route: string }[];
}) {
  const { event, cabinet, context, materials } = view;
  const [recording, ...extra] = materials;
  const begun = event.started || Date.parse(event.at) <= Date.now();
  const time = piece(event.at, { hour: "2-digit", minute: "2-digit" });
  const course = cabinet.courses.find((c) => c.id === event.courseId);
  const well = `<section class="await"><div class="await-when"><b>${longDate(event.at)}</b><span><time datetime="${h(event.at)}">${piece(event.at, { weekday: "long" })}, ${time} МСК</time></span></div>${artwork("anDart-live")}<div class="await-do">${
    recording
      ? `<a class="btn btn-acc" href="${h(recording.route)}">${icon("play", 16)}Смотреть запись</a>`
      : `<a class="btn btn-acc" href="${h(event.link)}" rel="noreferrer">${icon("radio", 18)}Перейти на встречу</a>`
  }</div></section>`;
  const rest = recording
    ? extra.length
      ? `<h2>Материалы эфира</h2><div class="rows">${extra.map((m) => `<a class="row" href="${h(m.route)}"><span class="ic ic-mut">${icon("doc", 18)}</span><span class="rt"><span class="rtitle">${h(m.title)}</span></span>${icon("chevron", 18, { cls: "mutc" })}</a>`).join("")}</div>`
      : ""
    : `<p class="await-note">После эфира здесь появится запись.</p>`;
  return cabinetPage({
    title: event.title,
    cabinet,
    section: context ? "courses" : "knowledge",
    ...(context ? { panelCourse: coursePanel(context.programme) } : {}),
    menu: context
      ? courseMenu(context.programme, {
          active: "lives",
          lives: context.count,
          guide: context.guide,
        })
      : knowledgeMenu(cabinet, "lives"),
    bars: topBar(view.back),
    body: () =>
      paper({
        title: event.title,
        back: view.back,
        about: [
          icon("radio", 16) + "Эфир",
          recording ? "прошёл" : begun ? "уже начался" : inDays(event.at),
        ],
        courses:
          course && !context
            ? [
                {
                  title: course.title,
                  route: courseRoute(course.id),
                  cover: course.cover,
                },
              ]
            : [],
        content: `<div class="prose">${well}${rest}</div>`,
      }),
  });
}
