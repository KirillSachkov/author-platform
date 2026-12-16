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
  backBar,
  cabinetPage,
  knowledgeMenu,
  progressOf,
} from "./cabinet-shell.js";
import {
  courseMenu,
  courseMeta,
  coursePanel,
  courseRoute,
  materialCard,
  materialsCount,
} from "./course-cards.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { collectionCover, collectionSize } from "./knowledge-page.js";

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
  return `${route}?fromGuide=${guide.id}${course ? "&guideCourse=" + course : fromKnowledge ? "&from=" + encodeURIComponent("/club/navigation?from=knowledge") : ""}`;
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
    course,
    lives,
    fromKnowledge = false,
  }: {
    course?: LearnerProgramme;
    lives?: number;
    fromKnowledge?: boolean;
  } = {},
) {
  const sections = guides
    .filter((g) => g.kind === "navigation")
    .flatMap((guide) => guide.sections.map((section) => ({ guide, section })));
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
function collectionMaterial(
  step: TargetCard,
  guide: ReaderGuide,
  card?: KnowledgeCard,
) {
  const route = stepRoute(step, guide);
  const closed = card?.route === null;
  let body: string;
  if (card && !closed) {
    body = materialCard(card, route);
  } else {
    // The guide contains only visible steps. A newer access result can close one.
    const label = closed
      ? icon("lock", 15) + "Доступ закрыт"
      : kinds[step.kind];
    const summary = `<span class="mbody"><span class="mtitle">${h(step.title)}</span><span class="mmeta">${label}</span></span>`;
    body = closed
      ? `<div class="mcard">${summary}</div>`
      : `<a class="mcard" href="${h(route)}">${summary}</a>`;
  }
  return `<li>${body}${step.note && !closed ? `<p class="collection-note">${h(step.note)}</p>` : ""}</li>`;
}
export function collectionPage(
  guide: ReaderGuide,
  index: number,
  cabinet: Cabinet,
  cards: KnowledgeCard[],
) {
  const byId = new Map(cards.map((card) => [card.id, card]));
  const size = collectionSize(guide);
  const lists = guide.sections
    .filter((section) => section.steps.length)
    .map((section) => {
      const title =
        guide.sections.length > 1
          ? `<div class="sechead"><h2 class="h2">${h(section.title)}</h2></div>`
          : "";
      const items = section.steps
        .map((step) =>
          collectionMaterial(
            step,
            guide,
            step.kind === "material" ? byId.get(step.id) : undefined,
          ),
        )
        .join("");
      return `${title}<ol class="feed collection-materials" role="list">${items}</ol>`;
    })
    .join("");
  return cabinetPage({
    title: guide.title,
    cabinet,
    section: "knowledge",
    bars: backBar("Подборки", "/courses/library?view=collections"),
    menu: knowledgeMenu(cabinet, "collections"),
    body: `<div class="page cpage"><span class="colcov" style="border-radius: 18px; height: 96px; margin-bottom: 14px" aria-hidden="true">${collectionCover(index)}</span><div class="mono mutc">Подборка · ${materialsCount(size)}</div><h1 class="h1" style="margin-top: 6px">${h(guide.title)}</h1>${lists || '<p class="empty">В подборке пока нет материалов.</p>'}</div>`,
  });
}
