import { escapeHtml as h } from "./html.js";
import {
  knowledgeView,
  type KnowledgeCard,
} from "../../packages/contracts/learning.js";
export function bookmarkButton(id: string, saved: boolean) {
  return `<button type="button" data-bookmark="${id}" aria-pressed="${saved}">${saved ? "Убрать из сохранённых" : "Сохранить"}</button>`;
}
function card(item: KnowledgeCard) {
  const sources = item.received.map(
    (g) =>
      `${g.source === "Личная выдача" ? g.source : "Получено в боте · " + h(g.source)}${g.expires ? " · " + (g.active ? "до " : "срок истёк ") + h(new Date(g.expires).toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" })) : " · бессрочно"}`,
  );
  if (item.saved) sources.push("Сохранено");
  if (item.course) sources.push("Курс «" + h(item.course) + "»");
  if (item.open) sources.push("Открытый материал");
  return `<article class="knowledge-card"><h3>${item.route ? `<a href="${h(item.route)}">${h(item.title)}</a>` : h(item.title)}</h3><p>${sources.join("<br>")}</p>${item.repeat ? `<a href="${h(item.repeat)}">Получить снова в боте</a>` : ""}${item.route || item.saved ? bookmarkButton(item.id, item.saved) : ""}</article>`;
}
export function recentKnowledge(data: unknown) {
  const parsed = knowledgeView.safeParse(data);
  if (!parsed.success)
    return '<p role="status">Недавние материалы временно недоступны. <a href="/courses/library#materials">Открыть знания</a></p>';
  const { cards } = parsed.data;
  return cards.length
    ? `<section class="panel"><h2>Недавние материалы</h2>${cards.map(card).join("")}</section><script type="module" src="/knowledge.js"></script>`
    : "";
}
export function knowledgeList(data: unknown, params: URLSearchParams) {
  const { cards } = knowledgeView.parse(data);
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
  return `<section id="materials"><form action="/courses/library#materials" method="get" role="search"><label>Поиск по знаниям<input type="search" name="q" value="${h(q)}" placeholder="Найти в знаниях"></label><input type="hidden" name="filter" value="${h(filter)}"><button>Найти</button></form><nav class="knowledge-filters" aria-label="Фильтры знаний">${tabs}</nav><div class="knowledge-grid">${cards.map(card).join("") || (q ? "<p>Ничего не найдено. Попробуй другое название.</p>" : "<p>Здесь пока нет материалов.</p>")}</div><p role="status" data-bookmark-status></p></section><script type="module" src="/knowledge.js"></script>`;
}
