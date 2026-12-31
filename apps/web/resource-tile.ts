import type {
  ClubBundle,
  LibraryTarget,
} from "../../packages/contracts/club-library.js";
import { agentGuidance } from "../../packages/contracts/agent-guidance.js";
import { withoutPersonalLinks } from "./delivery-text.js";
import {
  resourceInfo,
  type PublishedResource,
  type ResourceCard,
} from "../../packages/contracts/resources.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
export type Tile = Pick<PublishedResource, "title" | "id" | "description"> & {
  type: ResourceCard["type"] | "Набор" | "Компонент";
  tags?: ClubBundle["components"][number]["tags"];
  saved?: boolean;
  target?: LibraryTarget;
};
const labels = {
  skill: "Скилл",
  pipeline: "Пайплайн",
  tool: "Инструмент",
  template: "Шаблон",
  bundle: "Набор",
} as const;
export function resourceKind(tags: Tile["tags"], fallback: Tile["type"]) {
  return tags?.map((tag) => labels[tag]).join(" · ") || fallback;
}
const symbols: Record<
  Tile["type"] | (typeof labels)[keyof typeof labels],
  string
> = {
  Скилл: "M10 4Q11 12 19 13Q11 14 10 22Q9 14 1 13Q9 12 10 4ZM19 2v6m-3-3h6",
  Пайплайн: "M3 3h6v6H3zM15 15h6v6h-6zM9 6h6q3 0 3 3v6m-3-3 3 3 3-3",
  Инструмент:
    "M21 5a6 6 0 0 1-7.5 8L6 20.5a2.1 2.1 0 0 1-3-3L10.5 10A6 6 0 0 1 18 2.5L14 6.5 17 9.5z",
  Набор: "M2 8l10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5",
  Компонент: "M12 2L2 7v10l10 5 10-5V7zM2 7l10 5 10-5M12 12v10",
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
export function bookmark(title: string, saved?: boolean) {
  return saved === undefined
    ? ""
    : `<button type="button" class="rs-mark" data-rs="save" aria-pressed="${saved}" aria-label="${saved ? "Убрать из закладок" : "В закладки"} · ${h(title)}">${icon("mark", 18)}</button>`;
}

export function resourceTile(r: Tile, href: string, note = "") {
  const kind = r.tags?.[0] ? labels[r.tags[0]] : r.type;
  const tone = {
    Скилл: 5,
    Пайплайн: 1,
    Инструмент: 4,
    Набор: 0,
    Компонент: 3,
    Шаблон: 2,
    CLI: 1,
    MCP: 4,
    Приложение: 0,
    Библиотека: 1,
    Скиллы: 5,
    Видео: 5,
    Книга: 1,
    Сайт: 4,
    Репозиторий: 3,
  }[kind];
  return `<article class="rs-card" data-resource="${r.id}" ${r.target ? `data-target="${h(JSON.stringify(r.target))}"` : ""}>
<div class="rs-head"><span class="rs-icon tone-${tone}">${line(symbols[kind], 21)}</span>
<div><h3><a href="${h(href)}">${h(r.title)}</a></h3><small>${resourceKind(r.tags, r.type)}</small></div>${bookmark(r.title, r.saved)}</div>
${note ? `<p class="rs-note">${h(note)}</p>` : ""}<p>${h(r.description)}</p></article>`;
}

export function resourceBundle(
  placements: { resource: PublishedResource; note: string }[],
) {
  if (placements.length < 2) return "";
  const text = [
    agentGuidance,
    "Справочные материалы",
    ...placements.map(({ resource, note }, index) =>
      [
        `## ${index + 1}. ${resource.title} · ${resource.type}`,
        "Когда применять – " + note,
        resourceInfo(resource),
      ].join("\n\n"),
    ),
  ].join("\n\n");
  return `<section class="rs-bundle"><button type="button" class="btn btn-acc" data-copy-resources>Всё для агента</button><small>Пояснения и инструкции ко всем ресурсам материала</small><textarea hidden readonly rows="10" aria-label="Все инструкции" data-resource-bundle>${h(withoutPersonalLinks(text))}</textarea></section>`;
}
