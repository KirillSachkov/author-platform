import { libraryTools, matchesMaterialType } from "./library-tools.js";
import { cabinetPage, clock } from "./cabinet-shell.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import {
  courseMenu,
  coursePanel,
  lessonsCount,
  materialCard,
  materialsCount,
} from "./course-cards.js";
import {
  lessonMark,
  lessonsOf,
  moduleOf,
  type Place,
} from "./chapter-block.js";
import type { LiveItem } from "../../packages/contracts/live.js";
import { chapterArt } from "./chapter-art.js";
import { coursePage } from "./course-page.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import type { LearnerProgramme } from "../../packages/contracts/learning.js";
import { onboarding } from "./onboarding.js";

type Progress = NonNullable<LearnerProgramme["progress"]>;
type Lesson = LearnerProgramme["materials"][number];
type Entry = LearnerProgramme["entries"][number];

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
  total = true,
  nameModule = false,
) {
  const modules = course.entries.filter((e) => "lessons" in e);
  for (const entry of course.entries) {
    const place = lessonsOf(entry).find((p) => p.materialId === id);
    if (!place) continue;
    const title = nameModule && "lessons" in entry ? entry.title.trim() : "";
    if (place.optional)
      return title ? title + " · материал курса" : "Материал курса";
    const inModule = "lessons" in entry;
    const counted = (
      inModule ? entry.lessons : course.entries.flatMap(lessonsOf)
    ).filter((p) => !p.optional);
    const n = counted.findIndex((p) => p.materialId === id) + 1;
    const tail = total ? ` из ${counted.length}` : "";
    return inModule
      ? `Глава ${modules.findIndex((m) => m.id === entry.id) + 1}${title ? ". " + title : ""} · урок ${n}${tail}`
      : `Урок ${n}${tail}`;
  }
  return "Материал";
}
function typeMark(lesson: Lesson) {
  const fact = lesson.fact;
  if (fact?.files.length) return icon("files", 15, { label: "Есть файлы" });
  return lesson.video || fact?.kind === "video"
    ? icon("play", 13, { label: "Видео" })
    : icon("text", 15, { label: "Текст", cls: "lesson-text" });
}
function programmeRows(course: LearnerProgramme, preview: boolean) {
  const facts = new Map(course.materials.map((m) => [m.id, m]));
  const resume = course.progress?.resume?.id;
  function lesson(p: Place) {
    const m = facts.get(p.materialId);
    if (!m) return "";
    // The current lesson stays marked out after it is done.
    const active = m.id === resume;
    const state = lessonMark({
      completed: m.completed,
      current: active,
      optional: Boolean(p.optional),
    });
    const tag = !active
      ? ""
      : m.completed
        ? "ты здесь"
        : m.fact?.position
          ? clock(m.fact.position)
          : "дальше";
    const route = m.route ?? "/courses/" + course.id + "/lessons/" + m.id;
    return `<a class="les${active ? " cur" : ""}" href="${withPreview(route, preview)}"><span class="stc">${state}</span><span class="lt"><span class="ltt">${h(m.title)}</span>${tag ? `<span class="mono curm">${tag}</span>` : ""}</span>${m.completed ? '<span class="sr">Изучено</span>' : ""}<span class="tyi">${typeMark(m)}</span></a>`;
  }
  let number = 0;
  // Neighbouring lessons outside modules form one list.
  const groups: Entry[][] = [];
  for (const entry of course.entries) {
    const last = groups.at(-1)?.[0];
    if (last && !("lessons" in last) && !("lessons" in entry))
      groups.at(-1)?.push(entry);
    else groups.push([entry]);
  }
  function module(entry: Extract<Entry, { lessons: unknown }>) {
    number++;
    const done = entry.lessons.filter(
      (p) => facts.get(p.materialId)?.completed,
    ).length;
    const all = entry.lessons.length;
    const here = resume && moduleOf(course, resume) === entry;
    const list = `programme-${entry.id}`;
    const art = chapterArt(number, !all);
    const count = !all
      ? "Скоро"
      : done === all
        ? `<span class="ncc-done">${icon("check", 13)}Изучено</span>`
        : done
          ? done + " из " + all
          : lessonsCount(all);
    const rows = entry.lessons.map(lesson).join("");
    const panel = `<dialog class="chapter-dialog" id="${list}" aria-labelledby="${list}-title">
        <div class="chapter-inner">
          <div class="chapter-grip" aria-hidden="true"></div>
          <div class="chapter-top">
            ${art}
            <div><span class="chapter-index">Глава ${number} · ${lessonsCount(all)}</span>
            <h2 id="${list}-title">${h(entry.title)}</h2></div>
            <button type="button" aria-label="Закрыть" data-close-chapter autofocus><svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20"><path d="M5 5l10 10M5 15 15 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>
          </div>
          <div class="chapter-lessons">${rows}</div>
        </div>
      </dialog>`;
    return `<div class="mod chapter-card">
      <button type="button" class="mhead" aria-haspopup="dialog" data-open-chapter="${list}" ${all ? "" : "disabled"}>
      ${art}${here || !all ? `<span class="ncc-badge${here ? " here" : ""}">${here ? "Сейчас" : "В планах"}</span>` : ""}
      <span class="chapter-copy"><span class="chapter-index">Глава ${number}</span><strong>${h(entry.title)}</strong>
      <span class="chapter-count">${count}${done && done < all ? `<progress value="${done}" max="${all}"></progress>` : ""}${all ? icon("chevron", 16, { cls: "chev" }) : ""}</span></span></button>
      ${panel}</div>`;
  }
  return (
    groups
      .map((group) => {
        const first = group[0];
        if (first && "lessons" in first) return module(first);
        const rows = group.flatMap(lessonsOf).map(lesson).join("");
        return rows ? `<div class="mod">${rows}</div>` : "";
      })
      .join("") ||
    '<p class="empty">В программе пока нет опубликованных уроков.</p>'
  );
}

export interface ProgrammeView {
  steps?: string | undefined;
  course: LearnerProgramme;
  cabinet: Cabinet | null;
  preview?: string;
  tab?: "programme" | "materials" | "lives";
  query?: string;
  topic?: string;
  filters?: URLSearchParams;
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
  const params = new URLSearchParams(view.filters);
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
        ? (m: Lesson) => m.fact?.kind ?? "text"
        : key === "title"
          ? (m: Lesson) => m.title
          : null;
  if (sortValue)
    found.sort((a, b) => sortValue(a).localeCompare(sortValue(b), "ru"));
  const source = new URLSearchParams(params);
  for (const key of ["fragment", "demoStarted"]) source.delete(key);
  const destination = (lesson: Lesson) => {
    const route = lesson.route ?? `/courses/${course.id}/lessons/${lesson.id}`;
    const url = new URL(route, "http://localhost");
    url.searchParams.set(
      "from",
      "/courses/" + course.id + "?" + source.toString(),
    );
    return url.pathname + url.search + url.hash;
  };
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
        destination(m),
        { bookmark: false },
      ).replace(
        `Курс «${h(course.title)}»`,
        h(lessonPlace(course, m.id, false)),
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
          cards: programmeRows(course, previewing),
          finished: p ? finishedNote(p) : "",
          fresh,
          route: (m) =>
            withPreview(
              m.route ?? `/courses/${course.id}/lessons/${m.id}`,
              previewing,
            ),
        })
      : `<h1 class="h1 nc-tab">${tab === "materials" ? "Материалы" : "Эфиры"}</h1>${tab === "materials" ? courseMaterials(view) : (lives?.body ?? "")}`;
  return cabinetPage({
    title: course.title,
    cabinet,
    section: "courses",
    bars: preview,
    menu: cabinet ? menu : [],
    panelCourse: coursePanel(course, {
      ...(previewing
        ? { route: `/author/courses/${course.id}?preview=1` }
        : {}),
      tree: {
        route: (m) =>
          (previewing ? "/author" : "") +
          (m.route ?? `/courses/${course.id}/lessons/${m.id}`) +
          (previewing ? "?preview=1" : ""),
      },
    }),
    body: (sectionTabs) =>
      `<div class="page cpage course-page"><div class="course-body"${tab === "programme" ? " data-programme" : ""}>${sections(sectionTabs)}${content}</div></div>`,
    scripts: course.full && !previewing ? ["/community.js"] : [],
  });
}
