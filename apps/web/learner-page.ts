import { libraryTools, matchesMaterialType } from "./library-tools.js";
import { readerPreview } from "./reader-preview.js";
import { illustration } from "./course-layouts.js";
import {
  backBar,
  backLink,
  cabinetPage,
  clock,
  knowledgeMenu,
  mobileMenuButton,
  longDate,
  personalMenu,
  plural,
  progressBar,
  progressOf,
} from "./cabinet-shell.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import {
  courseMenu,
  coursePanel,
  courseMeta,
  courseRoute,
  kindLabel,
  materialCard,
  materialsCount,
} from "./course-cards.js";
import {
  chapterBlock,
  lessonMark,
  lessonsOf,
  moduleCount,
  moduleNumber,
  type Place,
} from "./chapter-block.js";
import { artwork, icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import type { LessonSource } from "./lesson-source.js";
import type {
  LearnerProgramme,
  PublicationFact,
} from "../../packages/contracts/learning.js";
import { onboarding } from "./onboarding.js";

const linkIcon =
  '<svg class="i" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13.5a4.2 4.2 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-1.2 1.2"></path><path d="M14 10.5a4.2 4.2 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l1.2-1.2"></path></svg>';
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
export function resumeAction(progress: Progress) {
  return progress.visitedAt
    ? finishedCurrentProgramme(progress)
      ? "Вернуться к уроку"
      : "Продолжить"
    : "Начать курс";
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
      ? `Модуль ${modules.findIndex((m) => m.id === entry.id) + 1}${title ? ". " + title : ""} · урок ${n}${tail}`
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
function moduleOf(course: LearnerProgramme, id: string | undefined) {
  return course.entries.find(
    (e) => "lessons" in e && e.lessons.some((p) => p.materialId === id),
  );
}
function programmeRows(
  course: LearnerProgramme,
  preview: boolean,
  grid: boolean,
) {
  const facts = new Map(course.materials.map((m) => [m.id, m]));
  const resume = course.progress?.resume?.id;
  const opened =
    moduleOf(course, resume) ?? course.entries.find((e) => "lessons" in e);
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
    const open = entry.id === opened?.id;
    const here = open && resume && moduleOf(course, resume) === entry;
    const list = `programme-${entry.id}`;
    if (grid) {
      const count = done
        ? done + " из " + all
        : all
          ? plural(all, ["урок", "урока", "уроков"])
          : "В планах";
      const rows = entry.lessons.map(lesson).join("");
      const panel = `<dialog class="chapter-dialog" id="${list}" aria-labelledby="${list}-title">
        <div class="chapter-inner">
          <div class="chapter-grip" aria-hidden="true"></div>
          <div class="chapter-top">
            ${illustration(number, !all)}
            <div><span class="chapter-index">Глава ${number} · ${plural(all, ["урок", "урока", "уроков"])}</span>
            <h2 id="${list}-title">${h(entry.title)}</h2></div>
            <button type="button" aria-label="Закрыть" data-close-chapter autofocus><svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20"><path d="M5 5l10 10M5 15 15 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button>
          </div>
          <div class="chapter-lessons">${rows}</div>
        </div>
      </dialog>`;
      return `<div class="mod chapter-card">
      <button type="button" class="mhead" aria-haspopup="dialog" data-open-chapter="${list}" ${all ? "" : "disabled"}>
      ${illustration(number, !all)}
      <span class="chapter-copy"><span class="chapter-index">Глава ${number}${here ? "<b>Сейчас</b>" : ""}</span><strong>${h(entry.title)}</strong>
      <span class="chapter-count">${count}${done ? `<progress value="${done}" max="${all}"></progress>` : ""}${all ? icon("chevron", 16, { cls: "chev" }) : ""}</span></span></button>
      ${panel}</div>`;
    }
    return `<div class="mod"><button type="button" class="mhead" aria-expanded="${open}" aria-controls="${list}">${moduleNumber(number, Boolean(here))}<span class="mt"><span class="mtt">${h(entry.title)}</span><span class="mono mutc">${moduleCount(done, all, " уроков")}</span></span>${icon("down", 20, { cls: "chev" + (open ? " open" : "") })}</button><div class="mlist" id="${list}"${open ? "" : " hidden"}>${entry.lessons.map(lesson).join("")}</div></div>`;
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
  lives?: { count: number; body: string };
  guide?: boolean;
}
export function courseMaterials(view: ProgrammeView) {
  const { course, query = "", topic = "" } = view;
  const base = courseRoute(course.id) + "&tab=materials";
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
  if (readerPreview) {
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
  }
  const link = (value: string, label: string) =>
    `<a class="pillb${topic === value ? " on" : ""}" href="${h(base + (value ? "&topic=" + encodeURIComponent(value) : "") + (query ? "&q=" + encodeURIComponent(query) : ""))}"${topic === value ? ' aria-current="true"' : ""}>${h(label)}</a>`;
  const source = new URLSearchParams(params);
  for (const key of ["fragment", "demoStarted", "viewAs"]) source.delete(key);
  const destination = (lesson: Lesson) => {
    const route = lesson.route ?? `/courses/${course.id}/lessons/${lesson.id}`;
    if (!readerPreview) return route;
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
  if (readerPreview) {
    const results = `<div id="materials" data-count="${materialsCount(found.length)}"><div class="kc-grid">${cards}</div>${found.length ? "" : '<p class="empty">Ничего не нашлось. Измени запрос или сбрось фильтры.</p>'}</div>`;
    if (params.get("fragment") === "results") return results;
    return `<div class="kp course-library"><div class="kf-applied" hidden></div><div class="kf-layout">${libraryTools(params, topics, null)}${results}</div></div>`;
  }
  return `<form class="searchw" role="search" action="/courses/${course.id}" style="margin-top: 14px"><input type="hidden" name="published" value="1"><input type="hidden" name="tab" value="materials">${topic ? `<input type="hidden" name="topic" value="${h(topic)}">` : ""}${icon("search")}<input class="search" type="search" name="q" value="${h(query)}" placeholder="Найти в курсе" aria-label="Поиск по материалам курса"></form>${topics.length > 1 ? `<div class="ctrl">${link("", "Все темы")}${topics.map((t) => link(t, t)).join("")}</div>` : ""}<div class="count"><span class="mono">${plural(found.length, ["материал", "материала", "материалов"])}</span><span class="mono mutc">По программе</span></div><div class="feed">${cards}</div>${found.length ? "" : '<p class="empty">Ничего не нашлось</p>'}`;
}
function compactCourseHeading(
  { course, preview, guide }: ProgrammeView,
  section: string,
) {
  const words = course.title.match(/[\p{L}\p{N}]+/gu) ?? [];
  const first = words[0] ?? "";
  const mark =
    first.length === 2 || words.length === 1
      ? Array.from(first).slice(0, 2).join("")
      : words
          .filter((w) => w.length > 1)
          .slice(0, 2)
          .map((w) => Array.from(w)[0])
          .join("");
  const p = course.progress;
  const { pct, text } = progressOf(course);
  const chapters = course.entries.filter((e) => "lessons" in e).length;
  const meta = [
    chapters ? plural(chapters, ["глава", "главы", "глав"]) : "",
    materialsCount(course.materials.length),
  ]
    .filter(Boolean)
    .join(" · ");
  const resumeLink = p?.resume
    ? `<a class="course-continue" href="${withPreview(p.resume.route, Boolean(preview))}">${resumeAction(p)}${icon("next", 16)}</a>`
    : "";
  return `<nav class="course-crumbs" aria-label="Путь к курсу">
    ${backLink("Курсы", "/courses")}${icon("chevron", 14)}<span aria-current="page">${h(section)}</span>
    ${guide ? `<a href="/courses/${course.id}/navigation">${icon("compass", 18)}Навигация</a>` : ""}
    ${resumeLink}
    ${mobileMenuButton}
  </nav>
  <header class="course-heading course-summary">
    <div class="course-name"><span class="course-thumb" aria-hidden="true">${artwork("cover-" + (course.cover ?? "first"))}</span><span aria-hidden="true" class="course-mark">${h(mark.toUpperCase() || "•")}</span>
    <div><h1 class="h1">${h(course.title)}</h1><p>${meta}</p></div></div>
    ${p?.total ? `<div class="course-progress"><div class="prow"><span>Изучено ${text}</span><span>${pct}%</span></div>${progressBar(pct)}</div>${finishedNote(p)}` : ""}
    ${resumeLink}
  </header>`;
}
export function programmePage(view: ProgrammeView) {
  const { course, cabinet, preview = "", tab = "programme" } = view;
  const p = course.progress;
  const resume = p?.resume;
  const previewing = Boolean(preview);
  const { pct, text } = progressOf(course);
  const grid =
    readerPreview &&
    !!cabinet &&
    course.full &&
    !previewing &&
    tab === "programme" &&
    course.entries.some((entry) => "lessons" in entry);
  const newLessons = (p?.newLessons ?? []).flatMap(
    (id) => course.materials.find((m) => m.id === id) ?? [],
  );
  const card = cabinet?.courses.find((c) => c.id === course.id);
  const required = new Set(
    course.entries
      .flatMap(lessonsOf)
      .filter((l) => !l.optional)
      .map((l) => l.materialId),
  ).size;
  // A preview counts the draft it shows.
  const meta = courseMeta(
    (previewing ? undefined : card) ?? {
      modules: course.entries.filter((e) => "lessons" in e).length,
      lessons: required,
    },
  );
  const navigation = `/courses/${course.id}/navigation`;
  const lives = view.lives;
  const menu = courseMenu(course, {
    active: tab,
    preview: previewing,
    lives: lives?.count,
    guide: view.guide,
  });
  const tabs = menu.filter((item) => item.key !== "navigation");
  const resumeFact = course.materials.find((m) => m.id === resume?.id)?.fact;
  const video = resumeFact ? resumeFact.kind === "video" : resume?.video;
  const action =
    resume && p
      ? `<div class="course-resume">
          <div class="course-progress"><div class="prow"><span>${text} пройдено</span><span class="mono">${pct}%</span></div>${progressBar(pct)}</div>
          <a class="v4" href="${withPreview(resume.route, previewing)}">${video ? icon("play", 16) : icon("next", 18, { style: "stroke-width: 2.2" })}${resumeAction(p)}</a>
          <p class="course-resume-title">${h(resume.title)}${resumeFact?.position ? " · с " + clock(resumeFact.position) : ""}</p>
        </div>${finishedNote(p)}`
      : "";
  const heading = readerPreview
    ? compactCourseHeading(
        view,
        tabs.find((t) => t.key === tab)?.label ?? "Программа",
      )
    : `<header class="course-heading">
        <div class="course-identity">${course.full ? `<span class="ccov">${artwork("cover-" + (course.cover ?? "first"))}</span>` : ""}
          <div><h1 class="h1">${h(course.title)}</h1><p class="mono mutc">${meta}</p></div>
        </div>${action}
      </header>`;
  const content =
    tab === "materials"
      ? courseMaterials(view)
      : tab === "lives" && lives
        ? lives.body
        : `<div class="prog">${programmeRows(course, previewing, grid)}</div>${newLessons.length ? `<div class="sechead"><h2 class="h2">Новые уроки</h2></div><div class="rows">${newLessons.map((m) => `<a class="row" href="${h(m.route ?? "/lessons/" + m.id)}"><span class="rt"><span class="rtitle">${h(m.title)}</span><span class="rsub">${h(lessonPlace(course, m.id))}</span></span>${icon("chevron", 18, { cls: "mutc" })}</a>`).join("")}</div>` : ""}`;
  return cabinetPage({
    title: course.title,
    cabinet,
    section: "courses",
    bars: preview,
    menu: cabinet ? menu : [],
    ...(course.full ? { panelCourse: coursePanel(course) } : {}),
    body: (
      sectionTabs,
    ) => `<div class="page cpage course-page">${readerPreview ? "" : `<div class="course-path">${backLink("Курсы", "/courses")}${view.guide ? `<a class="cbnav" href="${navigation}">${icon("compass")}Навигация</a>` : ""}</div>`}<div class="course-body"${grid ? " data-programme" : ""}>
      ${heading}
      ${sectionTabs}
      ${course.full && !previewing ? onboarding(course.id, view.steps) : ""}
      <div class="cm">${tabs.length > 1 ? `<nav class="ctabs" aria-label="Разделы курса">${tabs.map((t) => `<a class="ctab${t.key === tab ? " on" : ""}" href="${t.route}"${t.key === tab ? ' aria-current="page"' : ""}>${t.label}<span class="mono mutc">${t.count}</span></a>`).join("")}</nav>` : ""}${content}</div></div></div>`,
    scripts: [
      ...(tab === "lives" ? ["/live.js"] : []),
      ...(course.full && !previewing ? ["/community.js"] : []),
    ],
  });
}

export interface LessonView {
  title: string;
  id: string;
  routeCourse: string | null;
  courseContext?:
    | { programme: LearnerProgramme; count: number | null; guide: boolean }
    | undefined;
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
  // The only course of a material opened by its own address.
  course?: { id: string; title: string } | undefined;
  related?: string;
  discuss?: string;
}
function saveButton(view: LessonView) {
  if (view.saved === null) return "";
  return `<button type="button" class="savebtn${view.saved ? " on" : ""}" data-bookmark="${view.id}" aria-pressed="${view.saved}">${icon("mark", 18)}<span data-label>${view.saved ? "Сохранено" : "Сохранить"}</span></button>`;
}
function doneButton(view: LessonView) {
  if (view.completed === null || view.markable === false) return "";
  return `<button type="button" class="donebtn${view.completed ? " on" : ""}" data-completed="${view.completed}" aria-pressed="${view.completed}">${icon("check", 18, { style: "stroke-width: 2.2" })}<span>Изучено</span></button>`;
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
const share = (id: string) =>
  `<button type="button" class="iconbtn" data-share="/lessons/${id}" aria-label="Поделиться">${linkIcon}</button>`;

function materialPage(view: LessonView) {
  const { fact } = view;
  const kind = kindLabel(fact);
  const parent = view.guide?.route ?? view.source?.route ?? "";
  const atHome = parent === "/" || parent === "/?tab=materials";
  const current = parent.startsWith("/club/collections/")
    ? "collections"
    : parent.startsWith("/club/navigation")
      ? "navigator"
      : parent.startsWith("/courses/live")
        ? "lives"
        : new URLSearchParams(parent.split("?")[1]).get("filter") === "saved"
          ? "saved"
          : "all";
  const badges = [
    fact?.topic
      ? `<a class="tagl" href="/courses/library?topic=${encodeURIComponent(fact.topic)}">#${h(fact.topic)}</a>`
      : "",
    view.club
      ? `<span class="badge big club">${icon("crown", 12, { cls: "dia" })}Клуб</span>`
      : "",
    !readerPreview && view.received
      ? `<span class="badge big">${view.received.personal ? "Личная выдача" : "Получен в боте"} ${longDate(view.received.at)}</span>`
      : "",
  ].join("");
  const date = fact?.publishedAt ? longDate(fact.publishedAt) : "";
  const heading = readerPreview
    ? `<h1 class="h1">${h(view.title)}</h1><div class="badges"><span class="mutc">${h(kind)}</span>${badges}${saveButton(view)}</div>`
    : `<div class="mono mutc">${[kind, date].filter(Boolean).join(" · ")}</div><h1 class="h1" style="margin-top: 6px">${h(view.title)}</h1><div class="badges" style="margin-top: 10px">${saveButton(view)}${badges}</div>`;
  return cabinetPage({
    title: view.title,
    cabinet: view.cabinet,
    section: view.courseContext ? "courses" : atHome ? "home" : "knowledge",
    ...(view.courseContext
      ? { panelCourse: coursePanel(view.courseContext.programme) }
      : {}),
    bars:
      (view.preview ?? "") +
      backBar(
        view.guide?.title ?? view.source?.label ?? "Знания",
        view.guide?.route ??
          view.source?.route ??
          (view.cabinet ? "/courses/library" : "/"),
        (view.course && !view.preview
          ? `<a class="cbnav" href="${courseRoute(view.course.id)}">${icon("grid", 18)}К курсу</a>`
          : "") + (view.preview ? "" : share(view.id)),
      ),
    menu: view.courseContext
      ? courseMenu(view.courseContext.programme, {
          active: view.guide ? "navigation" : "lives",
          lives: view.courseContext.count,
          guide: view.courseContext.guide,
        })
      : atHome
        ? personalMenu(parent === "/" ? "overview" : "materials")
        : view.cabinet
          ? knowledgeMenu(view.cabinet, current)
          : [],
    body: `<article class="page narrow cpage${readerPreview ? " reading" : ""}"${visits(view)}>${heading}<div class="prose">${view.content}</div>${doneButton(view)}${signInCard(view)}${view.related ?? ""}</article>`,
    scripts: [
      view.preview ? "/video-client.js" : "/learning.js",
      "/knowledge.js",
      "/learning-sign-in.js",
    ],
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
  const source = view.guide ?? view.source ?? null;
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
  const nextKicker = optional
    ? "Дальше · материал"
    : nextModule && nextModule !== here && "title" in nextModule
      ? `Дальше · модуль «${h(nextModule.title)}»`
      : "Дальше";
  // Both panels are drawn by one function, so their actions and states cannot differ.
  function actions(end: boolean) {
    const save =
      view.saved === null
        ? ""
        : `<button type="button" class="ab ico sv${view.saved ? " on" : ""}" data-bookmark="${id}" aria-pressed="${view.saved}">${icon("mark", 18)}<span class="abl" data-label>${view.saved ? "Сохранено" : "Сохранить"}</span></button>`;
    const done =
      view.completed === null || view.markable === false
        ? ""
        : `<button type="button" class="ab st${view.completed ? " on" : ""}" data-completed="${view.completed}" aria-pressed="${view.completed}"><span class="abm">${icon("check", 14, { style: "stroke-width: 2.6" })}</span><span class="abl">Изучено</span></button>`;
    const shared = previewing
      ? ""
      : `<button type="button" class="ab ico" data-share="/lessons/${id}">${linkIcon}<span class="abl" data-label>Поделиться</span></button>`;
    const forward = next
      ? `<a class="ab go" data-next href="${h(address(next))}" aria-label="${h(nextKicker + ": " + next.title)}" title="${h(nextKicker + ": " + next.title)}"><span>Дальше</span>${icon("next", 18)}</a>`
      : `<a class="ab go" data-back href="${programmeRoute}"><span>К курсу</span>${icon("next", 18)}</a>`;
    return `<nav class="acts${end ? " end" : ""}"${end ? " hidden" : ""} aria-label="${end ? "Действия в конце урока" : "Действия урока"}"><div class="acl">${save}${done}${shared}</div>${forward}</nav>`;
  }
  const block = (scope: string) =>
    programme
      ? chapterBlock(programme, { here: id, scope, route: address })
      : "";
  const place = programme
    ? lessonPlace(programme, id, true, readerPreview)
    : "Материал курса";
  const courseLink =
    readerPreview && programme
      ? `<a class="lesson-course" href="${programmeRoute}">${h(programme.title)}</a>`
      : "";
  const back = source
    ? `<a class="tosrc" data-back data-return href="${h(source.route)}">${icon("return", 16)}<span class="rett">${h("label" in source ? source.label : source.title)}</span></a>`
    : "";
  return cabinetPage({
    title: view.title,
    cabinet,
    section: "courses",
    screen: "lesson",
    bars: `<div class="rprog" role="progressbar" aria-label="Прочитано" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i style="width: 0%"></i></div><div class="lbar"><a class="tocourse" data-back data-return href="${programmeRoute}">${icon("arrow", 20)}К курсу</a>${programme ? `<button type="button" class="lpr" data-open-sheet="programme-sheet" aria-haspopup="dialog">${icon("list", 18)}Программа</button>` : ""}</div>${preview}`,
    ...(programme ? { panelProgramme: block("panel") } : {}),
    sheets: programme
      ? `<button type="button" class="scrim" data-scrim="programme-sheet" data-close-sheet aria-label="Закрыть программу" hidden></button><div class="sheet" id="programme-sheet" role="dialog" aria-modal="true" aria-label="Программа курса" hidden><div class="grab"></div><div class="shd"><span class="rt"><span class="h2">Программа</span></span><button type="button" class="iconbtn" data-close-sheet aria-label="Закрыть">${icon("cross")}</button></div><div class="shch">${block("sheet")}</div></div>`
      : "",
    body: `<div class="lwrap"><article class="lpad"${visits(view)}><div class="lhead"><a class="tocourse" data-back data-return href="${programmeRoute}">${icon("arrow", 20)}К курсу</a>${back}</div>${actions(false)}${courseLink}<div class="mono mutc lplace">${h(place)}</div><h1 class="h1${view.title.length > 50 ? " long" : ""}">${h(view.title)}</h1><div class="prose">${view.content}</div>${actions(true)}${signInCard(view)}${view.discuss ?? ""}${skipped?.route && skipped !== next && p?.resume?.id === skipped.id ? `<a class="link" href="${h(skipped.route)}">К пропущенному уроку · ${h(skipped.title)}${icon("arrowsmall", 16)}</a>` : ""}</article></div>`,
    scripts: [
      previewing ? "/video-client.js" : "/learning.js",
      "/knowledge.js",
      "/learning-sign-in.js",
    ],
  });
}
