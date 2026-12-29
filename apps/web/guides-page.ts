import { guideSource, lessonHref } from "./lesson-source.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import {
  readerGuide,
  type ReaderGuide,
  type TargetCard,
} from "../../packages/contracts/club-guides.js";
import type {
  KnowledgeCard,
  LearnerProgramme,
} from "../../packages/contracts/learning.js";
import {
  hero,
  cabinetPage,
  knowledgeMenu,
  progressOf,
} from "./cabinet-shell.js";
import {
  kindLabel,
  courseMenu,
  courseMeta,
  coursePanel,
  courseRoute,
} from "./course-cards.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

const path = "/api/v1/courses/club/guides";
export async function readGuides(cookie: string, course?: string) {
  const response = await fetch(
    new URL(
      path + (course ? "?course=" + encodeURIComponent(course) : ""),
      process.env.API_URL,
    ),
    { headers: { cookie }, signal: AbortSignal.timeout(5000) },
  );
  if (response.status === 401) return [];
  if (!response.ok) throw new Error("Club guides unavailable");
  return readerGuide
    .array()
    .parse(((await response.json()) as { guides: unknown }).guides);
}
// A material opened from a guide offers the way back to it.
export function stepRoute(
  step: TargetCard,
  guide: ReaderGuide,
  course?: string,
  fromKnowledge = false,
) {
  if (step.kind === "collection") return "/club/collections/" + step.id;
  if (step.kind !== "material") return step.route;
  const route = course ? step.route : "/lessons/" + step.id;
  return lessonHref(route, guideSource(guide, course, fromKnowledge));
}
const marks: Record<TargetCard["kind"], string> = {
  material: `<span class="ic ic-mut">${icon("doc", 18)}</span>`,
  course: `<span class="ic ic-mut">${icon("book")}</span>`,
  collection: `<span class="ic ic-gold">${icon("star")}</span>`,
  community: `<span class="ic ic-tg">${icon("chat")}</span>`,
};
const kinds: Record<TargetCard["kind"], string> = {
  material: "Материал",
  course: "Курс",
  collection: "Подборка",
  community: "Telegram",
};
function stepRow(
  step: TargetCard,
  guide: ReaderGuide,
  cabinet: Cabinet,
  course?: string,
  number?: number,
  fromKnowledge = false,
) {
  const own =
    step.kind === "course"
      ? cabinet.courses.find((c) => c.id === step.id)
      : undefined;
  let mark = marks[step.kind];
  let sub = kinds[step.kind];
  let accent = "";
  if (own) {
    const { text, started } = progressOf(own);
    const done = Boolean(own.progress?.completedAt);
    const state = done ? "done" : started ? "cur" : "";
    mark = `<span class="nstep${state ? " " + state : ""}">${done ? icon("check", 13, { style: "stroke-width: 3" }) : (number ?? 1)}</span>`;
    sub = done
      ? "Пройден"
      : started
        ? "Идёшь сейчас · " + text
        : courseMeta(own);
    if (state === "cur") accent = " accs";
  }
  const route =
    step.kind === "course"
      ? courseRoute(step.id)
      : stepRoute(step, guide, course, fromKnowledge);
  return `<a class="row" href="${h(route)}">${mark}<span class="rt"><span class="rtitle">${h(step.title)}</span><span class="rsub${accent}">${h(sub)}</span></span>${icon("chevron", 18, { cls: "mutc" })}</a>`;
}
export function navigatorPage(
  guides: ReaderGuide[],
  cabinet: Cabinet,
  {
    cards = [],
    course,
    lives,
    fromKnowledge = false,
  }: {
    cards?: KnowledgeCard[];
    course?: LearnerProgramme;
    lives?: number;
    fromKnowledge?: boolean;
  } = {},
) {
  const sections = guides
    .filter((g) => g.kind === "navigation")
    .flatMap((guide) => guide.sections.map((section) => ({ guide, section })));
  if (!course) {
    const routes = [
      [
        "Записать голос без гула",
        "Проверь комнату, выбери расстояние и сравни две записи.",
        [
          "Как убрать гул в комнате",
          "Расстояние до источника",
          "Два микрофона и один голос",
        ],
      ],
      [
        "Собрать звуковую историю",
        "Выстрой начало, соедини реплики и проверь финал.",
        [
          "Первая минута истории",
          "Склейка без щелчка",
          "Звуковой переход",
          "Разбор финальной сцены",
        ],
      ],
      [
        "Подготовиться к полевой записи",
        "Собери оборудование и зафиксируй звуки на месте.",
        [
          "Чек-лист перед выездом",
          "Как слушать пространство",
          "Дневник наблюдений",
        ],
      ],
    ] as const;
    const tasks = routes
      .map(([name, description, titles], i) => {
        const lessons = titles.flatMap((t) =>
          cards.filter((c) => c.title === t && c.route),
        );
        if (lessons.length < 2) return "";
        const minutes = lessons.reduce(
          (sum, c) =>
            sum +
            Math.max(
              1,
              c.fact?.minutes || Math.ceil((c.fact?.seconds || 0) / 60),
            ),
          0,
        );
        const tips = [
          [
            "Найди самое тихое место в комнате.",
            "Запиши одну фразу с двух расстояний.",
            "Сравни, как микрофоны передают голос.",
          ],
          [
            "Выбери звук, с которого начнётся история.",
            "Соедини две реплики.",
            "Послушай переход в наушниках.",
            "Проверь, понятна ли концовка без пояснений.",
          ],
          [
            "Проверь питание и свободное место.",
            "Отметь близкие и дальние звуки.",
            "Запиши место и время каждого дубля.",
          ],
        ];
        return `<details class="kf-route" data-path="${i}" ${i === 0 ? "open" : ""}><summary><strong>${name}</strong>${icon("down", 18)}<span>${description}</span><small><output></output> · около ${minutes} мин</small></summary><ol>${lessons.map((c) => `<li><input type="checkbox" value="${c.id}" aria-label="Пройдено – ${h(c.title)}"><a href="${h(c.route!)}"><span>${h(c.title)}<small>${tips[i]?.[titles.findIndex((t) => t === c.title)]}</small></span>${icon("chevron", 16)}</a></li>`).join("")}</ol><a class="kf-go" href="${h(lessons[0]!.route!)}">Начать маршрут</a></details>`;
      })
      .join("");
    const plan = sections
      .map(
        ({ section, guide }) =>
          `<section class="sec"><h2 class="h2">${h(section.title)}</h2><div class="rows">${section.steps.map((step, n) => stepRow(step, guide, cabinet, undefined, n + 1, fromKnowledge)).join("")}</div></section>`,
      )
      .join("");
    return cabinetPage({
      title: "Маршруты",
      cabinet,
      section: "knowledge",
      menu: knowledgeMenu(cabinet, "navigator"),
      body: `<div class="page kp">${hero("Маршруты", cabinet, "navigation")}${tasks || plan ? `<div class="kf-routes">${tasks}</div>${plan}` : '<p class="empty">Здесь появятся маршруты по материалам.</p><a class="link" href="/courses/library">Все материалы</a>'}</div>`,
    });
  }
  const back = course ? courseRoute(course.id) : "/courses/library";
  const title = course ? "Навигация по курсу" : "Навигация";
  return cabinetPage({
    title,
    cabinet,
    section: course ? "courses" : "knowledge",
    screen: "immersive",
    menu: course
      ? courseMenu(course, { active: "navigation", lives, guide: true })
      : knowledgeMenu(cabinet, "navigator"),
    ...(course ? { panelCourse: coursePanel(course) } : {}),
    body: `<div class="page narrow navp"><div class="navh"><a class="iconbtn" data-back aria-label="${course ? "Назад к курсу" : "Назад к материалам"}" href="${back}">${icon("arrow", 22)}</a><span class="rt"><h1 class="h1">${title}</h1></span></div><nav class="anch" aria-label="Разделы навигатора">${sections.map(({ section }, i) => `<a class="anb${i ? "" : " on"}" href="#nv-${i}">${h((section.title.split(":")[0] ?? "").trim())}</a>`).join("")}</nav>${
      sections
        .map(
          ({ guide, section }, i) =>
            `<section class="nsec" id="nv-${i}"><div class="nsh"><span class="nn mono">${i + 1}</span><h2 class="h2">${h(section.title)}</h2></div><div class="rows">${section.steps.map((step, n) => stepRow(step, guide, cabinet, course?.id, n + 1, fromKnowledge)).join("")}</div></section>`,
        )
        .join("") || '<p class="empty">Навигация пока не опубликована</p>'
    }</div>`,
  });
}
export function collectionPage(
  guide: ReaderGuide,
  cabinet: Cabinet,
  cards: KnowledgeCard[],
) {
  const byId = new Map(cards.map((card) => [card.id, card]));
  let number = 0;
  const sections = guide.sections.filter((section) => section.steps.length);
  const rows = sections
    .map((section) => {
      const start = number + 1;
      const entries = section.steps
        .map((step) => {
          const card = step.kind === "material" ? byId.get(step.id) : undefined;
          const closed = card?.route === null;
          const sub = closed
            ? "Доступ закрыт"
            : card?.fact
              ? kindLabel(card)
              : kinds[step.kind];
          const description = `<span class="nstep" aria-hidden="true">${++number}</span><span class="set-copy"><span>${h(step.title)}</span><small>${h(sub)}</small>${step.note && !closed ? `<small>${h(step.note)}</small>` : ""}</span>`;
          const bookmark =
            card && !closed
              ? `<button type="button" class="set-mark" data-bookmark="${card.id}" aria-pressed="${card.saved}" aria-label="${card.saved ? "Убрать из закладок" : "В закладки"}">${icon("mark", 18)}</button>`
              : "";
          return `<li>${closed ? `<div>${description}${icon("lock", 17)}</div>` : `<a href="${h(stepRoute(step, guide))}">${description}</a>`}${bookmark}</li>`;
        })
        .join("");
      const list = `<ol start="${start}" role="list">${entries}</ol>`;
      return sections.length > 1
        ? `<section class="set-group"><h2 class="h2">${h(section.title)}</h2>${list}</section>`
        : list;
    })
    .join("");
  return cabinetPage({
    title: guide.title,
    cabinet,
    section: "knowledge",
    menu: knowledgeMenu(cabinet, "collections"),
    scripts: ["/knowledge.js"],
    body: `<div class="page kp set-page"><div class="hero object-heading"><a data-back data-return href="/courses/library" aria-label="Ко всем материалам">${icon("arrow", 20)}</a><h1 class="h1">${h(guide.title)}</h1></div>${rows || '<p class="empty">В подборке пока нет материалов.</p>'}</div>`,
  });
}
