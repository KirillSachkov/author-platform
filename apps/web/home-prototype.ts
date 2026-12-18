// Local comparison: overview, course-first dashboard or club-first feed?
import type { HomeData } from "./home-data.js";
import { progressOf, clock, sectionHead } from "./cabinet-shell.js";
import { courseRoute, courseInProgress, kindLabel } from "./course-cards.js";
import { icon, artwork } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { lessonPlace } from "./learner-page.js";
import { newsKind, newsRoute } from "./announcements-page.js";
import { liveRow, nextSession } from "./live-page.js";

function study({ cabinet, programme }: HomeData) {
  const courses = [...cabinet.courses].sort(
    (a, b) =>
      Number(courseInProgress(b)) - Number(courseInProgress(a)) ||
      (b.progress?.visitedAt ?? "").localeCompare(a.progress?.visitedAt ?? ""),
  );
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
      return `<article class="hp-study hp-box" ${i ? "hidden" : ""}>
 <div class="hp-lead"><div class="hp-cover">${artwork("chcov-" + c.cover)}</div><div><small>${title}</small><h2>${h(c.title)}</h2></div>
 ${courses.length > 1 ? `<label class="hp-pick">${icon("chevron", 17)}<select aria-label="Выбрать курс" data-pick>${courses.map((x, j) => `<option value="${j}" ${i === j ? "selected" : ""}>${h(x.title)}</option>`).join("")}</select></label>` : ""}</div>
 <div class="hp-count"><span>${text ? "Пройдено " + text : "Курс ещё не начат"}</span><b>${pct}%</b></div><div class="hp-bar"><div style="width:${pct}%"></div></div>
 ${resume && !finished ? `<div class="hp-lesson"><small>${h(place || "Следующий урок")}</small><strong>${h(resume.title)}</strong></div>` : ""}
 <div class="hp-actions"><a class="hp-go" href="${h(resume?.route ?? route)}">${icon("play", 15)}${finished ? "Повторить" : started ? "Продолжить" : "Начать"}${c.stopped ? " с " + clock(c.stopped.position) : ""}</a>${resume ? `<a href="${route}">Программа ${icon("chevron", 14)}</a>` : ""}</div></article>`;
    })
    .join("");
}
export function homePrototype(
  data: HomeData,
  errors: string,
  shortcuts: string,
) {
  const heading = (name: string, route: string) =>
    sectionHead(name, { label: "Все", route });
  const cards = (data.cards ?? []).filter((c) => c.route);
  const fresh = cards
    .filter((c) => c.club && !c.courses.length)
    .sort((a, b) =>
      (b.fact?.publishedAt ?? "").localeCompare(a.fact?.publishedAt ?? ""),
    );
  const saved = cards
    .filter((c) => c.saved)
    .sort((a, b) => (b.recent ?? "").localeCompare(a.recent ?? ""));
  const list = (items: typeof cards) =>
    `<div class="hp-box hp-list">${items.map((c, i) => `<a href="${h(c.route!)}"><span class="hp-thumb">${c.fact?.image ? `<img alt="" src="/api/v1/lessons/${c.id}/assets/${c.fact.image}">` : artwork("cover-" + ["sound", "light", "first", "free"][i % 4])}</span><span><b>${h(c.title)}</b><small>${h(kindLabel(c.fact))}</small></span>${icon("chevron", 16)}</a>`).join("")}</div>`;
  const block = (name: string, body: string) =>
    body
      ? `<section class="hp-${name}" data-block="${name}">${body}</section>`
      : "";
  const next = nextSession(data.lives ?? []);
  const steps = [
    "Открыть приветствие автора",
    "Подключить Telegram",
    "Вступить в канал",
    "Вступить в чат клуба",
    "Изучить навигацию",
  ];
  return `<div class="day-page hp" data-home="dashboard"><h1 class="visually-hidden">Главная</h1>${data.payment ?? ""}
 <nav aria-label="Разделы клуба">${shortcuts}</nav>
 <div class="hp-layout"><div class="hp-wide"></div><div class="hp-left hp-stack">
 ${block("learning", study(data))}
 ${block("board", data.news?.length ? heading("Объявления", "/courses/announcements") + stories(data.news) : "")}
 ${block("fresh", fresh.length ? heading("Свежее в клубе", "/courses/library") + list(fresh.slice(0, 5)) : "")}
 </div><div class="hp-right hp-stack">
 ${block("intro", `<details class="hp-box" open><summary><span class="hp-ring"></span><span>С чего начать<small>Пробный онбординг</small></span>${icon("chevron", 16)}</summary>${steps.map((s, i) => `<label><input type="checkbox" ${i === 0 ? "checked" : ""}>${s}</label>`).join("")}</details>`)}
 ${block("event", next ? heading("Ближайший эфир", "/courses/live") + '<div class="hp-box">' + liveRow(next) + "</div>" : "")}
 ${block("saved", saved.length ? heading("Сохранённое", "/courses/library?filter=saved") + list(saved.slice(0, 3)) : "")}
 </div></div>${errors}
 </div>`;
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
