// The page of a course: where the reader is and its programme. Chapters are headings on a
// thin line, every lesson is a card. The sections of the course live in the sidebar.
import type { LearnerProgramme } from "../../packages/contracts/learning.js";
import type { LiveItem } from "../../packages/contracts/live.js";
import { longDate, plural, progressOf } from "./cabinet-shell.js";
import { cardArt, fallbackCover } from "./catalogue-cover.js";
import { chaptersOf, moduleCount } from "./chapter-block.js";
import { cardFacts, lessonsCount } from "./course-cards.js";
import { nextSession, piece, whenSession } from "./live-parts.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { cover } from "./course-art.js";
import { materialKind, recordedLesson } from "./linked-recording.js";
import { moment } from "./video-time.js";

type Lesson = LearnerProgramme["materials"][number];
interface CourseScene {
  course: LearnerProgramme;
  lives: LiveItem[];
  // The first steps of the course and its chats, drawn by the platform.
  steps: string;
  fresh: string;
  // When the whole course was finished.
  finished: string;
  route: (lesson: Lesson) => string;
  // The number of a lesson as its own page tells it.
  place: (lesson: Lesson) => string;
}
const part = (n: number, all: number) =>
  all ? Math.round((100 * n) / all) : 0;

function scene({ course }: CourseScene) {
  const facts = new Map(course.materials.map((m) => [m.id, m]));
  const resume = course.progress?.resume;
  const chapters = chaptersOf(course).map((c) => {
    const lessons = c.lessons.flatMap((p) => facts.get(p.materialId) ?? []);
    return {
      ...c,
      lessons,
      done: lessons.filter((m) => m.completed).length,
      now: lessons.some((m) => m.id === resume?.id),
    };
  });
  const { started } = progressOf(course);
  const total = course.progress?.total ?? course.materials.length;
  const done = course.progress?.done ?? 0;
  const over = total > 0 && done === total;
  const numbered = chapters.filter((c) => c.number).length;
  return {
    chapters,
    resume: facts.get(resume?.id ?? "") ?? course.materials[0],
    action: over ? "Повторить" : started ? "Продолжить" : "Начать",
    total,
    done,
    meta: [
      numbered ? plural(numbered, ["глава", "главы", "глав"]) : "",
      lessonsCount(total),
    ]
      .filter(Boolean)
      .join(" · "),
  };
}
type Scene = ReturnType<typeof scene>;
type Chapter = Scene["chapters"][number];
// One line of progress, a part for each chapter. The words stand beside it.
const byChapter = (s: Scene) =>
  `<span class="nc-parts" aria-hidden="true">${s.chapters
    .filter((c) => c.lessons.length)
    .map(
      (c) =>
        `<i style="flex:${c.lessons.length}"><b style="width:${part(c.done, c.lessons.length)}%"></b></i>`,
    )
    .join("")}</span>`;

function lessonCard(m: Lesson, view: CourseScene) {
  const { fact } = m;
  // The draft of an author comes without facts.
  const kind = fact
    ? materialKind(m.id, fact)
    : m.video || recordedLesson(m.id)
      ? "video"
      : "text";
  const [format, length] = fact
    ? cardFacts(m)
    : [kind === "video" ? "Видео" : "Текст", ""];
  const current = m.id === view.course.progress?.resume?.id;
  const position =
    current && !m.completed && kind === "video" ? fact?.position : 0;
  const watched =
    position && fact?.seconds
      ? `<progress aria-hidden="true" value="${position}" max="${fact.seconds}"></progress>`
      : "";
  const about =
    position && length
      ? `<span class="ncc-stop"><span class="sr">Остановка на </span>${moment(position)} из ${length}</span>`
      : `<span>${length ? `<span class="sr">${format}, </span>${length}` : format}</span>`;
  const art = fact
    ? cardArt(m, true, "112px")
    : fallbackCover(m.title, m.id, kind);
  const done = m.completed
    ? `<span class="ncc-tick">${icon("check", 15, { label: "Изучено", style: "stroke-width: 2" })}</span>`
    : "";
  return `<a class="ncc-lesson${m.completed ? " is-done" : ""}" href="${view.route(m)}"${current ? ' aria-current="step"' : ""}><span class="kc-art">${art}${watched}</span><span class="ncc-about"><span class="ncc-line"><span>${view.place(m)}</span>${about}</span><span class="ncc-title">${h(m.title)}</span></span>${done}</a>`;
}
function chapterHead(c: Chapter) {
  const all = c.lessons.length;
  const state = !all
    ? "В планах"
    : c.done === all
      ? `${icon("check", 13)}Изучено`
      : c.done
        ? `<progress aria-hidden="true" value="${c.done}" max="${all}"></progress>${moduleCount(c.done, all)}`
        : lessonsCount(all);
  return `<header class="ncc-chapter"><h2><span class="ncc-index">Глава ${c.number}</span> ${h(c.title)}</h2><span class="ncc-count">${state}</span></header>`;
}
function programme(s: Scene, view: CourseScene) {
  const cards = (c: Chapter) =>
    c.lessons.length
      ? `<div class="ncc-lessons">${c.lessons.map((m) => lessonCard(m, view)).join("")}</div>`
      : "";
  const shown = s.chapters.filter((c) => c.number || c.lessons.length);
  if (!shown.length)
    return '<p class="empty">В программе пока нет опубликованных уроков.</p>';
  // The line leads from chapter to chapter, so a course without chapters has none.
  if (!shown.some((c) => c.number))
    return `<section aria-label="Уроки">${shown.map(cards).join("")}</section>`;
  const state = (c: Chapter) =>
    !c.number
      ? " is-loose"
      : !c.lessons.length
        ? " is-planned"
        : c.done === c.lessons.length
          ? " is-done"
          : c.now
            ? " is-now"
            : "";
  return `<ol class="ncc-thread">${shown.map((c) => `<li class="ncc-knot${state(c)}">${c.number ? chapterHead(c) : ""}${cards(c)}</li>`).join("")}</ol>`;
}
export function coursePage(view: CourseScene) {
  const { course } = view;
  const s = scene(view);
  const event = nextSession(view.lives);
  const go = s.resume
    ? `<a class="iprimary" href="${view.route(s.resume)}">${icon("play", 15)}${s.action}</a>`
    : "";
  const progress = course.progress?.total
    ? `<div class="ncc-total">${byChapter(s)}<span>Изучено ${s.done} из ${s.total}</span>${view.finished}</div>`
    : "";
  return `<div class="nc"><header class="ncc-head"><span class="ncc-mark">${cover(course.cover ?? "first")}</span><div class="ncc-name"><h1 class="h1">${h(course.title)}</h1><p>${s.meta}</p></div>${go}${progress}</header>${event ? `<a class="ncc-live" href="/courses/live/${event.id}?from=course">${icon("radio", 18)}<span><b>${h(event.title)}</b><small>Эфир ${whenSession(event)} · ${longDate(event.at)}, ${piece(event.at, { hour: "2-digit", minute: "2-digit" })} МСК</small></span>${icon("chevron", 18)}</a>` : ""}${view.steps}${view.fresh}<div id="chapters">${programme(s, view)}</div><!--/programme--></div>`;
}
