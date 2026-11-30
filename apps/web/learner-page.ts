import { cabinetHead, cabinetNavigation } from "./cabinet-shell.js";
import { escapeHtml as h } from "./html.js";
import {
  continuationReply,
  type LearnerProgramme,
} from "../../packages/contracts/learning.js";
import type { Outline } from "../../packages/contracts/programmes.js";
import { onboarding } from "./onboarding.js";

type Progress = NonNullable<LearnerProgramme["progress"]>;
export function progressMeter(progress: Progress) {
  const percent = progress.total
    ? Math.round((100 * progress.done) / progress.total)
    : 0;
  return (
    `<div class="lp-count"><span>Изучено ${progress.done} из ${progress.total}</span><span>${percent}%</span></div><progress aria-label="Обязательные уроки" value="${progress.done}" max="${Math.max(1, progress.total)}"></progress>` +
    (progress.completedAt
      ? `<p class="lp-date">Курс пройден <time datetime="${progress.completedAt}">${new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeZone: "UTC" }).format(new Date(progress.completedAt))}</time></p>`
      : "")
  );
}
export function resumeAction(progress: Progress) {
  return progress.visitedAt
    ? progress.done === progress.total && progress.completedAt
      ? "Вернуться к уроку"
      : "Продолжить обучение"
    : "Начать обучение";
}
function previewLink(route: string, preview: boolean) {
  return h(route + (preview ? "?preview=1" : ""));
}
function rows(course: LearnerProgramme, current?: string, preview = false) {
  const facts = new Map(course.materials.map((m) => [m.id, m]));
  function lesson(p: { materialId: string; optional?: boolean | undefined }) {
    const m = facts.get(p.materialId);
    if (!m) return "";
    const active =
      current === m.id || (!current && course.progress?.resume?.id === m.id);
    const state = m.completed
      ? "done"
      : active
        ? "current"
        : p.optional
          ? "extra"
          : "";
    return `<a class="lp-row" href="${previewLink(m.route ?? "/courses/" + course.id + "/lessons/" + m.id, preview)}" ${current === m.id ? 'aria-current="page"' : ""}><span aria-hidden="true" class="lp-dot ${state}">${m.completed ? "✓" : ""}</span><span>${h(m.title)}${p.optional ? "<small>Дополнительный материал</small>" : ""}</span><small>${m.completed ? "Изучено" : m.video ? "Видео" : ""}</small></a>`;
  }
  let moduleNumber = 0;
  return (
    course.entries
      .map((entry: Outline[number]) => {
        if (!("lessons" in entry)) return lesson(entry);
        moduleNumber++;
        return `<details class="lp-module" open><summary><span class="lp-num">${moduleNumber}</span>${h(entry.title)} <small>${entry.lessons.length}</small></summary>${entry.lessons.map(lesson).join("")}</details>`;
      })
      .join("") || "<p>В программе пока нет опубликованных уроков.</p>"
  );
}
function documentPage(title: string, body: string, classes: string) {
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${h(title)}</title>${cabinetHead}<body class="${classes}">${body}<script type="module" src="/programmes.js"></script></body></html>`;
}
const cover =
  '<div class="lp-cover" aria-hidden="true"><i></i><i></i><i></i></div>';
export function programmePage(
  course: LearnerProgramme,
  author: boolean,
  {
    previewBar = "",
    guides = "",
  }: { previewBar?: string; guides?: string } = {},
) {
  const p = course.progress;
  const resume = p?.resume;
  const newLessons =
    p?.newLessons
      .map((id) => course.materials.find((m) => m.id === id))
      .filter((m) => !!m) ?? [];
  return documentPage(
    course.title,
    cabinetNavigation("Курсы") +
      `<main class="lp-programme">${previewBar}<a class="lp-back" href="/courses">‹ Курсы</a><div class="lp-grid"><section class="lp-title">${course.full ? cover : ""}<h1>${h(course.title)}</h1></section><section class="lp-intro">${p ? progressMeter(p) : ""}${resume && p ? `<a class="lp-cta" href="${previewLink(resume.route, Boolean(previewBar))}">${resumeAction(p)} →</a><p class="lp-caption">${h(resume.title)}</p>` : ""}${course.full && !previewBar ? onboarding(course.id) : ""}${author ? `<a href="/courses/${course.id}">Редактировать программу</a>` : ""}</section><section class="lp-outline"><h2>Программа</h2>${rows(course, undefined, Boolean(previewBar))}${newLessons.length ? `<h2>Новые уроки</h2>${newLessons.map((m) => `<a class="lp-row" href="${h(m.route ?? "/lessons/" + m.id)}">${h(m.title)}</a>`).join("")}` : ""}</section>${guides}</div></main>`,
    "cabinet-home",
  );
}
export function lessonPage(
  title: string,
  id: string,
  routeCourse: string | null,
  programme: LearnerProgramme | null,
  content: string,
  mark: string,
  author: boolean,
  previewBar = "",
) {
  const back = routeCourse
    ? "/courses/" + routeCourse + (previewBar ? "?preview=1" : "?published=1")
    : "/courses";
  const ordered = programme?.materials ?? [];
  const index = ordered.findIndex((m) => m.id === id);
  const next = ordered[index + 1];
  const p = programme?.progress;
  const skipped = ordered.find((m) => m.id === p?.missing && m.id !== id);
  const nextLink = next?.route
    ? `<a class="lp-cta" href="${previewLink(next.route, Boolean(previewBar))}">Дальше →</a>`
    : "";
  return documentPage(
    title,
    `${previewBar}<header class="lp-lesson-head"><a class="lp-back" href="${back}">‹ ${programme ? h(programme.title) : routeCourse ? "К программе" : "К каталогу"}</a>${previewBar ? "" : `<button type="button" data-share="/lessons/${id}">Поделиться</button>`}</header><div class="lp-read-grid">${programme ? `<aside class="lp-sidebar"><h2>Программа</h2>${rows(programme, id, Boolean(previewBar))}</aside>` : ""}<main class="lp-reading"><p class="lp-caption">${index >= 0 ? "Урок " + (index + 1) + " из " + ordered.length : "Материал"}</p><h1>${h(title)}</h1>${author ? '<a href="?edit=1">Редактировать урок</a>' : ""}<p data-share-status role="status"></p>${content}<section class="lp-finish">${mark}${nextLink}${p ? progressMeter(p) : ""}${skipped?.route && p?.resume?.id === skipped.id ? `<a href="${h(skipped.route)}">К пропущенному уроку · ${h(skipped.title)}</a>` : ""}</section></main></div><nav class="lp-dock" aria-label="Нижняя навигация курса"><a href="${back}">${routeCourse ? "Вся программа" : "Курсы"}</a>${nextLink || '<a href="/">Главная</a>'}</nav><script type="module" src="${previewBar ? "/video-client.js" : "/learning.js"}"></script>`,
    "lp-reader",
  );
}

export async function homeLearning(cookie: string) {
  try {
    const result = await fetch(
      new URL("/api/v1/courses/continuation", process.env.API_URL),
      {
        headers: { Cookie: cookie },
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!result.ok) throw new Error("library_unavailable");
    const course = continuationReply.parse(await result.json());
    const progress = course?.progress;
    const resume = progress?.resume;
    if (!course || !progress || !resume) return "";
    return `<section class="panel lp-home">${cover}<div class="lp-home-body"><p class="lp-caption">${progress.visitedAt ? "Продолжить обучение" : "Первый урок"}</p><h2>${h(course.title)}</h2><p>${h(resume.title)}</p>${progressMeter(progress)}<a class="lp-cta" href="${h(resume.route)}">${resumeAction(progress)} →</a><a href="/courses/${course.id}?published=1">Программа</a></div></section>`;
  } catch {
    return '<p role="status">Не удалось загрузить продолжение обучения. <a href="/">Повторить</a></p>';
  }
}
