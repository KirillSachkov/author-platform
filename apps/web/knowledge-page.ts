import { escapeHtml as h } from "./html.js";
import {
  knowledgeView,
  recentKnowledgeView,
  type KnowledgeCard,
} from "../../packages/contracts/learning.js";
export const knowledgeUnavailable =
  '<p role="alert">Не удалось загрузить знания. <a href="">Попробовать снова</a></p>';
export function bookmarkButton(id: string, saved: boolean) {
  return `<button type="button" data-bookmark="${id}" aria-pressed="${saved}">${saved ? "Убрать из сохранённых" : "Сохранить"}</button>`;
}
function card(item: KnowledgeCard) {
  const sources = item.received.map(
    (g) =>
      `${g.source === "Личная выдача" ? g.source : "Получено в боте · " + h(g.source)}${g.expires ? " · " + (g.active ? "до " : "срок истёк ") + h(new Date(g.expires).toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" })) : " · бессрочно"}`,
  );
  if (item.saved) sources.push("Сохранено");
  for (const course of item.courses)
    sources.push(
      `<a href="/courses/${course.id}/lessons/${item.id}">Курс «${h(course.title)}»</a>`,
    );
  if (!item.courses.length && item.course)
    sources.push("Курс «" + h(item.course) + "»");
  if (item.open) sources.push("Открытый материал");
  return `<article class="knowledge-card"><h3>${item.route ? `<a href="${h(item.route)}">${h(item.title)}</a>` : h(item.title)}</h3><p>${sources.join("<br>")}</p>${item.repeat ? `<a href="${h(item.repeat)}">Получить снова в боте</a>` : ""}${item.route || item.saved ? bookmarkButton(item.id, item.saved) : ""}</article>`;
}
function fileSource(source?: string | null) {
  return source ? "Получено в боте · " + h(source) : "Получено в боте";
}
export function recentKnowledge(data: unknown) {
  const parsed = recentKnowledgeView.safeParse(data);
  if (!parsed.success)
    return '<p role="status">Недавние материалы временно недоступны. <a href="/courses/library#materials">Открыть знания</a></p>';
  const { cards } = parsed.data;
  return cards.length
    ? `<section class="panel"><h2>Недавние материалы</h2>${cards.map((item) => ("file" in item ? `<article class="knowledge-card"><h3><a href="/courses/library#file-${item.id}">${h(item.title)}</a></h3><p>${fileSource(item.source)}</p></article>` : card(item))).join("")}</section><script type="module" src="/knowledge.js"></script>`
    : "";
}
export function knowledgeList(
  data: unknown,
  params: URLSearchParams,
  files: {
    title: string;
    content: string;
    id?: string | undefined;
    source?: string | null | undefined;
  }[],
  history: { id: string; route: NonNullable<KnowledgeCard["route"]> }[],
) {
  const view = knowledgeView.safeParse(data);
  if (!view.success) return knowledgeUnavailable;
  const { cards } = view.data;
  const routes = new Map(history.map((item) => [item.id, item.route]));
  const publications = cards.map((item) => {
    const route = routes.get(item.id);
    return card({
      ...item,
      route:
        item.route && route?.startsWith(item.route + "#video-")
          ? route
          : item.route,
    });
  });
  const legacy = files.map(
    (f) =>
      `<article class="knowledge-card"${f.id ? ` id="file-${h(f.id)}"` : ""}><details><summary>${h(f.title)}</summary><pre>${h(f.content)}</pre></details><p>${fileSource(f.source)}</p><a download="material.txt" href="data:text/plain;charset=utf-8;base64,${Buffer.from(f.content).toString("base64")}">Скачать файл «${h(f.title)}»</a></article>`,
  );
  const count = cards.length + files.length;
  const filter = params.get("filter") ?? "";
  const q = params.get("q") ?? "";
  const tabs = [
    ["", "Все"],
    ["received", "Полученные"],
    ["saved", "Сохранённые"],
  ]
    .map(([value, label]) => {
      const url = new URLSearchParams();
      if (value) url.set("filter", value);
      if (q) url.set("q", q);
      return `<a href="/courses/library?${h(url.toString())}#materials" ${value === filter ? 'aria-current="page"' : ""}>${label}</a>`;
    })
    .join(" ");
  return `<section id="materials"><form class="knowledge-search" action="/courses/library#materials" method="get" role="search"><input type="search" name="q" aria-label="Поиск по знаниям" value="${h(q)}" placeholder="Найти в знаниях"><input type="hidden" name="filter" value="${h(filter)}"><button aria-label="Найти"><svg aria-hidden="true" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/></svg></button></form><nav class="knowledge-filters" aria-label="Фильтры знаний">${tabs}</nav><p class="knowledge-count">Материалов · ${count}</p><div class="knowledge-grid">${[...publications, ...legacy].join("") || (q ? "<p>Ничего не найдено. Попробуй другое название.</p>" : "<p>Здесь пока нет материалов.</p>")}</div><p role="status" data-bookmark-status></p></section><script type="module" src="/knowledge.js"></script>`;
}
