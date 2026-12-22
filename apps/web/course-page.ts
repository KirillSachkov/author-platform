// The page of a course: where the reader is, what comes next and the chapters.
// Its sections and lessons live in the sidebar, so the page has no switch of its own.
import type { LearnerProgramme } from "../../packages/contracts/learning.js";
import type { LiveItem } from "../../packages/contracts/live.js";
import { longDate, plural, progressOf } from "./cabinet-shell.js";
import { chaptersOf } from "./chapter-block.js";
import { lessonsCount } from "./course-cards.js";
import { nearest } from "./event-tile.js";
import { piece, whenSession } from "./live-parts.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { cover } from "./course-art.js";

type Lesson = LearnerProgramme["materials"][number];
interface CourseScene {
  course: LearnerProgramme;
  lives: LiveItem[];
  // The first steps of the course and its chats, drawn by the platform.
  steps: string;
  // Chapters as cards that open in a dialog.
  cards: string;
  fresh: string;
  // When the whole course was finished.
  finished: string;
  route: (lesson: Lesson) => string;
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
  const { started, pct } = progressOf(course);
  const total = course.progress?.total ?? course.materials.length;
  const done = course.progress?.done ?? 0;
  const over = total > 0 && done === total;
  const numbered = chapters.filter((c) => c.number).length;
  return {
    chapters,
    resume: facts.get(resume?.id ?? "") ?? course.materials[0],
    action: over ? "Повторить" : started ? "Продолжить" : "Начать",
    started,
    pct,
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
// One line of progress, a part for each chapter.
const byChapter = (s: Scene) =>
  `<span class="nc-parts" role="img" aria-label="Пройдено ${s.done} из ${s.total}">${s.chapters
    .filter((c) => c.lessons.length)
    .map(
      (c) =>
        `<i style="flex:${c.lessons.length}"><b style="width:${part(c.done, c.lessons.length)}%"></b></i>`,
    )
    .join("")}</span>`;
// The chapters are cards, their lessons open in a window.
export function coursePage(view: CourseScene) {
  const { course } = view;
  const s = scene(view);
  const event = nearest(view.lives);
  const go = s.resume
    ? `<a class="iprimary" href="${view.route(s.resume)}">${icon("play", 15)}${s.action}</a>`
    : "";
  const progress = course.progress?.total
    ? `<div class="ncc-bar"><p><span>Изучено ${s.done} из ${s.total}</span><b>${s.pct}%</b></p>${byChapter(s)}${view.finished || (s.resume ? `<p class="nc-next"><span>${s.started ? "Дальше" : "Первый урок"}: <a href="${view.route(s.resume)}">${h(s.resume.title)}</a></span></p>` : "")}</div>`
    : "";
  return `<div class="nc"><header class="ncc-head"><span class="ncc-mark">${cover(course.cover ?? "first")}</span><div class="ncc-name"><h1 class="h1">${h(course.title)}</h1><p>${s.meta}</p></div>${go}${progress}</header>${event ? `<a class="ncc-live" href="/courses/live/${event.id}?from=course">${icon("radio", 18)}<span><b>${h(event.title)}</b><small>Эфир ${whenSession(event)} · ${longDate(event.at)}, ${piece(event.at, { hour: "2-digit", minute: "2-digit" })} МСК</small></span>${icon("chevron", 18)}</a>` : ""}${view.steps}${view.fresh}<div class="cm" id="chapters"><div class="prog">${view.cards}</div></div></div>`;
}
