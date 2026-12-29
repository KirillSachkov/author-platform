import {
  agentText,
  resourceTypes,
  resourceTopics,
  resourceFeed,
  type ResourceCard,
} from "../../packages/contracts/resources.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import { cabinetPage, hero } from "./cabinet-shell.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { libraryControls } from "./library-tools.js";

const route = "/courses/resources";
const symbols: Record<ResourceCard["type"], string> = {
  CLI: "M5 6l6 6-6 6m8 0h6",
  MCP: "M2 5h20v14H2zM2 10h20M6 7.5h.1M9 7.5h.1M11 13l6 2-3 1-1 3z",
  Приложение: "M7 6l-6 6 6 6M17 6l6 6-6 6M14 4l-4 16",
  Библиотека: "M4 20L20 4M12 20l8-8",
  Скиллы: "M12 2L2 7v10l10 5 10-5V7zM2 7l10 5 10-5M12 12v10",
  Видео: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M10 8l6 4-6 4z",
  Книга: "M12 6Q8 3 2 5v15q6-2 10 1 4-3 10-1V5q-6-2-10 1v15",
  Сайт: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18",
  Репозиторий: "M3 5h7l3 3h8v12H3z",
  Шаблон: "M4 3h16v18H4zM4 9h16M10 9v12",
};
function line(d: string, size = 18) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
}
const copy = line("M9 9h12v12H9zM15 5V3H3v12h2", 16);
function repository({ url, type }: ResourceCard) {
  if (type === "Репозиторий") return true;
  return /(^|\.)(github\.com|gitlab\.com|bitbucket\.org|codeberg\.org)$/i.test(
    new URL(url).hostname,
  );
}
function card(r: ResourceCard, topic: string) {
  const url = h(r.url),
    name = h(r.title);
  const link = `href="${url}" target="_blank" rel="noopener noreferrer"`;
  const glyph = `<span class="rs-icon tone-${resourceTypes.indexOf(r.type) % 6}">${line(symbols[r.type], 21)}</span>`;
  const mark = `<button type="button" class="rs-mark" data-rs="save" aria-pressed="${r.saved}" aria-label="${r.saved ? "Убрать из закладок" : "В закладки"} · ${name}">${icon("mark", 18)}</button>`;
  const meta = r.topics.includes("Инструменты автора")
    ? "<em>От автора</em>"
    : (r.topics.find((t) => t === topic) ?? r.topics[0]);
  const tip = r.tip
    ? `<button class="rs-help" data-rs="tip" aria-label="Совет Кирилла · ${name}" aria-expanded="false" aria-controls="tip-${r.id}">${line("M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 7v6m0 4h.01", 19)}</button>
<div popover="auto" id="tip-${r.id}" class="rs-tip"><div><b>Совет Кирилла</b><button popovertarget="tip-${r.id}" popovertargetaction="hide" aria-label="Закрыть совет">${icon("cross", 16)}</button></div><p>${h(r.tip)}</p></div>`
    : "";
  return `<article class="rs-card" data-resource="${r.id}" data-url="${url}">
<div class="rs-head">${glyph}<div><h3><a ${link}>${name}</a></h3><small>${r.type} · ${meta}</small></div>${mark}</div>
<p>${h(r.description)}</p><footer><div class="rs-copy"><button data-rs="copy" aria-label="Скопировать для агента · ${name}">${copy}Для агента</button><button data-rs="preview" aria-label="Посмотреть текст для агента · ${name}" aria-haspopup="dialog">${icon("down", 15)}</button></div>${tip}</footer>
<dialog class="rs-dialog" aria-label="Ресурс · ${name}"><div class="rs-inner">
<div class="rs-row"><b>Ресурс</b><button data-rs="close" aria-label="Закрыть">${icon("cross", 20)}</button></div>
<div class="rs-head">${glyph}<div><h3><a ${link}>${name} ↗</a></h3><small>${h(r.url.slice(8))}</small></div>${mark}</div>
<p>${h(r.description)}</p><div class="rs-row"><h3>Текст для агента</h3><button data-rs="link">${icon("clip", 16)} Только ссылку</button></div>
<div class="rs-text" tabindex="0">${h(agentText(r))}</div>
<button data-rs="copy">${copy}Скопировать для агента</button><a ${link}>${new URL(r.url).hostname === "github.com" ? "Открыть на GitHub" : "Открыть источник"} ↗</a>
<div role="status"></div></div></dialog></article>`;
}
const topics = ["", ...resourceTopics];
const topicIcons = [
  "grid",
  "person",
  "theme",
  "chat",
  "template",
  "check",
  "files",
  "book",
];
function filters(params: URLSearchParams) {
  const { select, row, field, value } = libraryControls(params);
  return `<form class="kf" role="search"><div class="kf-line"><label class="kf-search">${icon("search", 19)}<input type="search" name="q" placeholder="Поиск" aria-label="Поиск ресурсов" value="${h(value("q"))}"></label>
${select("type", "Тип ресурса", [["", "Все типы"], ...resourceTypes.map((t): [string, string] => [t, t])])}
<button type="button" data-more aria-expanded="false" aria-controls="rs-more" aria-label="Фильтры">${icon("filter", 17)}<span>Фильтры</span><span data-total hidden></span></button></div>
<div class="kf-group rs-topics" role="group" aria-label="Темы">${field(
    "topic",
    topics.map((t) => [t, t]),
  )}${topics.map((t, i) => `<button type="button" data-toggle data-key="topic" value="${t}">${icon(topicIcons[i] ?? "book", 16)}${t || "Все темы"}</button>`).join("")}</div>
<div class="kf-extra" id="rs-more" hidden>${row("source", "Источник", [
    ["", "Все"],
    ["repo", "Репозитории"],
    ["other", "Другие ссылки"],
  ])}${row("tips", "Советы", [
    ["", "Все"],
    ["yes", "С советами Кирилла"],
  ])}</div>
<div class="kf-applied" hidden></div><div class="kf-bottom"><output aria-live="polite"></output><button type="button" data-clear hidden>Сбросить</button>${select(
    "order",
    "Сортировка",
    [
      ["", "Сначала новые"],
      ["title", "По названию"],
      ["topic", "По темам"],
      ["type", "По типу"],
    ],
  )}</div></form>`;
}
export function resourcesPage(
  cabinet: Cabinet,
  params: URLSearchParams,
  raw: unknown,
) {
  const { resources } = resourceFeed.parse(raw);
  const saved = params.get("filter") === "saved";
  const get = (k: string) => params.get(k) ?? "";
  const topic = get("topic"),
    type = get("type"),
    order = get("order");
  const terms = get("q").toLowerCase().trim().split(/\s+/);
  const rows = resources.filter(
    (r) =>
      (!saved || r.saved) &&
      (!resourceTypes.some((t) => t === type) || r.type === type) &&
      (!topics.some((t) => t === topic && t) ||
        r.topics.some((t) => t === topic)) &&
      (get("tips") !== "yes" || r.tip) &&
      (get("source") !== "repo" || repository(r)) &&
      (get("source") !== "other" || !repository(r)) &&
      terms.every((word) =>
        [r.title, r.url, r.description, r.tip, r.type, ...r.topics]
          .join(" ")
          .toLowerCase()
          .includes(word),
      ),
  );
  if (order === "type" || order === "title" || order === "topic") {
    const key = (r: ResourceCard) =>
      order === "topic" ? (r.topics[0] ?? "") : r[order];
    rows.sort((a, b) => key(a).localeCompare(key(b), "ru"));
  }
  const n = rows.length;
  const suffix =
    n % 100 >= 11 && n % 100 <= 14
      ? "ов"
      : n % 10 === 1
        ? ""
        : n % 10 >= 2 && n % 10 <= 4
          ? "а"
          : "ов";
  const empty = !resources.length
    ? "Здесь появятся ресурсы: шаблоны, файлы и ссылки."
    : saved && !resources.some((r) => r.saved)
      ? "В закладках пока пусто"
      : "Нет ресурсов с такими фильтрами";
  const results = `<section class="rs-grid" id="materials" data-count="${n} ресурс${suffix}">${rows.map((r) => card(r, topic)).join("") || (resources.length ? `<div><p>${empty}</p><a class="link" href="${saved && resources.some((r) => r.saved) ? route + "?filter=saved" : route}">${saved && !resources.some((r) => r.saved) ? "Все ресурсы" : "Сбросить фильтры"}</a></div>` : `<p>${empty}</p>`)}</section>`;
  if (get("fragment") === "results") return results;
  const title = saved ? "Закладки" : "Ресурсы";
  return cabinetPage({
    title,
    cabinet,
    section: "resources",
    scripts: ["/resources.js"],
    menu: [
      {
        label: "Все ресурсы",
        route,
        on: !saved,
        count: String(resources.length),
        icon: "template",
      },
      {
        label: "Закладки",
        route: route + "?filter=saved",
        on: saved,
        count: String(resources.filter((r) => r.saved).length),
        icon: "mark",
      },
    ],
    body: `<div class="page kp rs-page">${hero(title, cabinet, "navigation")}${cabinet.author ? '<div class="rs-row"><a class="link" href="/author/resources">Управлять ресурсами</a></div>' : ""}${resources.length ? `<div class="kf-layout">${filters(params)}${results}</div>` : results}</div>`,
  });
}
