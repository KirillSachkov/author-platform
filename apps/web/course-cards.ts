import { lessonHref, type LessonSource } from "./lesson-source.js";
import { materialKind, recordingFor } from "./linked-recording.js";
import { cardArt } from "./catalogue-cover.js";
import type { CourseCard } from "../../packages/contracts/cabinet.js";
import type {
  KnowledgeCard,
  LearnerProgramme,
  PublicationFact,
} from "../../packages/contracts/learning.js";
import { clock, plural, progressOf, shortDate } from "./cabinet-shell.js";
import { courseTree } from "./chapter-block.js";
import { artwork, icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { moment } from "./video-time.js";

export function inGeneralFeed(card: KnowledgeCard) {
  return !card.funnel;
}

export const courseRoute = (id: string) => `/courses/${id}?published=1`;
export function coursePanel(
  course: LearnerProgramme,
  {
    route = courseRoute(course.id),
    tree,
  }: { route?: string; tree?: Parameters<typeof courseTree>[1] } = {},
) {
  const { pct, text } = progressOf(course);
  return {
    title: course.title,
    route,
    pct,
    text: course.progress ? text : "",
    cover: course.cover ?? "first",
    // Only a lesson needs its chapter here, the page of the course shows them all.
    ...(tree ? { tree: courseTree(course, tree) } : {}),
  };
}
export function courseMenu(
  course: LearnerProgramme,
  options: {
    active: "programme" | "materials" | "lives" | "navigation" | "lesson";
    preview?: boolean;
    lives?: number | null | undefined;
    guide?: boolean | undefined;
  },
) {
  const base = courseRoute(course.id);
  const items: {
    key: string;
    label: string;
    icon: string;
    route: string;
    count: number | string;
  }[] = [
    {
      key: "programme",
      label: "Программа",
      icon: "list",
      route: options.preview ? `/author/courses/${course.id}?preview=1` : base,
      count: course.progress?.total ?? course.materials.length,
    },
  ];
  if (!options.preview) {
    items.push({
      key: "materials",
      label: "Материалы",
      icon: "clip",
      route: base + "&tab=materials",
      count: course.materials.length,
    });
    if (course.full && options.lives !== undefined)
      items.push({
        key: "lives",
        label: "Эфиры",
        icon: "radio",
        route: base + "&tab=lives",
        count: options.lives ?? "",
      });
  }
  if (options.guide)
    items.push({
      key: "navigation",
      label: "Навигация",
      icon: "compass",
      route: `/courses/${course.id}/navigation`,
      count: "",
    });
  return items.map((item) => ({ ...item, on: item.key === options.active }));
}
export const lessonsCount = (n: number) =>
  plural(n, ["урок", "урока", "уроков"]);
export const materialsCount = (n: number) =>
  plural(n, ["материал", "материала", "материалов"]);
export const asterisk = (label: string) =>
  `<span class="ast" aria-label="${label}">*</span>`;
export function courseMeta(course: { modules: number; lessons: number }) {
  return (
    (course.modules
      ? plural(course.modules, ["глава", "главы", "глав"]) + " · "
      : "") + lessonsCount(course.lessons)
  );
}
export function courseCard(course: CourseCard) {
  const { pct, text, started } = progressOf(course);
  const resume = course.progress?.resume;
  const stopped = course.stopped
    ? (resume && resume.title.length > 16 ? "урок · " : "") +
      clock(course.stopped.position)
    : "";
  return `<a class="ccard" href="${courseRoute(course.id)}"><span class="cover">${artwork("cover-" + course.cover)}</span><span class="cbody"><span class="badges"></span><span class="ctitle">${h(course.title)}${course.updated ? asterisk("обновлён") : ""}</span><span class="mono mutc">${courseMeta(course)}${started ? "" : " · не начат"}</span>${started ? `<span class="prog2"><span class="bar"><span style="width: ${pct}%"></span></span><span class="mono${stopped ? " accm" : ""}">${stopped || text}</span></span>` : ""}</span></a>`;
}

export function kindLabel({ id, fact }: Pick<KnowledgeCard, "id" | "fact">) {
  const linked = recordingFor(id, fact?.publishedAt);
  if (linked && fact?.kind === "text")
    return "Видео" + (linked.seconds ? " · " + clock(linked.seconds) : "");
  if (fact?.kind === "video")
    return "Видео" + (fact.seconds ? " · " + clock(fact.seconds) : "");
  if (fact?.kind === "file") {
    const extension = fileExtension(fact);
    return "Шаблон" + (extension ? " · " + extension : "");
  }
  return "Текст" + (fact?.minutes ? ` · ${fact.minutes} мин` : "");
}
export function fileExtension(fact?: PublicationFact) {
  return /\.([a-z\d]{1,5})$/i.exec(fact?.files[0] ?? "")?.[1]?.toUpperCase();
}
// What a card holds: its format and its length, 9:42 for a recording, 20 мин for a text.
export function cardFacts(
  card: Pick<KnowledgeCard, "id" | "fact"> & { live?: boolean },
): [format: string, length: string] {
  const fact = card.fact;
  const linked = recordingFor(card.id, fact?.publishedAt);
  const time = (seconds?: number | null) => (seconds ? moment(seconds) : "");
  if (linked && card.live) return ["Запись эфира", time(linked.seconds)];
  if (linked && fact?.kind === "text")
    return linked.seconds
      ? ["Видео", time(linked.seconds)]
      : ["Текст + видео", ""];
  if (fact?.kind === "file") return ["Файл", fileExtension(fact) ?? ""];
  const video = fact?.kind === "video";
  return [
    card.live ? "Запись эфира" : video ? "Видео" : "Текст",
    video ? time(fact.seconds) : fact?.minutes ? `${fact.minutes} мин` : "",
  ];
}
// The cover carries the length alone. The format stays in words for a screen reader, and
// for everybody where the length is unknown.
export const artBadge = (format: string, length = "") =>
  `<span class="art-badge">${length ? `<span class="sr">${h(format)}, </span>` : ""}${h(length || format)}</span>`;
export const cardBadge = (card: KnowledgeCard) => artBadge(...cardFacts(card));
// The length alone, for a row without a badge.
export const cardLength = (card: Parameters<typeof cardFacts>[0]) =>
  cardFacts(card)[1];
export const cardDate = ({ fact, live }: KnowledgeCard) =>
  [live ? "Эфир" : "", fact?.publishedAt ? shortDate(fact.publishedAt) : ""]
    .filter(Boolean)
    .join(" · ");
export function previewTile(
  title: string,
  // The cover with its badge.
  art: string,
  // The quiet line over the title. A card with a bookmark always keeps it.
  line?: string,
) {
  return `<span class="kc-art">${art}</span><span class="kc-info">${line === undefined ? "" : `<span class="kc-kind">${line}</span>`}<span class="kc-title">${title}</span></span>`;
}
export function materialCard(
  card: KnowledgeCard,
  {
    source,
    bookmark = true,
  }: { source?: LessonSource | null; bookmark?: boolean } = {},
) {
  const href = card.route && lessonHref(card.route, source);
  const { fact } = card;
  const kind = materialKind(card.id, fact);
  const showCourseLinks = !!href && card.courses.length > 1;
  const lock = href ? "" : icon("lock", 15, { label: "Закрыт" });
  const open = (cls: string, body: string) => {
    if (!href) return `<div class="${cls}">${body}</div>`;
    const primary = `<a class="${cls}" href="${h(href)}">${body}</a>`;
    if (!showCourseLinks) return primary;
    const links = card.courses
      .map(
        (course) =>
          `<li><a href="${h(lessonHref(`/courses/${course.id}/lessons/${card.id}`, source))}">${h(course.title)}</a></li>`,
      )
      .join("");
    return `<article>${primary}<details class="kc-courses"><summary>Выбрать курс${icon("down", 15)}</summary><ul>${links}</ul></details></article>`;
  };
  // Two cards share a row on a phone.
  const cover = cardArt(card, !!href, "(max-width: 700px) 50vw, 400px");
  const progress =
    fact?.position && fact.seconds && kind === "video"
      ? `<progress aria-label="Просмотрено" value="${fact.position}" max="${fact.seconds}"></progress>`
      : "";
  const status =
    lock ||
    (fact?.files.length && kind !== "file"
      ? icon("clip", 15, { label: "Есть вложения" })
      : "");
  const date = cardDate(card);
  const line = date || status || progress;
  const tile = open(
    "kc",
    previewTile(
      `${card.fresh ? '<i class="kc-new" aria-label="Новое" role="img"></i>' : ""}${h(card.title)}`,
      cover + cardBadge(card),
      line || (href && bookmark)
        ? `<span>${date}</span>${status}${progress}`
        : undefined,
    ),
  );
  return `<div class="kc-item">${tile}${href && bookmark ? `<button type="button" class="kc-save" data-bookmark="${card.id}" aria-pressed="${card.saved}" aria-label="${card.saved ? "Убрать из закладок" : "В закладки"}">${icon("mark", 17)}</button>` : ""}</div>`;
}
export function courseInProgress(course: CourseCard) {
  return progressOf(course).started && !course.progress?.completedAt;
}
// The courses a reader is taking; before the first one starts, all of them.
export function ownCourses(courses: CourseCard[]) {
  const taken = courses.filter(courseInProgress);
  return taken.length ? taken : courses;
}
export interface Row {
  title: string;
  sub?: string;
  route: string;
  lead?: string;
  external?: boolean;
}
export function row({ title, sub, route, lead = "", external }: Row) {
  return `<a class="row" href="${h(route)}"${external ? ' rel="noreferrer"' : ""}>${lead}<span class="rt"><span class="rtitle">${title}</span>${sub ? `<span class="rsub">${sub}</span>` : ""}</span>${icon("chevron", 18, { cls: "mutc" })}</a>`;
}
export const lead = (name: string, cls = "ic-mut", size = 20) =>
  `<span class="ic ${cls}">${icon(name, size)}</span>`;
