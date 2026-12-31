import { resourceTile } from "./resource-tile.js";
import {
  resourceTypes,
  resourceTopics,
  resourceFeed,
  type ResourceCard,
} from "../../packages/contracts/resources.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import { cabinetPage, hero, isMember } from "./cabinet-shell.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { libraryControls } from "./library-tools.js";

const route = "/courses/resources";
function repository({ url, type }: ResourceCard) {
  if (!url) return false;
  if (type === "Репозиторий") return true;
  return /(^|\.)(github\.com|gitlab\.com|bitbucket\.org|codeberg\.org)$/i.test(
    new URL(url).hostname,
  );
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
    ["other", "Другие источники"],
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
  const results = `<section class="rs-grid" id="materials" data-count="${n} ресурс${suffix}">${rows.map((r) => resourceTile(r, r.id, topic)).join("") || (resources.length ? `<div><p>${empty}</p><a class="link" href="${saved && resources.some((r) => r.saved) ? route + "?filter=saved" : route}">${saved && !resources.some((r) => r.saved) ? "Все ресурсы" : "Сбросить фильтры"}</a></div>` : `<p>${empty}</p>`)}</section>`;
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
      ...(isMember(cabinet)
        ? [{ label: "Библиотека клуба", route: "/club-library", icon: "book" }]
        : []),
    ],
    body: `<div class="page kp rs-page">${hero(title, cabinet, "navigation")}${cabinet.author ? '<div class="rs-row"><a class="link" href="/author/resources">Управлять ресурсами</a></div>' : ""}${resources.length ? `<div class="kf-layout">${filters(params)}${results}</div>` : results}</div>`,
  });
}
