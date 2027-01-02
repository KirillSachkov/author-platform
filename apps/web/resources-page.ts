import { collectionArt } from "../../packages/contracts/club-guides.js";
import { libraryCatalogue } from "../../packages/contracts/club-library.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import {
  resourceFeed,
  resourceTypes,
  resourceTopics,
} from "../../packages/contracts/resources.js";
import { cabinetPage } from "./cabinet-shell.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { collectionCard } from "./knowledge-page.js";
import { toolGrid } from "./tool-card.js";
import {
  findTools,
  kindNames,
  listed,
  sectionTools,
  toolsMenu,
  toolsRoute,
  type Catalogue,
  type Kind,
  type Listed,
  type Section,
  type Tool,
} from "./tools.js";

// The addresses of the former filters open the same things.
const formerGroups: Record<string, Listed> = {
  skills: "skill",
  pipelines: "pipeline",
  tools: "program",
  templates: "file",
};
function chosenKind(params: URLSearchParams) {
  const kind = params.get("kind");
  const group = params.get("group");
  return (
    listed.find((k) => k === kind) ??
    (group && Object.hasOwn(formerGroups, group)
      ? formerGroups[group]
      : undefined)
  );
}
const nothing = (text: string, link = "") =>
  `<div class="tl-none"><p>${text}</p>${link}</div>`;
const groupTitle = (title: string, link = "") =>
  `<div class="tl-sh"><h2 class="tl-h2">${h(title)}</h2>${link}</div>`;
/** What a word of the menu means, for a person who meets it for the first time. */
const about = (kind: Kind) =>
  kindNames[kind].about
    ? `<p class="tl-about">${kindNames[kind].about}</p>`
    : "";

/** Skills stand by what they are for, in the order of the edition. */
function byGroup(tools: Tool[]) {
  const groups = new Map<string, Tool[]>();
  for (const tool of tools) {
    const key = tool.group ?? "";
    groups.set(key, [...(groups.get(key) ?? []), tool]);
  }
  if (groups.size < 2) return toolGrid(tools);
  return [...groups]
    .map(
      ([title, items]) =>
        groupTitle(title || kindNames.other.many) + toolGrid(items),
    )
    .join("");
}
// A catalogue selection is local to one edition and kind. An edition
// without such a selection keeps all its cards in their original order.
function highlights(all: Tool[], catalogue: Catalogue | undefined) {
  const groups = new Map<string, Map<string, Tool>>();
  for (const tool of all) {
    if (!tool.entry || !tool.target) continue;
    const group = groups.get(tool.target.id) ?? new Map<string, Tool>();
    group.set(tool.entry.id, tool);
    groups.set(tool.target.id, group);
  }
  let curated = false;
  const picked =
    catalogue?.bundles.flatMap((bundle) => {
      const group = groups.get(bundle.id);
      if (!group) return [];
      const selected = bundle.showcase?.featured?.catalogue?.flatMap(
        (id) => group.get(id) ?? [],
      );
      if (!selected?.length) return [...group.values()];
      curated = true;
      return selected;
    }) ?? [];
  if (!curated) return all;
  // These files have no showcase of their own and cannot be featured there.
  return picked.concat(all.filter((t) => t.kind === "file" && !t.entry));
}
function overview(
  { shelves: tools }: Section,
  catalogue: Catalogue | undefined,
) {
  const top = tools
    .filter((t) => t.kind === "system")
    .map(
      (system) =>
        `<a class="tl-sys" href="${h(system.href)}" data-tool>${system.icon(46)}<span><b>${h(system.title)}</b><small>${h(system.summary)}</small></span>${icon("arrowsmall", 20)}</a>`,
    )
    .join("");
  const kinds = [...listed, "other" as const].map((kind) => {
    const all = tools.filter((t) => t.kind === kind);
    if (!all.length) return "";
    const shown = highlights(all, catalogue);
    const link =
      shown.length < all.length
        ? `<a class="link" href="${toolsRoute}?kind=${kind}">Все ${all.length} ${icon("arrowsmall", 16)}</a>`
        : "";
    return (
      groupTitle(kindNames[kind].many, link) +
      about(kind) +
      toolGrid(shown, { kinds: kind === "other" })
    );
  });
  return top + kinds.join("");
}

/** Editions of the first format keep their collections until a new one comes. */
function collectionShelf(catalogue: Catalogue | undefined, expanded: boolean) {
  const items =
    catalogue?.bundles.flatMap((b) =>
      b.showcase ? [] : (b.collections ?? []).map((item) => ({ b, item })),
    ) ?? [];
  if (!items.length) return "";
  const cards = items.map(({ b, item }, i) => {
    const cover = collectionArt.options[i % collectionArt.options.length]!;
    const href = `/club-library/collection/${b.id}/${b.version}/${item.id}`;
    return `<div class="kc-item">${collectionCard({ ...item, cover }, href)}</div>`;
  });
  return `<section class="kf-sets rs-collections">
 <header><h2 class="h2">Подборки</h2><button class="link" hidden type="button" aria-expanded="${expanded}" aria-controls="rs-sets"><span>Все подборки (${items.length})</span>${icon("down", 16)}</button></header>
 <div id="rs-sets">${cards.join("")}</div></section>`;
}

function results(
  section: Section,
  catalogue: Catalogue | undefined,
  params: URLSearchParams,
) {
  const query = (params.get("q") ?? "").trim().slice(0, 160);
  const saved = params.get("filter") === "saved";
  const kind = chosenKind(params);
  const all = `<a class="link" href="${toolsRoute}">Все инструменты</a>`;
  const source = params.get("source");
  const groups = (params.get("group") ?? "")
    .split(",")
    .filter((g) => Object.hasOwn(formerGroups, g) || g === "sets");
  const type = [...resourceTypes, "Компонент", "Набор"].find(
    (t) => t === params.get("type"),
  );
  const topic = resourceTopics.find((t) => t === params.get("topic"));
  const tips = params.get("tips") === "yes";
  const order = params.get("order");
  if (
    groups.length ||
    source === "repo" ||
    source === "other" ||
    type ||
    topic ||
    tips ||
    order
  ) {
    const filtered = (saved ? section.saved : section.tools).filter((t) => {
      const old = t.legacy;
      const category = t.kind === "system" ? "Набор" : "Компонент";
      return (
        (!groups.length ||
          groups.some((g) =>
            old
              ? old.groups.includes(g)
              : g === "sets"
                ? t.kind === "system"
                : formerGroups[g] === t.kind,
          )) &&
        (!type || (old?.type ?? category) === type) &&
        (!topic || old?.topics.includes(topic)) &&
        (!tips || old?.tip) &&
        (source !== "repo" || t.repository) &&
        (source !== "other" || !t.repository)
      );
    });
    const found = query ? findTools(filtered, query) : filtered;
    const key = (t: Tool) =>
      order === "title"
        ? t.title
        : order === "type"
          ? (t.legacy?.type ?? t.label)
          : (t.legacy?.topics[0] ?? "");
    if (order === "title" || order === "type" || order === "topic")
      found.sort((a, b) => key(a).localeCompare(key(b), "ru"));
    return found.length
      ? toolGrid(found, { kinds: true })
      : nothing("Ничего не нашлось", all);
  }
  if (query) {
    const found = findTools(saved ? section.saved : section.tools, query);
    return found.length
      ? toolGrid(found, { kinds: true })
      : nothing("Ничего не нашлось", all);
  }
  if (saved)
    return section.saved.length
      ? toolGrid(section.saved, { kinds: true })
      : nothing("Здесь появится то, что ты сохранишь", all);
  if (kind) {
    const shelf = section.shelves.filter((t) => t.kind === kind);
    // Keep old file-list URLs usable even when the last standalone file is gone.
    const tools =
      kind === "file" && !shelf.length
        ? section.tools.filter((t) => t.kind === kind)
        : shelf;
    if (!tools.length) return nothing("Здесь пока пусто", all);
    return about(kind) + (kind === "skill" ? byGroup(tools) : toolGrid(tools));
  }
  if (!section.tools.length) return nothing("Здесь появятся инструменты");
  return (
    collectionShelf(catalogue, params.get("expanded") === "1") +
    overview(section, catalogue)
  );
}

export function resourcesPage(
  cabinet: Cabinet,
  params: URLSearchParams,
  raw: unknown,
  library: unknown,
) {
  const catalogue = library ? libraryCatalogue.parse(library) : undefined;
  const section = sectionTools(catalogue, resourceFeed.parse(raw).resources);
  const list = `<div id="tools" data-tool-list aria-live="polite">${results(section, catalogue, params)}</div>`;
  if (params.get("fragment") === "results") return list;
  const saved = params.get("filter") === "saved";
  const kind = chosenKind(params);
  const title = saved
    ? "Закладки"
    : kind
      ? kindNames[kind].many
      : "Инструменты";
  const place = [
    "filter",
    "kind",
    "group",
    "type",
    "topic",
    "tips",
    "source",
    "order",
  ]
    .map((name) => {
      const value = params.get(name);
      return value
        ? `<input type="hidden" name="${name}" value="${h(value)}">`
        : "";
    })
    .join("");
  return cabinetPage({
    title,
    cabinet,
    section: "resources",
    scripts: ["/resources.js"],
    menu: toolsMenu(cabinet, section, saved ? "saved" : (kind ?? "all")),
    body: `<div class="page kp rs-page tl"><div class="rs-search"><h1 class="h1">${title}</h1>${section.tools.length ? `<form class="kf-search" role="search" action="${toolsRoute}" data-tool-search>${place}<label>${icon("search", 18)}<input type="search" name="q" maxlength="160" placeholder="Найти" aria-label="Поиск инструментов" value="${h(params.get("q") ?? "")}"></label></form>` : ""}</div>${cabinet.author ? '<div class="rs-row"><a class="link" href="/author/resources">Управлять инструментами</a></div>' : ""}${list}</div>`,
  });
}
