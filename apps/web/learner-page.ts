import { listSource } from "./lesson-source.js";
import { libraryTools, matchesMaterialType } from "./library-tools.js";
import { cabinetPage } from "./cabinet-shell.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import {
  courseMenu,
  coursePanel,
  materialCard,
  materialsCount,
} from "./course-cards.js";
import { lessonsOf, moduleOf } from "./chapter-block.js";
import type { LiveItem } from "../../packages/contracts/live.js";
import { coursePage } from "./course-page.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import type { LearnerProgramme } from "../../packages/contracts/learning.js";
import { onboarding } from "./onboarding.js";
import { materialKind } from "./linked-recording.js";

type Progress = NonNullable<LearnerProgramme["progress"]>;
type Lesson = LearnerProgramme["materials"][number];

export function finishedNote(progress: Progress) {
  return progress.completedAt
    ? `<p class="v4s">Курс пройден <time datetime="${progress.completedAt}">${new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeZone: "UTC" }).format(new Date(progress.completedAt))}</time></p>`
    : "";
}
export function finishedCurrentProgramme(progress?: Progress) {
  return !!progress?.completedAt && progress.done === progress.total;
}
function withPreview(route: string, preview: boolean) {
  return h(preview ? "/author" + route + "?preview=1" : route);
}
// The place of a lesson in its programme, as the reader counts it.
export function lessonPlace(
  course: LearnerProgramme,
  id: string,
  { total = true, chapter = true } = {},
) {
  const modules = course.entries.filter((e) => "lessons" in e);
  for (const entry of course.entries) {
    const place = lessonsOf(entry).find((p) => p.materialId === id);
    if (!place) continue;
    if (place.optional) return "Материал курса";
    const inModule = "lessons" in entry;
    const counted = (
      inModule ? entry.lessons : course.entries.flatMap(lessonsOf)
    ).filter((p) => !p.optional);
    const n = counted.findIndex((p) => p.materialId === id) + 1;
    const tail = total ? ` из ${counted.length}` : "";
    return inModule && chapter
      ? `Глава ${modules.findIndex((m) => m.id === entry.id) + 1} · урок ${n}${tail}`
      : `Урок ${n}${tail}`;
  }
  return "Материал";
}
export interface ProgrammeView {
  steps?: string | undefined;
  course: LearnerProgramme;
  cabinet: Cabinet | null;
  preview?: string;
  tab?: "programme" | "materials" | "lives";
  query?: string;
  topic?: string;
  url?: URL;
  lives?: { count: number; body: string; items?: LiveItem[] };
  guide?: boolean;
}
export function courseMaterials(view: ProgrammeView) {
  const { course, query = "", topic = "" } = view;
  const topicOf = (m: Lesson) => {
    if (m.fact?.topic) return m.fact.topic;
    const module = moduleOf(course, m.id);
    return module && "title" in module ? module.title : "";
  };
  const topics = [
    ...new Set(course.materials.map(topicOf).filter((t) => t !== "")),
  ];
  let found = course.materials.filter(
    (m) =>
      (!topic || topicOf(m) === topic) &&
      (!query ||
        [m.title, ...(m.fact?.files ?? [])].some((t) =>
          t.toLocaleLowerCase("ru").includes(query.toLocaleLowerCase("ru")),
        )),
  );
  const params = new URLSearchParams(view.url?.searchParams);
  const type = params.get("type");
  const state = params.get("state");
  const key = params.get("order");
  found = found.filter((m) => {
    const fact = m.fact;
    return (
      matchesMaterialType(m.id, fact, type) &&
      (state !== "done" || m.completed) &&
      (state !== "pending" || !m.completed) &&
      (params.get("attachment") !== "yes" ||
        fact?.kind === "file" ||
        !!fact?.files.length)
    );
  });
  const sortValue =
    key === "topic"
      ? topicOf
      : key === "type"
        ? (m: Lesson) => materialKind(m.id, m.fact)
        : key === "title"
          ? (m: Lesson) => m.title
          : null;
  if (sortValue)
    found.sort((a, b) => sortValue(a).localeCompare(sortValue(b), "ru"));
  const source = view.url ? listSource(view.url, course.id) : null;
  const cards = found
    .map((m) =>
      materialCard(
        {
          id: m.id,
          title: m.title,
          route: m.route ?? `/courses/${course.id}/lessons/${m.id}`,
          saved: false,
          course: null,
          courses: [{ id: course.id, title: course.title }],
          open: m.open,
          recent: null,
          club: false,
          live: false,
          fresh: false,
          fact: m.fact,
          received: [],
          repeat: null,
        },
        { source, bookmark: false },
      ).replace(
        `Курс «${h(course.title)}»`,
        h(lessonPlace(course, m.id, { total: false })),
      ),
    )
    .join("");
  const results = `<div id="materials" data-count="${materialsCount(found.length)}"><div class="kc-grid">${cards}</div>${found.length ? "" : '<p class="empty">Ничего не нашлось. Измени запрос или сбрось фильтры.</p>'}</div>`;
  if (params.get("fragment") === "results") return results;
  return `<div class="kp course-library"><div class="kf-applied" hidden></div><div class="kf-layout">${libraryTools(params, topics, null)}${results}</div></div>`;
}
export function programmePage(view: ProgrammeView) {
  const { course, cabinet, preview = "", tab = "programme" } = view;
  const p = course.progress;
  const previewing = Boolean(preview);
  const newLessons = (p?.newLessons ?? []).flatMap(
    (id) => course.materials.find((m) => m.id === id) ?? [],
  );
  const lives = view.lives;
  const menu = courseMenu(course, {
    active: tab,
    preview: previewing,
    lives: lives?.count,
    guide: view.guide,
  });
  // Without the sidebar of the course its sections stand above the programme.
  const tabs = menu.filter((item) => item.key !== "navigation");
  const sections = (sectionTabs: string) =>
    sectionTabs ||
    (tabs.length > 1
      ? `<nav class="ctabs" aria-label="Разделы курса">${tabs.map((t) => `<a class="ctab${t.key === tab ? " on" : ""}" href="${t.route}"${t.key === tab ? ' aria-current="page"' : ""}>${t.label}<span class="mono mutc">${t.count}</span></a>`).join("")}</nav>`
      : "");
  const fresh = newLessons.length
    ? `<div class="sechead"><h2 class="h2">Новые уроки</h2></div><div class="rows">${newLessons.map((m) => `<a class="row" href="${h(m.route ?? "/lessons/" + m.id)}"><span class="rt"><span class="rtitle">${h(m.title)}</span><span class="rsub">${h(lessonPlace(course, m.id))}</span></span>${icon("chevron", 18, { cls: "mutc" })}</a>`).join("")}</div>`
    : "";
  const content =
    tab === "programme"
      ? coursePage({
          course,
          lives: lives?.items ?? [],
          steps:
            course.full && !previewing ? onboarding(course.id, view.steps) : "",
          finished: p ? finishedNote(p) : "",
          fresh,
          route: (m) =>
            withPreview(
              m.route ?? `/courses/${course.id}/lessons/${m.id}`,
              previewing,
            ),
          place: (m) =>
            lessonPlace(course, m.id, { total: false, chapter: false }),
        })
      : `<h1 class="h1 nc-tab">${tab === "materials" ? "Материалы" : "Эфиры"}</h1>${tab === "materials" ? courseMaterials(view) : (lives?.body ?? "")}`;
  return cabinetPage({
    title: course.title,
    cabinet,
    section: "courses",
    bars: preview,
    menu: cabinet ? menu : [],
    panelCourse: coursePanel(
      course,
      previewing ? { route: `/author/courses/${course.id}?preview=1` } : {},
    ),
    body: (sectionTabs) =>
      `<div class="page cpage course-page"><div class="course-body">${sections(sectionTabs)}${content}</div></div>`,
    scripts: course.full && !previewing ? ["/community.js"] : [],
  });
}
