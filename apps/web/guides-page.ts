import type { Cabinet } from "../../packages/contracts/cabinet.js";
import {
  readerGuide,
  type ReaderGuide,
  type TargetCard,
} from "../../packages/contracts/club-guides.js";
import type { LearnerProgramme } from "../../packages/contracts/learning.js";
import {
  backBar,
  cabinetPage,
  homeMenu,
  knowledgeMenu,
  progressOf,
} from "./cabinet-shell.js";
import { courseMeta, courseRoute, materialsCount } from "./course-cards.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import {
  collectionCover,
  collectionMenu,
  collectionSize,
} from "./knowledge-page.js";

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
  return step.kind === "material"
    ? `${step.route}?fromGuide=${guide.id}${course ? "&guideCourse=" + course : fromKnowledge ? "&from=" + encodeURIComponent("/club/navigation?from=knowledge") : ""}`
    : step.route;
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
  const back = course
    ? courseRoute(course.id)
    : fromKnowledge
      ? "/courses/library"
      : "/";
  const title = course ? "Навигация по курсу" : "Навигация";
  const { pct, text } = course ? progressOf(course) : { pct: 0, text: "" };
  return cabinetPage({
    title,
    cabinet,
    section: course ? "courses" : fromKnowledge ? "knowledge" : "home",
    screen: "immersive",
    menu: course
      ? [
          {
            label: "Программа",
            icon: "list",
            route: back,
            count: course.progress?.total ?? "",
          },
          {
            label: "Материалы",
            icon: "clip",
            route: back + "&tab=materials",
            count: course.materials.length,
          },
          ...(lives === undefined
            ? []
            : [
                {
                  label: "Эфиры",
                  icon: "radio",
                  route: back + "&tab=lives",
                  count: lives,
                },
              ]),
          {
            label: "Навигация",
            icon: "compass",
            route: `/courses/${course.id}/navigation`,
            on: true,
          },
        ]
      : fromKnowledge
        ? knowledgeMenu(cabinet, "navigator")
        : homeMenu(cabinet, "navigator"),
    ...(course
      ? { panelCourse: { title: course.title, route: back, pct, text } }
      : {}),
    body: `<div class="page narrow navp"><div class="navh"><span class="rt"><h1 class="h1">${title}</h1></span><a class="iconbtn" data-back aria-label="Закрыть навигатор" href="${back}">${icon("cross", 22)}</a></div><nav class="anch" aria-label="Разделы навигатора">${sections.map(({ section }, i) => `<a class="anb${i ? "" : " on"}" href="#nv-${i}">${h((section.title.split(":")[0] ?? "").trim())}</a>`).join("")}</nav>${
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
  index: number,
  cabinet: Cabinet,
  collections: ReaderGuide[],
) {
  const size = collectionSize(guide);
  let n = 0;
  const lists = guide.sections
    .map(
      (section) =>
        `${guide.sections.length > 1 ? `<div class="sechead"><h2 class="h2">${h(section.title)}</h2></div>` : ""}<ol class="colist">${section.steps.map((step) => `<li><a class="coli" href="${h(stepRoute(step, guide))}"><span class="con mono">${++n}</span><span class="rt"><span class="rtitle">${h(step.title)}</span>${step.note ? `<span class="rsub">${h(step.note)}</span>` : ""}</span></a></li>`).join("")}</ol>`,
    )
    .join("");
  return cabinetPage({
    title: guide.title,
    cabinet,
    section: "knowledge",
    bars: backBar("Знания", "/courses/library"),
    menu: [...knowledgeMenu(cabinet), ...collectionMenu(collections, guide.id)],
    body: `<div class="page narrow cpage"><span class="colcov" style="border-radius: 18px; height: 96px; margin-bottom: 14px" aria-hidden="true">${collectionCover(index)}</span><div class="mono mutc">Подборка · ${materialsCount(size)}</div><h1 class="h1" style="margin-top: 6px">${h(guide.title)}</h1>${lists}</div>`,
  });
}
