import { plural, progressBar } from "./cabinet-shell.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import type { LearnerProgramme } from "../../packages/contracts/learning.js";

type Entry = LearnerProgramme["entries"][number];
export type Place = { materialId: string; optional?: boolean | undefined };
export const lessonsOf = (entry: Entry): Place[] =>
  "lessons" in entry ? entry.lessons : [entry];
export interface Chapter {
  id: string;
  // Lessons between modules have neither a title nor a number.
  title: string;
  number: number;
  lessons: Place[];
}
export function moduleOf(course: LearnerProgramme, id: string | undefined) {
  return course.entries.find(
    (e) => "lessons" in e && e.lessons.some((p) => p.materialId === id),
  );
}
// Modules in their order; neighbouring lessons outside modules form one list.
export function chaptersOf(course: LearnerProgramme): Chapter[] {
  const chapters: Chapter[] = [];
  let number = 0;
  for (const entry of course.entries) {
    const last = chapters.at(-1);
    if ("lessons" in entry)
      chapters.push({
        id: entry.id,
        title: entry.title,
        number: ++number,
        lessons: entry.lessons,
      });
    else if (last && !last.number) last.lessons = [...last.lessons, entry];
    else
      chapters.push({ id: entry.id, title: "", number: 0, lessons: [entry] });
  }
  return chapters;
}
const check = icon("check", 15, { style: "stroke-width: 1.8" });
// The only place that draws the state of a lesson in a list. A title beside a done mark
// is muted unless the lesson is the current one.
export function lessonMark(state: {
  completed?: boolean | undefined;
  current: boolean;
  optional: boolean;
}) {
  if (state.completed) return `<span class="sti done">${check}</span>`;
  if (state.current) return '<span class="sti cur"></span>';
  return `<span class="sti${state.optional ? " opt" : ""}"></span>`;
}
// The number stays in place; a finished module is told by its count.
export const moduleNumber = (number: number, current: boolean) =>
  `<span class="mnum${current ? " here" : ""}">${number || "·"}</span>`;
export const moduleCount = (done: number, all: number, unit = "") =>
  `${all > 0 && done === all ? icon("check", 13, { style: "stroke-width: 2.2" }) : ""}${done} из ${all}${unit}`;

interface Block {
  here: string;
  scope: string;
  route: (lesson: LearnerProgramme["materials"][number]) => string;
}
// The choice of a module and its lessons inside a lesson: one block for the side menu
// and for the sheet. Elements with data-live are refreshed after a mark.
export function chapterBlock(
  course: LearnerProgramme,
  { here, scope, route }: Block,
) {
  const facts = new Map(course.materials.map((m) => [m.id, m]));
  const resume = course.progress?.resume?.id;
  const all = chaptersOf(course).map((chapter) => ({
    ...chapter,
    lessons: chapter.lessons.filter((p) => facts.has(p.materialId)),
  }));
  const chapters = all.filter((chapter) => chapter.lessons.length);
  const modules = course.entries.filter((e) => "lessons" in e).length;
  const current =
    chapters.find((c) => c.lessons.some((p) => p.materialId === here)) ??
    chapters[0];
  if (!current)
    return '<p class="empty">В программе пока нет опубликованных уроков.</p>';
  const reading: Chapter = current;
  const only = all.length === 1;
  const titleOf = (c: Chapter) =>
    c.title ||
    (c.lessons.length === 1
      ? (facts.get(c.lessons[0]?.materialId ?? "")?.title ?? "")
      : "Уроки вне глав");
  const placeOf = (c: Chapter) =>
    c.number ? `Глава ${c.number} из ${modules}` : "Вне глав";
  const doneIn = (c: Chapter) =>
    c.lessons.filter((p) => facts.get(p.materialId)?.completed).length;
  const count = (c: Chapter, key: string) =>
    `<span class="mono mutc" data-live="${scope}-${key}-${c.id}">${moduleCount(doneIn(c), c.lessons.length)}</span>`;
  function row(p: Place) {
    const m = facts.get(p.materialId);
    if (!m) return "";
    const isHere = m.id === here;
    return `<a class="les${isHere ? " here" : ""}" href="${h(route(m))}"${isHere ? ' aria-current="page"' : ""}><span class="stc" data-live="${scope}-mark-${m.id}">${lessonMark({ completed: m.completed, current: isHere || m.id === resume, optional: Boolean(p.optional) })}${m.completed ? '<span class="sr">Изучено: </span>' : ""}</span><span class="lt"><span class="ltt" title="${h(m.title)}">${h(m.title)}</span></span></a>`;
  }
  function list(chapter: Chapter) {
    const open = chapter === current;
    const progress =
      only && !chapter.title
        ? ""
        : `<span class="chp" data-live="${scope}-bar-${chapter.id}">${progressBar((100 * doneIn(chapter)) / chapter.lessons.length)}<span class="mono mutc">${doneIn(chapter)} из ${chapter.lessons.length}</span></span>${
            open
              ? ""
              : `<p class="brw"><span>Ты читаешь: ${h(
                  placeOf(reading)
                    .replace(/ из .*/, "")
                    .toLowerCase(),
                )}</span><button type="button" data-choose-chapter="${h(reading.id)}">К текущему уроку</button></p>`
          }`;
    return `<div class="cps" data-chapter="${h(chapter.id)}"${open ? "" : " hidden"} data-place="${h(placeOf(chapter))}" data-title="${h(titleOf(chapter))}">${progress}<nav class="cpl" aria-label="${only ? "Уроки курса" : "Уроки главы"}">${chapter.lessons.map(row).join("")}</nav></div>`;
  }
  const heading = `<span class="cptt"><span class="mono mutc" data-chapter-place>${h(placeOf(current))}</span><b data-chapter-title>${h(titleOf(current))}</b></span>`;
  if (only)
    return `<div class="cpb" data-chapters="${scope}">${current.title ? `<div class="cpt">${heading}</div>` : ""}${list(current)}</div><!--/chapters-->`;
  const pick = all
    .map((c) =>
      !c.lessons.length
        ? `<div class="cpc soon">${moduleNumber(c.number, false)}<span class="cpct">${h(titleOf(c))}</span><span class="mono mutc">Скоро</span></div>`
        : `<button type="button" class="cpc${c === current ? " here" : ""}" data-choose-chapter="${h(c.id)}"${c === current ? ' aria-current="true"' : ""}>${moduleNumber(c.number, c === current)}<span class="cpct">${h(titleOf(c))}${c === current ? '<span class="mono curm">ты здесь</span>' : ""}</span>${count(c, "count")}</button>`,
    )
    .join("");
  return `<div class="cpb" data-chapters="${scope}" data-current="${h(current.id)}"><button type="button" class="cpt" data-chapter-toggle aria-expanded="false" aria-controls="${scope}-chapters">${heading}${icon("down", 20, { cls: "chev" })}</button><div class="cppick" id="${scope}-chapters" role="navigation" aria-label="Главы курса" data-place="${plural(modules, ["глава", "главы", "глав"])}" data-title="Выбери главу" hidden>${pick}</div>${chapters.map(list).join("")}</div><!--/chapters-->`;
}

// The programme in the sidebar of a course. A lesson shows its own chapter with the
// choice of another one, the page of the course lists the chapters folded.
export function courseTree(
  course: LearnerProgramme,
  {
    here = "",
    route = (m) => m.route ?? `/courses/${course.id}/lessons/${m.id}`,
  }: Partial<Pick<Block, "here" | "route">> = {},
) {
  if (here)
    return `<div class="nc-tree">${chapterBlock(course, { here, scope: "side", route })}</div>`;
  const facts = new Map(course.materials.map((m) => [m.id, m]));
  const resume = course.progress?.resume?.id;
  const chapters = chaptersOf(course);
  const open =
    chapters.find((c) => c.lessons.some((p) => p.materialId === resume)) ??
    chapters[0];
  const parts = chapters.map((c) => {
    const lessons = c.lessons.flatMap((p) => {
      const m = facts.get(p.materialId);
      return m ? { ...m, optional: Boolean(p.optional) } : [];
    });
    const done = lessons.filter((m) => m.completed).length;
    const rows = lessons
      .map(
        (m) =>
          `<a class="nc-les" href="${h(route(m))}"><span data-live="side-mark-${m.id}">${lessonMark({ completed: m.completed, current: m.id === resume, optional: m.optional })}${m.completed ? '<span class="sr">Изучено: </span>' : ""}</span><span>${h(m.title)}</span></a>`,
      )
      .join("");
    const title = c.title || "Уроки вне глав";
    const count = `<small data-live="side-count-${c.id}">${lessons.length ? `${done}/${lessons.length}` : "Скоро"}</small>`;
    return lessons.length
      ? `<details class="nc-ch${c === open ? " now" : ""}"><summary><i>${c.number || "·"}</i><b>${h(title)}</b>${count}</summary><div>${rows}</div></details>`
      : `<div class="nc-ch soon"><p><i>${c.number || "·"}</i><b>${h(title)}</b>${count}</p></div>`;
  });
  return `<div class="nc-tree"><p class="nc-label">Программа</p>${parts.join("")}</div>`;
}
