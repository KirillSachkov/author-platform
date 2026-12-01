import {
  backBar,
  cabinetPage,
  clock,
  knowledgeMenu,
  longDate,
  plural,
  progressOf,
  type PanelItem,
} from "./cabinet-shell.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import {
  courseMeta,
  courseRoute,
  kindLabel,
  materialCard,
} from "./course-cards.js";
import {
  chapterBlock,
  lessonMark,
  lessonsOf,
  moduleCount,
  moduleNumber,
  type Place,
} from "./chapter-block.js";
import { artwork, icon, workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import type {
  LearnerProgramme,
  PublicationFact,
} from "../../packages/contracts/learning.js";
import { onboarding } from "./onboarding.js";

type Progress = NonNullable<LearnerProgramme["progress"]>;
type Lesson = LearnerProgramme["materials"][number];
type Entry = LearnerProgramme["entries"][number];

export function finishedNote(progress: Progress) {
  return progress.completedAt
    ? `<p class="v4s">Курс пройден <time datetime="${progress.completedAt}">${new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeZone: "UTC" }).format(new Date(progress.completedAt))}</time></p>`
    : "";
}
export function resumeAction(progress: Progress) {
  return progress.visitedAt
    ? progress.done === progress.total && progress.completedAt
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
    return inModule
      ? `Модуль ${modules.findIndex((m) => m.id === entry.id) + 1} · урок ${n}${tail}`
      : `Урок ${n}${tail}`;
  }
  return "Материал";
}
function typeMark(lesson: Lesson) {
  const fact = lesson.fact;
  if (fact?.files.length) return icon("files", 15, { label: "Есть файлы" });
  return lesson.video || fact?.kind === "video"
    ? icon("play", 13, { label: "Видео" })
    : icon("text", 15, { label: "Текст" });
}
function moduleOf(course: LearnerProgramme, id: string | undefined) {
  return course.entries.find(
    (e) => "lessons" in e && e.lessons.some((p) => p.materialId === id),
  );
}
function programmeRows(course: LearnerProgramme, preview: boolean) {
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
    return `<div class="mod"><button type="button" class="mhead" aria-expanded="${open}" aria-controls="${list}">${moduleNumber(number, Boolean(here))}<span class="mt"><span class="mtt">${h(entry.title)}</span><span class="mono mutc">${moduleCount(done, all, " уроков")}</span></span>${icon("down", 20, { cls: "chev" + (open ? " open" : "") })}</button><div class="mlist" id="${list}"${open ? "" : " hidden"}>${entry.lessons.map(lesson).join("")}</div></div>`;
  }
  return (
    groups
      .map((group) =>
        group
          .map((entry) => ("lessons" in entry ? module(entry) : lesson(entry)))
          .join("")
          .replace(
            /^(?!<div class="mod">)([\s\S]+)$/,
            '<div class="mod">$1</div>',
          ),
      )
      .join("") ||
    '<p class="empty">В программе пока нет опубликованных уроков.</p>'
  );
}

export interface ProgrammeView {
  course: LearnerProgramme;
  cabinet: Cabinet | null;
  preview?: string;
  tab?: "programme" | "materials" | "lives";
  query?: string;
  topic?: string;
  lives?: { count: number; body: string };
  guide?: boolean;
}
function coursePanel(course: LearnerProgramme, preview = false) {
  const { pct, text } = progressOf(course);
  return {
    title: course.title,
    route: preview
      ? "/author/courses/" + course.id + "?preview=1"
      : courseRoute(course.id),
    pct,
    text: course.progress ? text : "",
  };
}
function courseMaterials(view: ProgrammeView) {
  const { course, query = "", topic = "" } = view;
  const base = courseRoute(course.id) + "&tab=materials";
  const topicOf = (m: Lesson) => {
    const module = moduleOf(course, m.id);
    return module && "title" in module ? module.title : (m.fact?.topic ?? "");
  };
  const topics = [
    ...new Set(course.materials.map(topicOf).filter((t) => t !== "")),
  ];
  const found = course.materials.filter(
    (m) =>
      (!topic || topicOf(m) === topic) &&
      (!query ||
        [m.title, ...(m.fact?.files ?? [])].some((t) =>
          t.toLocaleLowerCase("ru").includes(query.toLocaleLowerCase("ru")),
        )),
  );
  const link = (value: string, label: string) =>
    `<a class="pillb${topic === value ? " on" : ""}" href="${h(base + (value ? "&topic=" + encodeURIComponent(value) : "") + (query ? "&q=" + encodeURIComponent(query) : ""))}"${topic === value ? ' aria-current="true"' : ""}>${h(label)}</a>`;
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
        m.route ?? `/courses/${course.id}/lessons/${m.id}`,
      ).replace(
        `Курс «${h(course.title)}»`,
        h(lessonPlace(course, m.id, false)),
      ),
    )
    .join("");
  return `<form class="searchw" role="search" action="/courses/${course.id}" style="margin-top: 14px"><input type="hidden" name="published" value="1"><input type="hidden" name="tab" value="materials">${icon("search")}<input class="search" type="search" name="q" value="${h(query)}" placeholder="Найти в курсе" aria-label="Поиск по материалам курса"></form><div class="scoperow"><span class="scope">Курс «${h(course.title)}»<a class="scx" aria-label="Искать во всех материалах" href="/courses/library${query ? "?q=" + encodeURIComponent(query) : ""}">${icon("cross", 14)}</a></span></div>${topics.length > 1 ? `<div class="ctrl">${link("", "Все темы")}${topics.map((t) => link(t, t)).join("")}</div>` : ""}<div class="count"><span class="mono">${plural(found.length, ["материал", "материала", "материалов"])}</span><span class="mono mutc">По программе</span></div><div class="feed">${cards}</div>${found.length ? "" : '<p class="empty">Ничего не нашлось</p>'}`;
}
export function programmePage(view: ProgrammeView) {
  const { course, cabinet, preview = "", tab = "programme" } = view;
  const p = course.progress;
  const resume = p?.resume;
  const previewing = Boolean(preview);
  const { pct, text } = progressOf(course);
  const newLessons = (p?.newLessons ?? []).flatMap(
    (id) => course.materials.find((m) => m.id === id) ?? [],
  );
  const base = courseRoute(course.id);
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
  const tabs = [
    {
      key: "programme",
      label: "Программа",
      count: p?.total ?? course.materials.length,
      route: previewing ? `/author/courses/${course.id}?preview=1` : base,
    },
    ...(previewing
      ? []
      : [
          {
            key: "materials",
            label: "Материалы",
            count: course.materials.length,
            route: base + "&tab=materials",
          },
          ...(course.full && lives
            ? [
                {
                  key: "lives",
                  label: "Эфиры",
                  count: lives.count,
                  route: base + "&tab=lives",
                },
              ]
            : []),
        ]),
  ];
  const menu: PanelItem[] = [
    ...tabs.map((t) => ({
      label: t.label,
      route: t.route,
      on: t.key === tab,
      count: t.count,
    })),
    ...(view.guide ? [{ label: "Навигация", route: navigation }] : []),
  ];
  const resumeFact = course.materials.find((m) => m.id === resume?.id)?.fact;
  const video = resumeFact ? resumeFact.kind === "video" : resume?.video;
  const action =
    resume && p
      ? `<div class="prow"><span>${text} пройдено</span><span class="mono">${pct}%</span></div><span class="bar" style="display: block"><span style="width: ${pct}%"></span></span><a class="v4" href="${withPreview(resume.route, previewing)}">${video ? icon("play", 16) : icon("next", 18, { style: "stroke-width: 2.2" })}${resumeAction(p)}</a><p class="v4s">${h(resume.title)}${resumeFact?.position ? " · с " + clock(resumeFact.position) : ""}</p>${finishedNote(p)}`
      : "";
  const content =
    tab === "materials"
      ? courseMaterials(view)
      : tab === "lives" && lives
        ? lives.body
        : `<div class="prog">${programmeRows(course, previewing)}</div>${newLessons.length ? `<div class="sechead"><h2 class="h2">Новые уроки</h2></div><div class="rows">${newLessons.map((m) => `<a class="row" href="${h(m.route ?? "/lessons/" + m.id)}"><span class="rt"><span class="rtitle">${h(m.title)}</span><span class="rsub">${h(lessonPlace(course, m.id))}</span></span>${icon("chevron", 18, { cls: "mutc" })}</a>`).join("")}</div>` : ""}`;
  return cabinetPage({
    title: course.title,
    cabinet,
    section: "courses",
    bars:
      preview +
      backBar(
        "Курсы",
        "/courses",
        view.guide
          ? `<a class="cbnav" href="${navigation}">${icon("compass")}Навигация</a>`
          : "",
        course.title,
      ),
    menu: cabinet ? menu : [],
    ...(course.full ? { panelCourse: coursePanel(course) } : {}),
    body: `<div class="page cpage"><div class="cgrid"><div class="ch">${course.full ? `<span class="ccov">${artwork("ccov-" + (course.cover ?? "first"))}</span>` : ""}<div class="chead"><h1 class="h1${course.title.length > 40 ? " long" : ""}">${h(course.title)}</h1><div class="badges"><span class="mono mutc" style="align-self: center">${meta}</span></div></div></div><div class="ca">${action}${course.full && !previewing ? onboarding(course.id) : ""}</div><div class="cm">${tabs.length > 1 ? `<nav class="ctabs" aria-label="Разделы курса">${tabs.map((t) => `<a class="ctab${t.key === tab ? " on" : ""}" href="${t.route}"${t.key === tab ? ' aria-current="page"' : ""}>${t.label}<span class="mono mutc">${t.count}</span></a>`).join("")}</nav>` : ""}${content}</div></div></div>`,
    scripts: ["/programmes.js"],
  });
}

export interface LessonView {
  title: string;
  id: string;
  routeCourse: string | null;
  programme: LearnerProgramme | null;
  cabinet: Cabinet | null;
  content: string;
  signIn: string;
  completed: boolean | null;
  saved: boolean | null;
  needsTelegramLink?: boolean;
  fact?: PublicationFact | undefined;
  club?: boolean;
  received?: { at: string; personal: boolean } | undefined;
  markable?: boolean;
  preview?: string;
  guide?: { title: string; route: string };
  related?: string;
  discuss?: string;
}
function saveButton(view: LessonView) {
  if (view.saved === null) return "";
  return `<button type="button" class="savebtn${view.saved ? " on" : ""}" data-bookmark="${view.id}" aria-pressed="${view.saved}">${icon("mark", 18)}<span data-label>${view.saved ? "Сохранено" : "Сохранить"}</span></button>`;
}
function doneButton(view: LessonView) {
  if (view.completed === null || view.markable === false) return "";
  return `<button type="button" class="donebtn${view.completed ? " on" : ""}" data-completed="${view.completed}" aria-pressed="${view.completed}">${icon("check", 18, { style: "stroke-width: 2.2" })}<span data-label>${view.completed ? "Изучено" : "Отметить изученным"}</span></button>`;
}
function telegramCard(view: LessonView) {
  return view.needsTelegramLink
    ? '<div class="signcta" style="margin-top: 8px"><div class="rt"><div class="bt">Сохрани материал в кабинете</div><div class="bx">Подтверди почту и привяжи Telegram, чтобы вернуться с другого устройства.</div></div><a class="btn btn-pri" href="/account">Личный кабинет</a></div>'
    : "";
}
function signInCard(view: LessonView) {
  if (view.completed !== null || view.needsTelegramLink || view.preview)
    return telegramCard(view);
  return `<div class="signcta" style="margin-top: 8px"><div class="rt"><div class="bt">Прогресс сохранится после входа</div></div><a class="btn btn-pri" data-learning-sign-in href="${h(view.signIn)}">Войти</a></div>`;
}
// A signed-in reader's visit keeps the place to return to.
const visits = (view: LessonView) =>
  view.completed === null ? "" : " data-visit";
const share = (id: string) =>
  `<button type="button" class="iconbtn" data-share="/lessons/${id}" aria-label="Поделиться">${workIcon("upload", 18)}</button>`;

function materialPage(view: LessonView) {
  const { fact } = view;
  const date = fact?.publishedAt ? longDate(fact.publishedAt) : "";
  const kind = kindLabel(fact);
  const badges = [
    saveButton(view),
    fact?.topic
      ? `<a class="tagl" href="/courses/library?topic=${encodeURIComponent(fact.topic)}">#${h(fact.topic)}</a>`
      : "",
    view.club
      ? `<span class="badge big club">${icon("crown", 12, { cls: "dia" })}Клуб</span>`
      : "",
    view.received
      ? `<span class="badge big">${view.received.personal ? "Личная выдача" : "Получен в боте"} ${longDate(view.received.at)}</span>`
      : "",
  ].join("");
  return cabinetPage({
    title: view.title,
    cabinet: view.cabinet,
    section: "knowledge",
    bars:
      (view.preview ?? "") +
      backBar(
        view.guide?.title ?? "Знания",
        view.guide?.route ?? (view.cabinet ? "/courses/library" : "/"),
        view.preview ? "" : share(view.id),
      ),
    menu: view.cabinet ? knowledgeMenu(view.cabinet) : [],
    body: `<article class="page narrow cpage"${visits(view)}><div class="mono mutc">${[kind, date].filter(Boolean).join(" · ")}</div><h1 class="h1" style="margin-top: 6px">${h(view.title)}</h1><div class="badges" style="margin-top: 10px">${badges}</div><div class="prose">${view.content}</div>${doneButton(view)}${signInCard(view)}${view.related ?? ""}</article>`,
    scripts: [
      view.preview ? "/video-client.js" : "/learning.js",
      "/knowledge.js",
      "/programmes.js",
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
  const previous = index > 0 ? ordered[index - 1] : undefined;
  const p = programme?.progress;
  const skipped = ordered.find((m) => m.id === p?.missing && m.id !== id);
  const to = (m: Lesson | undefined) =>
    m
      ? withPreview(
          m.route ?? `/courses/${routeCourse}/lessons/${m.id}`,
          previewing,
        )
      : "";
  const step = (
    cls: string,
    m: Lesson | undefined,
    mark: string,
    label: string,
  ) =>
    m
      ? `<a class="${cls}" href="${to(m)}" aria-label="${label}">${mark}</a>`
      : `<button type="button" class="${cls}" aria-label="${label}" disabled>${mark}</button>`;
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
  // Both panels are drawn by one function, so their states cannot differ.
  function actions(end: boolean) {
    const back = previous
      ? `<a class="ab ico" data-back href="${to(previous)}" aria-label="Назад: ${h(previous.title)}">${icon("arrow", 18)}<span class="abl">Назад</span></a>`
      : `<button type="button" class="ab ico" disabled>${icon("arrow", 18)}<span class="abl">Назад</span></button>`;
    const save =
      view.saved === null
        ? ""
        : `<button type="button" class="ab ico sv${view.saved ? " on" : ""}" data-bookmark="${id}" aria-pressed="${view.saved}">${icon("mark", 18)}<span class="abl" data-label>${view.saved ? "Сохранено" : "Сохранить"}</span></button>`;
    const done =
      view.completed === null || view.markable === false
        ? ""
        : `<button type="button" class="ab st${view.completed ? " on" : ""}" data-completed="${view.completed}" aria-pressed="${view.completed}"><span class="abm">${icon("check", 14, { style: "stroke-width: 2.6" })}</span><span class="abl" data-label>${view.completed ? "Изучено" : "Отметить изученным"}</span><span class="abq" aria-hidden="true" data-short>${view.completed ? "Изучено" : "Отметить"}</span></button>`;
    const shared = previewing
      ? ""
      : `<button type="button" class="ab ico" data-share="/lessons/${id}">${workIcon("upload", 18)}<span class="abl">Поделиться</span></button>`;
    const forward = next
      ? `<a class="ab go" data-next href="${to(next)}" aria-label="${h(`${nextKicker}: ${next.title}`)}"><span class="abl">Дальше</span>${icon("next", 18)}</a>`
      : `<a class="ab go" data-back href="${programmeRoute}"><span class="abl">К программе</span>${icon("next", 18)}</a>`;
    return `<nav class="acts${end ? " end" : ""}" aria-label="${end ? "Действия в конце урока" : "Действия урока"}"><div class="acl">${back}${save}${done}${shared}</div>${forward}</nav>`;
  }
  const nextLine = next
    ? `<p class="ncap"><span class="mono mutc">${nextKicker}</span><b>${h(next.title)}</b></p>`
    : "";
  const block = (scope: string) =>
    programme
      ? chapterBlock(programme, {
          here: id,
          scope,
          route: (m) =>
            (previewing ? "/author" : "") +
            (m.route ?? `/courses/${routeCourse}/lessons/${m.id}`) +
            (previewing ? "?preview=1" : ""),
        })
      : "";
  const place = programme ? lessonPlace(programme, id) : "";
  return cabinetPage({
    title: view.title,
    cabinet,
    section: "courses",
    screen: "lesson",
    bars: `<div class="rprog" role="progressbar" aria-label="Прочитано" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i style="width: 0%"></i></div><div class="lbar"><a class="iconbtn" data-back aria-label="К программе" href="${programmeRoute}">${icon("arrow", 22)}</a><a class="lct" data-back tabindex="-1" href="${programmeRoute}">Программа</a></div>${preview}`,
    ...(programme
      ? {
          panelCourse: { ...coursePanel(programme, previewing), back: true },
          panelProgramme: block("panel"),
        }
      : {}),
    dock: `<nav class="bbar" aria-label="Переходы между уроками">${step("bb sq", previous, icon("prev", 20), "Предыдущий урок")}${programme ? `<button type="button" class="bb mid" data-open-sheet="programme-sheet" aria-haspopup="dialog">${icon("list", 18)}<span class="bbt"><b>Программа</b><small>${h(place)}</small></span>${icon("down", 16, { cls: "bbu" })}</button>` : `<a class="bb mid" href="${programmeRoute}">${icon("list", 18)}Программа</a>`}${step("bb sq", next, icon("forward", 20), "Следующий урок")}</nav>`,
    sheets: programme
      ? `<button type="button" class="scrim" data-scrim="programme-sheet" data-close-sheet aria-label="Закрыть программу" hidden></button><div class="sheet" id="programme-sheet" role="dialog" aria-modal="true" aria-label="Программа курса" hidden><div class="grab"></div><div class="shd"><span class="rt"><span class="h2">Программа</span></span><button type="button" class="iconbtn" data-close-sheet aria-label="Закрыть">${icon("cross")}</button></div><div class="shch">${block("sheet")}</div><a class="shall" data-back href="${programmeRoute}">${icon("arrow", 18)}Вся программа курса</a></div>`
      : "",
    body: `<div class="lwrap"><article class="lpad"${visits(view)}>${actions(false)}${view.guide ? `<a class="ret" href="${h(view.guide.route)}">${icon("return", 16)}<span class="rett">${h(view.guide.title)}</span></a>` : ""}<div class="mono mutc lplace">${programme ? h(place) : "Материал курса"}</div><h1 class="h1${view.title.length > 50 ? " long" : ""}">${h(view.title)}</h1><div class="prose">${view.content}</div>${signInCard(view)}${view.discuss ?? ""}${nextLine}${actions(true)}${skipped?.route && skipped !== next && p?.resume?.id === skipped.id ? `<a class="link" href="${h(skipped.route)}">К пропущенному уроку · ${h(skipped.title)}${icon("arrowsmall", 16)}</a>` : ""}</article></div>`,
    scripts: [
      previewing ? "/video-client.js" : "/learning.js",
      "/knowledge.js",
      "/programmes.js",
    ],
  });
}
