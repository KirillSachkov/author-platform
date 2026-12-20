import { hasRecordingLink, recordingSeconds } from "./linked-recording.js";
import { readerPreview } from "./reader-preview.js";
import type { CourseCard } from "../../packages/contracts/cabinet.js";
import type {
  KnowledgeCard,
  LearnerProgramme,
  PublicationFact,
} from "../../packages/contracts/learning.js";
import { clock, plural, progressOf } from "./cabinet-shell.js";
import { artwork, icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

export const courseRoute = (id: string) => `/courses/${id}?published=1`;
export function coursePanel(course: LearnerProgramme) {
  const { pct, text } = progressOf(course);
  return {
    title: course.title,
    route: courseRoute(course.id),
    pct,
    text: course.progress ? text : "",
  };
}
export function courseMenu(
  course: LearnerProgramme,
  options: {
    active: "programme" | "materials" | "lives" | "navigation";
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
      ? plural(course.modules, ["модуль", "модуля", "модулей"]) + " · "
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

export function kindLabel(fact?: PublicationFact) {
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
export function materialSource(card: KnowledgeCard, showCourse = true) {
  const received = card.received[0];
  if (card.live)
    return {
      text: card.club ? "Клуб · запись эфира" : "Запись эфира",
      club: card.club,
    };
  if (card.club) return { text: "Клуб", club: true };
  if (received)
    return {
      text:
        received.source === "Личная выдача"
          ? received.source
          : "Получен в боте",
      club: false,
    };
  if (showCourse && card.courses[0])
    return { text: `Курс «${card.courses[0].title}»`, club: false };
  return null;
}
export function previewTile(
  title: string,
  label: string,
  image: string,
  symbol: string,
  status = "",
) {
  const file = symbol === "template" || symbol === "download";
  const art =
    file && !image.includes("<img")
      ? `<span class="kc-file">${icon("doc", 36)}${h(label.split(" · ").at(-1)!)}</span>`
      : image;
  return `<span class="kc-art">${art}<span class="kc-kind">${icon(symbol, 14)}${h(file ? "Файл" : label)}</span>${status}</span><span class="kc-info"><span class="kc-title">${title}</span></span>`;
}
// Short cover lines for the local sound workshop.
const coverLines = new Map([
  ["Два микрофона и один голос", "Два микрофона"],
  ["Звуковой переход", "Переходы"],
  ["Как убрать гул в комнате", "Без гула"],
  ["Первая минута истории", "00:00 – 01:00"],
  ["Разбор финальной сцены", "Финал"],
  ["Расстояние до источника", "Дистанция"],
  ["Склейка без щелчка", "Склейка"],
  ["Чек-лист перед выездом", "На выезд"],
  ["Что слышно за кадром", "За кадром"],
  ["Как слушать пространство", "Пространство"],
  ["Проверка записи", "Контроль"],
  ["Схема расстановки", "Расстановка"],
]);
export function materialCard(
  card: KnowledgeCard,
  href: string | null = card.route,
  { bookmark = true } = {},
) {
  const { fact } = card;
  const kind = fact?.kind ?? "text";
  const showCourseLinks =
    !!href && href === card.route && card.courses.length > 1;
  const source = materialSource(card, !showCourseLinks);
  const title = `<span class="mtitle">${h(card.title)}${card.fresh ? asterisk("новое") : ""}</span>`;
  const src = source
    ? `<span class="src${source.club ? " club" : ""}">${source.club ? icon("crown", 12) : ""}${h(source.text)}</span>`
    : "";
  const lock = href ? "" : icon("lock", 15, { label: "Закрыт" });
  const open = (cls: string, body: string) => {
    if (!href) return `<div class="${cls}">${body}</div>`;
    const primary = `<a class="${cls}" href="${h(href)}">${body}</a>`;
    if (!showCourseLinks) return primary;
    const links = card.courses
      .map(
        (course) =>
          `<li><a href="/courses/${course.id}/lessons/${card.id}">${h(course.title)}</a></li>`,
      )
      .join("");
    if (readerPreview)
      return `<article>${primary}<details class="kc-courses"><summary>Выбрать курс</summary><ul>${links}</ul></details></article>`;
    return `<article class="shared-material">${primary}<div class="material-courses"><span>Открыть урок в курсе</span><ul>${links}</ul></div></article>`;
  };
  if (readerPreview) {
    const linked = hasRecordingLink(card.id);
    const duration = recordingSeconds(card.id);
    const tone =
      Array.from(fact?.topic || card.title).reduce(
        (sum, c) => sum + c.charCodeAt(0),
        0,
      ) % 6;
    const line =
      coverLines.get(card.title) ??
      (card.title.split(":")[0]!.length <= 18
        ? card.title.split(":")[0]!
        : fact?.topic || "Статья");
    const bars = Array.from({ length: 27 }, (_, i) => {
      const length =
        3 +
        Math.round(
          13 *
            (1 + Math.cos(i * 0.48 + tone)) *
            Math.abs(Math.sin((i + 1) * card.title.length)),
        );
      return `<path stroke="${i === 13 ? "#ce430f" : "currentColor"}" d="M${3 + i * 5} ${17 - length / 2}v${length}"/>`;
    }).join("");
    const cover =
      kind === "video" || linked
        ? artwork("wave")
        : `<span aria-hidden="true" class="kc-paper tone-${tone}"><svg viewBox="0 0 136 34" stroke-width="2.4" stroke-linecap="round">${bars}</svg><b>${h(line)}</b></span>`;
    const progress =
      fact?.position && fact.seconds && kind === "video"
        ? `<progress aria-label="Просмотрено" value="${fact.position}" max="${fact.seconds}"></progress>`
        : "";
    const status =
      lock ||
      (fact?.files.length && kind !== "file"
        ? icon("clip", 15, { label: "Есть вложения" })
        : "");
    const tile = open(
      "kc",
      previewTile(
        `${card.fresh ? '<i class="kc-new" aria-label="Новое" role="img"></i>' : ""}${h(card.title)}`,
        card.live && linked
          ? "Запись эфира" + (duration ? " · " + clock(duration) : "")
          : card.live
            ? kindLabel(fact).replace("Видео", "Запись эфира")
            : kind === "text" && linked
              ? "Текст + видео"
              : kindLabel(fact),
        cover,
        kind === "video" || linked
          ? "play"
          : kind === "file"
            ? "template"
            : "doc",
        (status ? `<span class="kc-status">${status}</span>` : "") + progress,
      ),
    );
    return `<div class="kc-item">${tile}${href && bookmark ? `<button type="button" class="kc-save" data-bookmark="${card.id}" aria-pressed="${card.saved}" aria-label="${card.saved ? "Убрать из закладок" : "В закладки"}">${icon("mark", 17)}</button>` : ""}</div>`;
  }
  if (kind === "file") {
    return open(
      "fcard",
      `<span class="fth">${icon("template", 22)}<span class="fext">${h(fileExtension(fact) ?? "Файл")}</span></span><span class="fbody">${title}<span class="mmeta"><span>${h(kindLabel(fact))}</span>${fact?.topic ? `<span class="dot"></span><span>${h(fact.topic)}</span>` : ""}</span><span class="mmeta">${source ? `<span class="src">${h(source.text)}</span>` : ""}${lock}</span></span><span class="dl">${icon("download")}</span>`,
    );
  }
  if (kind === "video")
    return open(
      "mcard",
      `<span class="mth">${fact?.image ? `<img alt="" loading="lazy" src="/api/v1/lessons/${card.id}/assets/${fact.image}">` : artwork("wave")}<span class="mplay">${icon("play", 18)}</span>${fact?.seconds ? `<span class="mono mdur">${clock(fact.seconds)}</span>` : ""}</span><span class="mbody">${title}<span class="mmeta">${src}${lock}</span></span>`,
    );
  const files = fact?.files ?? [];
  return open(
    "mcard",
    `${fact?.image ? `<span class="tcov" aria-hidden="true"><img src="/api/v1/lessons/${card.id}/assets/${fact.image}" alt="" loading="lazy"></span>` : ""}<span class="mbody">${title}${fact?.excerpt ? `<span class="texc">${h(fact.excerpt)}</span>` : ""}${files.length ? `<span class="mono mutc">${files.length === 1 ? "Файл: " : "Файлы: "}${h(files.join(", "))}</span>` : ""}<span class="mmeta">${src}${src && fact?.minutes ? '<span class="dot"></span>' : ""}${fact?.minutes ? `<span>${fact.minutes} мин чтения</span>` : ""}${lock}</span></span>`,
  );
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
