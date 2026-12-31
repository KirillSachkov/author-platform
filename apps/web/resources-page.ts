import { collectionCard } from "./knowledge-page.js";
import { introPart } from "./club-library-view.js";
import { collectionArt } from "../../packages/contracts/club-guides.js";
import { catalogueQuery, legacyRepository } from "./resource-links.js";
import {
  libraryCatalogue,
  type LibraryTarget,
} from "../../packages/contracts/club-library.js";
import { resourceTile, type Tile } from "./resource-tile.js";
import {
  resourceTypes,
  resourceTopics,
  resourceFeed,
  type PublishedResource,
} from "../../packages/contracts/resources.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import { cabinetPage, isMember } from "./cabinet-shell.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { libraryControls } from "./library-tools.js";

const route = "/courses/resources";
export function catalogueSearch(params: URLSearchParams) {
  const query = params.get("q")?.trim().slice(0, 160);
  return query ? JSON.stringify({ query }) : undefined;
}
type Listing = Tile &
  Pick<PublishedResource, "url" | "tip" | "overview"> & {
    topics: string[];
    href: string;
    keywords?: string;
    bookmarkOnly?: boolean;
    groups: string[];
  };
type Catalogue = ReturnType<typeof libraryCatalogue.parse>;
function libraryCards({ bundles, bookmarks }: Catalogue): Listing[] {
  return bundles.flatMap((b) => {
    const about = [b.id, b.version, b.title, b.purpose];
    const intro = introPart(b);
    return [b, ...b.components].map((item) => {
      const part = "components" in item ? undefined : item;
      const target: LibraryTarget = part
        ? { id: b.id, version: b.version, componentId: part.id }
        : { id: b.id, version: b.version, whole: true };
      return {
        id: b.id,
        tags: part?.tags,
        type: part ? ("Компонент" as const) : ("Набор" as const),
        title: item.title,
        bookmarkOnly:
          !!part && (part === intro || part.id === b.guideComponentId),
        description: item.purpose,
        topics: [],
        groups: part
          ? part.tags?.length
            ? part.tags.map((tag) => category[tag])
            : ["tools"]
          : ["sets"],
        target,
        href: "/club-library/set/" + b.id + (part ? "/" + part.id : ""),
        saved: bookmarks.some(
          (m) =>
            m.id === b.id &&
            ("componentId" in m ? m.componentId === part?.id : !part),
        ),
        overview: (part ?? intro)?.overview,
        keywords: [
          ...about,
          ...(part
            ? [part.id, part.version, ...(part.matched ?? [])]
            : [intro?.title, intro?.purpose, ...(intro?.matched ?? [])]),
        ].join(" "),
      };
    });
  });
}
const types = [...resourceTypes, "Набор", "Компонент"];
const category = {
  skill: "skills",
  pipeline: "pipelines",
  tool: "tools",
  template: "templates",
  bundle: "sets",
};
const groups: [string, string][] = [
  ["", "Все"],
  ["skills", "Скиллы"],
  ["pipelines", "Пайплайны"],
  ["tools", "Инструменты"],
  ["templates", "Шаблоны"],
  ["sets", "Наборы"],
];
function ordinaryGroups(r: PublishedResource) {
  const result = new Set<string>();
  if (r.type === "Скиллы") result.add("skills");
  if (r.type === "Шаблон" || r.example) result.add("templates");
  if (
    ["CLI", "MCP", "Приложение", "Библиотека", "Сайт", "Репозиторий"].includes(
      r.type,
    ) ||
    r.topics.includes("Инструменты автора")
  )
    result.add("tools");
  return [...result];
}
function collectionShelf(
  catalogue: Catalogue | undefined,
  query: string,
  expanded: boolean,
) {
  const items =
    catalogue?.bundles.flatMap((b) =>
      (b.collections ?? []).map((item) => ({ b, item })),
    ) ?? [];
  if (!items.length) return "";
  const cards = items.map(({ b, item }, i) => {
    const cover = collectionArt.options[i % collectionArt.options.length]!;
    const href = `/club-library/collection/${b.id}/${b.version}/${item.id}${query}`;
    return `<div class="kc-item">${collectionCard({ ...item, cover }, href)}</div>`;
  });
  return `<section class="kf-sets rs-collections">
 <header><h2 class="h2">Подборки</h2><button class="link" hidden type="button" aria-expanded="${expanded}" aria-controls="rs-sets"><span>Все подборки (${items.length})</span>${icon("down", 16)}</button></header>
 <div id="rs-sets">${cards.join("")}</div></section>`;
}
function selectedGroups(params: URLSearchParams) {
  return (params.get("group") ?? "")
    .split(",")
    .filter((key) => key && groups.some(([id]) => id === key));
}
function filters(params: URLSearchParams, title: string) {
  const { select, row, value, group } = libraryControls(params);
  return `<form class="kf" role="search">
  <div class="rs-search"><h1 class="h1">${title}</h1><label class="kf-search">${icon("search", 18)}<input type="search" name="q" placeholder="Найти ресурс" aria-label="Поиск ресурсов" value="${h(value("q"))}"></label>
  <button type="button" data-more aria-expanded="false" aria-controls="rs-more" aria-label="Фильтры">${icon("filter", 17)}<span data-total hidden></span></button></div>
  <div class="rs-groups"><input data-multiple type="hidden" name="group" value="${selectedGroups(params).join(",")}">${group("group", "Вид ресурса", groups)}<button type="button" data-clear hidden>Сбросить</button></div>
  <div class="kf-extra" id="rs-more" hidden>
  <div class="kf-row"><span>Тип</span><div class="rs-pickers">${select("type", "Тип ресурса", [["", "Все типы"], ...types.map((t): [string, string] => [t, t])])}
  ${select("order", "Сортировка", [
    ["", "Сначала новые"],
    ["title", "По названию"],
    ["topic", "По темам"],
    ["type", "По типу"],
  ])}</div></div>
  ${row("topic", "Темы", [["", "Все темы"], ...resourceTopics.map((t): [string, string] => [t, t])]).replaceAll('data-key="topic"', 'data-toggle data-key="topic"')}
  ${row("source", "Источник", [
    ["", "Все"],
    ["repo", "Репозитории"],
    ["other", "Другие источники"],
  ])}
  ${row("tips", "Советы", [
    ["", "Все"],
    ["yes", "С советами Кирилла"],
  ])}</div>
  <div class="kf-applied" hidden></div><output class="visually-hidden" aria-live="polite"></output></form>`;
}
export function resourcesPage(
  cabinet: Cabinet,
  params: URLSearchParams,
  raw: unknown,
  library: unknown,
) {
  const catalogue = library ? libraryCatalogue.parse(library) : undefined;
  const resources: Listing[] = [
    ...resourceFeed.parse(raw).resources.map((r) => ({
      ...r,
      groups: ordinaryGroups(r),
      href: route + "/" + r.id,
    })),
    ...(catalogue ? libraryCards(catalogue) : []),
  ];
  const saved = params.get("filter") === "saved";
  const get = (k: string) => params.get(k) ?? "";
  const topic = get("topic"),
    type = get("type"),
    order = get("order");
  const terms = get("q").toLowerCase().trim().split(/\s+/);
  const query = catalogueQuery(params);
  const selected = selectedGroups(params);
  const rows = resources.filter(
    (r) =>
      (saved ? r.saved : !r.bookmarkOnly) &&
      (!selected.length || selected.some((key) => r.groups.includes(key))) &&
      (!types.some((t) => t === type) || r.type === type) &&
      (!resourceTopics.some((t) => t === topic && t) ||
        r.topics.some((t) => t === topic)) &&
      (get("tips") !== "yes" || r.tip) &&
      (get("source") !== "repo" ||
        r.overview?.repository ||
        legacyRepository(r)) &&
      (get("source") !== "other" ||
        !(r.overview?.repository || legacyRepository(r))) &&
      terms.every((word) =>
        [
          r.title,
          r.url,
          r.description,
          r.tip,
          r.type,
          ...r.topics,
          r.keywords,
          r.overview?.summary,
          r.overview?.website,
          r.overview?.repository,
        ]
          .join(" ")
          .toLowerCase()
          .includes(word),
      ),
  );
  if (order === "type" || order === "title" || order === "topic") {
    const key = (r: Listing) =>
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
  const results = `<section class="rs-grid" id="materials" data-count="${n} ресурс${suffix}">${rows.map((r) => resourceTile(r, r.href + query)).join("") || (resources.length ? `<div><p>${empty}</p><a class="link" href="${saved && resources.some((r) => r.saved) ? route + "?filter=saved" : route}">${saved && !resources.some((r) => r.saved) ? "Все ресурсы" : "Сбросить фильтры"}</a></div>` : `<p>${empty}</p>`)}</section>`;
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
        count: String(resources.filter((r) => !r.bookmarkOnly).length),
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
        ? [
            {
              label: "Подключение MCP",
              route: "/club-library/mcp",
              icon: "book",
            },
          ]
        : []),
    ],
    body: `<div class="page kp rs-page">${cabinet.author ? '<div class="rs-row"><a class="link" href="/author/resources">Управлять ресурсами</a></div>' : ""}${saved ? "" : collectionShelf(catalogue, query, get("expanded") === "1")}${resources.length ? `<div class="kf-layout">${filters(params, title)}${results}</div>` : `<h1 class="h1">${title}</h1>${results}`}</div>`,
  });
}
