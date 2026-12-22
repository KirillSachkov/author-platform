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
  type CabinetPage,
  knowledgeMenu,
  longDate,
  mobileMenuButton,
  personalMenu,
} from "./cabinet-shell.js";
import { chapterBlock, lessonsOf, moduleOf } from "./chapter-block.js";
import { cover } from "./course-art.js";
import {
  courseMenu,
  coursePanel,
  courseRoute,
  kindLabel,
} from "./course-cards.js";
import { artwork, icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { lessonPlace } from "./learner-page.js";
import type { LessonSource } from "./lesson-source.js";
import { inDays, piece } from "./live-parts.js";

type Lesson = LearnerProgramme["materials"][number];
export interface CourseContext {
  programme: LearnerProgramme;
  count: number | null;
  guide: boolean;
}
const duration = (seconds: number) => {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const rest = minutes % 60;
  return minutes < 60
    ? `${minutes} мин`
    : `${Math.floor(minutes / 60)} ч${rest ? ` ${rest} мин` : ""}`;
};
const linkIcon =
  '<svg class="i" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13.5a4.2 4.2 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-1.2 1.2"></path><path d="M14 10.5a4.2 4.2 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l1.2-1.2"></path></svg>';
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
  needsTelegramLink?: boolean;
  fact?: PublicationFact | undefined;
  club?: boolean;
  received?: { at: string; personal: boolean } | undefined;
  markable?: boolean;
  preview?: string;
  guide?: { title: string; route: string };
  // The page the reader came from, and how the steps of the course keep it.
  source?: LessonSource | null;
  sourceQuery?: string;
  // The courses of a material opened by its own address.
  courses?: { id: string; title: string }[];
  live?: boolean;
  // The length of the recording a material carries.
  recording?: { seconds: number | undefined } | undefined;
  discuss?: string;
}
function telegramCard(view: LessonView) {
  if (!view.needsTelegramLink) return "";
  const action = view.cabinet
    ? '<a class="btn btn-pri" href="/account">Проверить кабинет</a>'
    : `<a class="btn btn-pri" data-learning-sign-in href="${h(view.signIn)}">Войти через Telegram</a>`;
  return `<div class="signcta" style="margin-top: 8px"><div class="rt"><div class="bt">Сохрани материал в кабинете</div><div class="bx">Используй тот Telegram, в который бот прислал материал.</div></div>${action}</div>`;
}
function signInCard(view: LessonView) {
  if (view.completed !== null || view.needsTelegramLink || view.preview)
    return telegramCard(view);
  return `<div class="signcta" style="margin-top: 8px"><div class="rt"><div class="bt">Прогресс сохранится после входа</div></div><a class="btn btn-pri" data-learning-sign-in href="${h(view.signIn)}">Войти</a></div>`;
}

// A signed-in reader's visit keeps the place to return to.
const visits = (view: LessonView) =>
  (view.completed === null ? "" : " data-visit") +
  (view.deferPlayback ? " data-defer-playback" : "");

interface Paper {
  title: string;
  back: { label: string; route: string };
  // Buttons beside the way back, and the one that leads on.
  tools?: string;
  forward?: string;
  about: string[];
  courses?: { title: string; route: string; cover: string }[];
  content: string;
  end?: string;
  attributes?: string;
}
// The way back, the actions, the title and one quiet line about the material.
function paper(p: Paper) {
  const about = p.about.filter(Boolean);
  const courses = (p.courses ?? []).map(
    (c) =>
      `<a href="${h(c.route)}"><span>${cover(c.cover)}</span>${h(c.title)}${icon("chevron", 15)}</a>`,
  );
  return `<div class="lwrap"><article class="lpad"${p.attributes ?? ""}><nav class="acts" aria-label="Действия с материалом"><div class="acl"><a class="ab ico bk" data-back data-return href="${h(p.back.route)}" title="${h(p.back.label)}">${icon("arrow", 18)}<span class="abl">Назад</span></a>${p.tools ?? ""}</div>${p.forward ?? mobileMenuButton}</nav><header class="mhd"><h1 class="h1${p.title.length > 50 ? " long" : ""}">${h(p.title)}</h1>${about.length ? `<p class="mabout">${about.map((a) => `<span>${a}</span>`).join("")}</p>` : ""}${courses.length ? `<nav class="mcourses" aria-label="Курсы с этим материалом"><span>${courses.length > 1 ? "В курсах" : "В курсе"}</span>${courses.join("")}</nav>` : ""}</header>${p.content}${p.end ?? ""}</article></div>`;
}
const coverOf = (cabinet: Cabinet | null, id: string) =>
  cabinet?.courses.find((c) => c.id === id)?.cover ?? "first";

// What it is and how long it takes, the same words for a lesson and a recording.
function aboutMaterial(view: LessonView, standalone: boolean) {
  const { fact } = view;
  const watched = Boolean(view.recording) || fact?.kind === "video";
  const seconds = view.recording?.seconds ?? fact?.seconds;
  return [
    watched
      ? icon(view.live ? "radio" : "video", 16) +
        (view.live ? "Запись эфира" : "Видео")
      : fact?.kind === "file"
        ? icon("clip", 16) + h(kindLabel(fact))
        : fact
          ? icon("book", 16) + "Текст"
          : "",
    watched && seconds ? duration(seconds) : "",
    !watched && fact?.kind === "text" && fact.minutes
      ? `${fact.minutes} мин`
      : "",
    standalone && fact?.publishedAt
      ? longDate(fact.publishedAt, "ifDifferent")
      : "",
    standalone && fact?.topic
      ? `<a href="/courses/library?topic=${encodeURIComponent(fact.topic)}">${h(fact.topic)}</a>`
      : "",
    standalone && view.club ? "Для участников клуба" : "",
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
  const { cabinet, courseContext, guide, source } = view;
  const back = guide
    ? { label: guide.title, route: guide.route }
    : (source ?? {
        label: cabinet ? "К знаниям" : "На главную",
        route: cabinet ? "/courses/library" : "/",
      });
  const parent = back.route;
  const atHome =
    Boolean(guide ?? source) && ["/", "/?tab=materials"].includes(parent);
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
    bars: reading + (view.preview ?? ""),
    menu: courseContext
      ? courseMenu(courseContext.programme, {
          active: guide ? "navigation" : "lives",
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
        about: aboutMaterial(view, true),
        // Inside a course the sidebar already names it.
        courses:
          view.preview || courseContext
            ? []
            : (view.courses ?? []).map((c) => ({
                title: c.title,
                route: `/courses/${c.id}/lessons/${view.id}`,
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
  const source = view.guide
    ? { label: view.guide.title, route: view.guide.route }
    : view.source;
  const origin = view.sourceQuery ?? "";
  const address = (m: Lesson) => {
    const route = m.route ?? `/courses/${routeCourse}/lessons/${m.id}`;
    return previewing ? "/author" + route + "?preview=1" : route + origin;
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
    : `<a class="ab go" data-back href="${programmeRoute}"><span>К программе</span>${icon("next", 18)}</a>`;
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
    // A phone has no sidebar, so the bar names the place and opens the programme.
    bars: `${reading}${programme ? `<div class="lbar"><button type="button" class="lpr" data-open-sheet="programme-sheet" aria-haspopup="dialog">${icon("list", 18)}<span>${h(place)}</span>${icon("down", 18)}</button>${mobileMenuButton}</div>` : ""}${preview}`,
    ...context,
    body: () =>
      paper({
        title: view.title,
        back: source ?? { label: "К программе", route: programmeRoute },
        tools: tools(view),
        forward,
        about: aboutMaterial(view, false),
        content: prose(view),
        end: `${ending(view, next ? kicker : "Последний урок", next?.title ?? programme?.title ?? view.title, forward)}${signInCard(view)}${view.discuss ?? ""}${skipped?.route && skipped !== next && p?.resume?.id === skipped.id ? `<a class="link" href="${h(skipped.route)}">К пропущенному уроку · ${h(skipped.title)}${icon("arrowsmall", 16)}</a>` : ""}`,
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
