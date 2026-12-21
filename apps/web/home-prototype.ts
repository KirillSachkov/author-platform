import { cardArt } from "./catalogue-cover.js";
import type { HomeData } from "./home-data.js";
import { isMember, progressOf, clock, sectionHead } from "./cabinet-shell.js";
import {
  courseCard,
  courseRoute,
  courseInProgress,
  cardLabel,
} from "./course-cards.js";
import { icon, artwork } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { lessonPlace } from "./learner-page.js";
import { newsKind, newsRoute } from "./announcements-page.js";
import { liveRow, nextSession } from "./live-page.js";

export function overviewCourse(cabinet: HomeData["cabinet"]) {
  return (
    (isMember(cabinet) ? cabinet.courses.find(courseInProgress) : undefined) ??
    cabinet.courses[0]
  );
}
function study({ cabinet, programme }: HomeData) {
  const courses = cabinet.courses;
  const active = overviewCourse(cabinet);
  if (!courses.length) return "";
  return courses
    .map((c, i) => {
      const { pct, text, started } = progressOf(c);
      const resume = c.progress?.resume;
      const place =
        resume && programme?.id === c.id
          ? lessonPlace(programme, resume.id)
          : "";
      const finished = Boolean(c.progress?.completedAt);
      const title = finished
        ? "Курс завершён"
        : started
          ? "Продолжить обучение"
          : "Начать обучение";
      const route = courseRoute(c.id);
      return `<article class="hp-study hp-box" ${c === active ? "" : "hidden"}>
 <div class="hp-lead"><div class="hp-cover">${artwork("cover-" + c.cover)}</div><div><small>${title}</small><h2>${h(c.title)}</h2></div>
 ${courses.length > 1 ? `<label class="hp-pick">${icon("chevron", 17)}<select aria-label="Выбрать курс" data-pick>${courses.map((x, j) => `<option value="${j}" ${i === j ? "selected" : ""}>${h(x.title)}</option>`).join("")}</select></label>` : ""}</div>
 <div class="hp-count"><span>${text ? "Пройдено " + text : "Курс ещё не начат"}</span><b>${pct}%</b></div><div class="hp-bar"><div style="width:${pct}%"></div></div>
 ${resume && !finished ? `<div class="hp-lesson"><small>${h(place || "Следующий урок")}</small><strong>${h(resume.title)}</strong></div>` : ""}
 <div class="hp-actions"><a class="hp-go" href="${h(resume?.route ?? route)}">${icon("play", 15)}${finished ? "Повторить" : started ? "Продолжить" : "Начать"}${c.stopped ? " с " + clock(c.stopped.position) : ""}</a>${resume ? `<a href="${route}">Программа ${icon("chevron", 14)}</a>` : ""}</div></article>`;
    })
    .join("");
}
export function homePrototype(
  data: HomeData,
  sections: {
    errors: string;
    shortcuts: string;
    start: string;
    community: string;
    lessons: string;
    received: string;
    renewal: string;
  },
) {
  const heading = (name: string, route: string) =>
    sectionHead(name, { label: "Все", route });
  const cards = (data.cards ?? []).filter((c) => c.route);
  const member = isMember(data.cabinet);
  const fresh = cards
    .filter(
      (c) =>
        !c.courses.length &&
        (member
          ? c.club
          : !data.cabinet.courses.length &&
            !c.club &&
            !c.saved &&
            !c.received.length),
    )
    .sort((a, b) =>
      (b.fact?.publishedAt ?? "").localeCompare(a.fact?.publishedAt ?? ""),
    );
  const saved = cards
    .filter((c) => c.saved)
    .sort((a, b) => (b.recent ?? "").localeCompare(a.recent ?? ""));
  const list = (items: typeof cards) =>
    `<div class="hp-box hp-list">${items.map((c) => `<a href="${h(c.route!)}"><span class="hp-thumb">${cardArt(c, !!c.route)}</span><span><b>${h(c.title)}</b><small>${h(cardLabel(c))}</small></span>${icon("chevron", 16)}</a>`).join("")}</div>`;
  const block = (name: string, body: string) =>
    body
      ? `<section class="hp-${name}" data-block="${name}">${body}</section>`
      : "";
  const next = nextSession(data.lives ?? []);
  const { errors, shortcuts, start, community, lessons, received, renewal } =
    sections;
  const left = [
    block("learning", study(data)),
    block(
      "courses",
      data.cabinet.courses.length
        ? sectionHead("Мои курсы", {
            label: "Все курсы",
            route: "/?tab=courses",
          }) +
            `<div class="hp-course-grid">${data.cabinet.courses.slice(0, 4).map(courseCard).join("")}</div>`
        : "",
    ),
    block(
      "board",
      data.news?.length
        ? heading("Объявления", "/courses/announcements") + stories(data.news)
        : "",
    ),
    block(
      "fresh",
      fresh.length
        ? heading(member ? "Свежее в клубе" : "Материалы", "/courses/library") +
            list(fresh.slice(0, 5))
        : "",
    ),
  ].join("");
  const right = [
    block("intro", start ? `<div class="day-flow">${start}</div>` : ""),
    block("next", lessons),
    block(
      "event",
      next
        ? heading("Ближайший эфир", "/courses/live") +
            '<div class="hp-box">' +
            liveRow(next) +
            "</div>"
        : "",
    ),
    block("community", community),
    block(
      "saved",
      saved.length
        ? heading("Сохранённое", "/courses/library?filter=saved") +
            list(saved.slice(0, 3))
        : "",
    ),
    block("received", received),
  ].join("");
  const stack = (side: string, content: string) =>
    content ? `<div class="hp-${side} hp-stack">${content}</div>` : "";
  const layout =
    left || right
      ? `<div class="hp-layout">${stack("left", left)}${stack("right", right)}</div>`
      : "";
  const empty =
    layout || errors || shortcuts || data.payment || renewal
      ? ""
      : '<div class="emptycard"><div class="bt">Здесь появятся твои курсы и материалы</div><a class="btn btn-pri" href="/courses/library">Знания</a></div>';
  return `<div class="day-page hp" data-home="dashboard"><h1 class="visually-hidden">Главная</h1>${data.payment ?? ""}${renewal}
  ${shortcuts ? `<nav aria-label="Быстрые ссылки">${shortcuts}</nav>` : ""}
  ${layout}${empty}${errors}</div>`;
}
function stories(news: NonNullable<HomeData["news"]>) {
  return `<div class="stories">${news
    .map((item, i) => {
      const { cls, art, kicker } = newsKind(item);
      const image = artwork("anDart-" + art);
      const url = item.link || newsRoute + "/" + item.id;
      return `<button class="story ${cls}" data-story="${item.id}" aria-haspopup="dialog" aria-label="${h(item.title)}">${image}<b>${h(item.title)}</b></button>
 <template><article class="${cls}"><div class="story-meter">${news.map((_, j) => `<i class="${j <= i ? "filled" : ""}"></i>`).join("")}</div>
 <div class="story-top">${kicker} · ${i + 1} из ${news.length}<button data-dismiss aria-label="Закрыть">${icon("cross", 20)}</button></div>
 <div class="story-copy">${image}<h2 id="story-title">${h(item.title)}</h2><p>${h(item.text)}</p></div>
 <footer>${i ? `<button data-step="-1" aria-label="Предыдущая история">‹</button>` : ""}<a href="${h(url)}">${url.startsWith("/courses/live/") ? "К эфиру" : item.link ? "Перейти" : "Открыть объявление"} ${icon("chevron", 16)}</a>${i + 1 < news.length ? `<button data-step="1" aria-label="Следующая история">›</button>` : ""}</footer></article></template>`;
    })
    .join(
      "",
    )}</div><dialog class="story-view" aria-labelledby="story-title"></dialog>`;
}
