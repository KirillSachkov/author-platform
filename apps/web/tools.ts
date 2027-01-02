import {
  libraryImage,
  requiredParts,
  type CatalogueBundle,
  type LibraryTarget,
  type libraryCatalogue,
} from "../../packages/contracts/club-library.js";
import type { ToolEntry } from "../../packages/contracts/showcase.js";
import type {
  PublishedResource,
  ResourceCard,
} from "../../packages/contracts/resources.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import { isMember, type PanelItem } from "./cabinet-shell.js";
import { withoutPersonalLinks } from "./delivery-text.js";
import { legacyRepository } from "./resource-links.js";
import { introPart } from "./club-library-view.js";
import { escapeHtml as h } from "./html.js";
import type { Composition } from "./tool-composition.js";
import { glyphIcon, kindGlyph } from "./tool-icons.js";

// One list for everything in the section: parts of the library and the ordinary
// resources. What has no kind is shown under its own heading and never dropped.
export const toolsRoute = "/courses/resources";
export const listed = ["pipeline", "skill", "program", "file"] as const;
export type Listed = (typeof listed)[number];
export type Kind = Listed | "system" | "service" | "other";
export const kindNames: Record<
  Kind,
  { one: string; many: string; about?: string }
> = {
  system: { one: "Система", many: "Агентская система" },
  pipeline: {
    one: "Пайплайн",
    many: "Пайплайны",
    about:
      "Несколько скиллов, то есть инструкций для агента, которые работают вместе.",
  },
  skill: {
    one: "Скилл",
    many: "Скиллы",
    about: "Инструкция, по которой агент выполняет одну работу.",
  },
  program: {
    one: "Программа",
    many: "Программы",
    about: "Ставится на компьютер. Запускаешь её ты или агент.",
  },
  file: {
    one: "Файл для агента",
    many: "Файлы для агента",
    about: "Правила и настройки, которые агент читает перед работой.",
  },
  service: { one: "Часть системы", many: "Части системы" },
  other: { one: "Материал", many: "Ещё" },
};
export type Shown = Exclude<ToolEntry, { kind: "service" }>;
type Component = CatalogueBundle["components"][number];
type Showcase = NonNullable<CatalogueBundle["showcase"]>;
export type Shelf = CatalogueBundle & { showcase: Showcase };
export interface Tool {
  kind: Kind;
  title: string;
  summary: string;
  href: string;
  icon: (size?: number) => string;
  saved: boolean;
  /** The word beside the name where kinds are mixed. */
  label: string;
  group?: string | undefined;
  /** A bookmark of the library or the id of an ordinary resource. */
  target?: LibraryTarget;
  resource?: string;
  retired?: boolean;
  repository?: boolean;
  legacy?: { type: string; groups: string[]; topics: string[]; tip: boolean };
  /** The words of a name weigh more in a search than the words of a text. */
  names: string;
  text: string;
  entry?: Shown;
  /** A file already linked from a system part returns there by default. */
  fileContext?: { href: string; label: string };
}

const symbols = {
  CLI: "terminal",
  MCP: "plug",
  Приложение: "window-check",
  Библиотека: "shelf",
  Скиллы: "puzzle",
  Видео: "frame",
  Книга: "book",
  Сайт: "globe",
  Репозиторий: "branch",
  Шаблон: "page",
} as const;
/** The kind of a resource follows from its type. A link or a video has none. */
export function resourceToolKind(type: ResourceCard["type"]): Listed | "other" {
  if (type === "Скиллы") return "skill";
  if (type === "Шаблон") return "file";
  return type === "CLI" ||
    type === "MCP" ||
    type === "Приложение" ||
    type === "Библиотека"
    ? "program"
    : "other";
}
const resourceIcon = (type: ResourceCard["type"]) => {
  const { tone } = kindGlyph[resourceToolKind(type)];
  return (size?: number) => glyphIcon({ glyph: symbols[type], tone }, size);
};
/** What a card of a resource says instead of the stored type. */
export function resourceLabel(type: ResourceCard["type"]) {
  const kind = resourceToolKind(type);
  return kind === "other" ? type : kindNames[kind].one;
}
export const resourceTypeLabel = (type: ResourceCard["type"]) =>
  type === "Шаблон" ? resourceLabel(type) : type;
export function resourceTool(r: PublishedResource & { saved?: boolean }): Tool {
  return {
    kind: resourceToolKind(r.type),
    title: r.title,
    summary: r.description,
    href: toolsRoute + "/" + r.id,
    icon: resourceIcon(r.type),
    saved: Boolean(r.saved),
    label: resourceLabel(r.type),
    resource: r.id,
    repository: !!r.overview?.repository || legacyRepository(r),
    legacy: {
      type: r.type,
      topics: r.topics,
      tip: !!r.tip,
      groups: [
        ...(r.type === "Скиллы" ? ["skills"] : []),
        ...(r.type === "Шаблон" || r.example ? ["templates"] : []),
        ...(resourceToolKind(r.type) === "program" ||
        r.type === "Сайт" ||
        r.type === "Репозиторий" ||
        r.topics.includes("Инструменты автора")
          ? ["tools"]
          : []),
      ],
    },
    names: [r.title, r.type, resourceLabel(r.type)].join(" "),
    text: [
      r.url,
      r.description,
      r.tip,
      ...r.topics,
      r.overview?.summary,
      r.overview?.website,
      r.overview?.repository,
    ].join(" "),
  };
}

export const setRoute = (bundle: { id: string }, part?: string) =>
  "/club-library/set/" + bundle.id + (part ? "/" + part : "");
/** A part stands on the page of the system under its own address. */
export const partRoute = (
  bundle: { id: string },
  system: string,
  part: string,
) => setRoute(bundle, system) + "#part-" + part;
/** The file an agent begins with, when it comes along with these components. */
export function manualOf({ showcase, components }: Shelf, roots: string[]) {
  const manual = showcase.manual;
  return manual &&
    requiredParts({ components }, roots).selected.has(manual.componentId)
    ? manual.path
    : undefined;
}
export function entryIcon(
  bundle: { id: string; version: string },
  kind: Kind,
  icon: Shown["icon"],
) {
  return (size = 40) =>
    icon && "imageId" in icon
      ? `<img class="tl-ic" src="${h(libraryImage(bundle.id, bundle.version, icon.imageId))}" width="${size}" height="${size}" alt="">`
      : glyphIcon(icon ?? kindGlyph[kind], size);
}
const tagKinds = {
  pipeline: "pipeline",
  skill: "skill",
  tool: "program",
  template: "file",
} as const;
// An edition of the first format has tags alone. The same list reads them as kinds.
export function plainKind(part: Component): Listed | "other" {
  for (const tag of part.tags ?? []) if (tag !== "bundle") return tagKinds[tag];
  return "other";
}

export type Catalogue = ReturnType<typeof libraryCatalogue.parse>;
export const showing = (bundle: CatalogueBundle): bundle is Shelf =>
  Boolean(bundle.showcase);
export const systemOf = (bundle: CatalogueBundle) =>
  bundle.showcase?.entries.find((e) => e.kind === "system");

/** Everything of one edition that has a card, and what only a bookmark can show. */
export function editionTools(
  bundle: CatalogueBundle,
  bookmarks: LibraryTarget[] = [],
) {
  const marked = new Set(
    bookmarks.flatMap((m) =>
      m.id === bundle.id ? ["componentId" in m ? m.componentId : ""] : [],
    ),
  );
  const { id, version } = bundle;
  const tool = (
    part: Component,
    kind: Kind,
    entry?: Shown,
    saved = marked.has(part.id),
  ): Tool => ({
    kind,
    title: part.title,
    repository: !!(
      (entry && "repository" in entry && entry.repository) ||
      part.overview?.repository
    ),
    ...(!entry
      ? {
          legacy: {
            type: "Компонент",
            topics: [],
            tip: false,
            groups: part.tags?.length
              ? part.tags.map(
                  (tag) =>
                    ({
                      skill: "skills",
                      template: "templates",
                      tool: "tools",
                      pipeline: "pipelines",
                      bundle: "sets",
                    })[tag],
                )
              : ["tools"],
          },
        }
      : {}),
    summary: entry?.summary ?? part.purpose,
    href: setRoute(bundle, part.id),
    icon: entryIcon(bundle, kind, entry?.icon),
    saved,
    label: kindNames[kind].one,
    group: entry?.kind === "skill" ? entry.group : undefined,
    target: { id, version, componentId: part.id },
    names: [part.title, part.id, entry?.keywords, kindNames[kind].one].join(
      " ",
    ),
    text: [
      part.purpose,
      entry?.summary,
      entry?.lead,
      entry?.usage,
      ...(part.matched ?? []),
      ...(entry?.asks ?? []).flatMap((a) => [a.say, a.result]),
      ...(entry && "fit" in entry ? (entry.fit ?? []) : []),
      ...(entry?.kind === "program" ? (entry.features ?? []) : [])
        .concat(entry?.kind === "skill" ? (entry.steps ?? []) : [])
        .concat(entry && "notes" in entry ? (entry.notes ?? []) : [])
        .flatMap((p) => [p.title, p.text]),
    ].join(" "),
    ...(entry ? { entry } : {}),
  });

  const intro = introPart(bundle);
  const whole: Tool = {
    kind: "other",
    title: bundle.title,
    summary: bundle.purpose,
    href: setRoute(bundle),
    icon: entryIcon(bundle, "system", undefined),
    saved: marked.has(""),
    label: "Комплект",
    repository: !!intro?.overview?.repository,
    legacy: { type: "Набор", topics: [], tip: false, groups: ["sets"] },
    target: { id, version, whole: true },
    names: [id, bundle.title, intro?.title, "комплект"].join(" "),
    text: [bundle.purpose, intro?.purpose, ...(intro?.matched ?? [])].join(" "),
  };
  if (!showing(bundle)) {
    const shown = bundle.components.filter(
      (c) => c !== intro && c.id !== bundle.guideComponentId,
    );
    const hidden = bundle.components.filter((c) => !shown.includes(c));
    return {
      tools: [whole, ...shown.map((c) => tool(c, plainKind(c)))],
      quiet: hidden.map((c) => tool(c, "service")),
    };
  }
  const tools: Tool[] = [];
  const system = systemOf(bundle);
  const quiet: Tool[] = system ? [] : [whole];
  const collections = new Map(bundle.collections?.map((c) => [c.id, c]));
  const entries = new Map(bundle.showcase.entries.map((e) => [e.id, e]));
  for (const part of bundle.components) {
    const entry = entries.get(part.id)!;
    if (entry.kind === "service") quiet.push(tool(part, "service"));
    else {
      const item = tool(
        part,
        entry.kind,
        entry,
        marked.has(part.id) || (entry.kind === "system" && marked.has("")),
      );
      if (system && entry.kind === "file") {
        // Only direct links in a displayed part count, never transitive requirements.
        for (const { collectionId } of system.parts) {
          const collection = collections.get(collectionId);
          if (!collection?.components.includes(part.id)) continue;
          item.fileContext = {
            href: partRoute(bundle, system.id, collectionId),
            label: collection.title,
          };
          break;
        }
      }
      tools.push(item);
    }
  }
  for (const page of bundle.showcase.retired ?? [])
    quiet.push({
      kind: "other",
      title: page.title,
      summary: page.text,
      href: setRoute(bundle, page.id),
      icon: glyphIcon.bind(undefined, { glyph: "page-arrow", tone: "plain" }),
      saved: marked.has(page.id),
      retired: true,
      label: "Страница изменилась",
      target: { id, version, componentId: page.id },
      names: page.title,
      text: page.text,
    });
  return { tools, quiet };
}

/** All the contents of the section: the published editions and the ordinary resources. */
export function sectionTools(
  catalogue: Catalogue | undefined,
  resources: ResourceCard[],
) {
  const editions =
    catalogue?.bundles.map((b) => editionTools(b, catalogue.bookmarks)) ?? [];
  const tools = [
    ...editions.flatMap((e) => e.tools),
    ...resources.map(resourceTool),
  ];
  const quiet = editions.flatMap((e) => e.quiet);
  return {
    tools,
    shelves: tools.filter((t) => !t.fileContext),
    saved: [...tools, ...quiet].filter((t) => t.saved),
  };
}
export type Section = ReturnType<typeof sectionTools>;

/** The menu stands beside every page of the section and marks the kind of the open card. */
export function toolsMenu(
  cabinet: Cabinet,
  { shelves: tools, saved }: Section,
  on?: Kind | "all" | "saved" | "mcp",
  bundleId?: string,
): PanelItem[] {
  const system = tools.find(
    (t) => t.kind === "system" && (!bundleId || t.target?.id === bundleId),
  );
  return [
    {
      label: "Все инструменты",
      tabLabel: "Все",
      route: toolsRoute,
      icon: "grid",
      on: on === "all",
      count: String(tools.length),
    },
    ...(system
      ? [
          {
            label: kindNames.system.many,
            tabLabel: kindNames.system.one,
            route: system.href,
            icon: "star",
            on: on === "system",
          },
        ]
      : []),
    ...listed.flatMap((kind) => {
      const count = tools.filter((t) => t.kind === kind).length;
      return count || (on === kind && kind !== "file")
        ? [
            {
              label: kindNames[kind].many,
              route: toolsRoute + "?kind=" + kind,
              icon: "template",
              on: on === kind,
              count: String(count),
            },
          ]
        : [];
    }),
    {
      label: "Закладки",
      route: toolsRoute + "?filter=saved",
      icon: "mark",
      on: on === "saved",
      count: String(saved.length),
    },
    ...(isMember(cabinet)
      ? [
          {
            label: "Подключение MCP",
            tabLabel: "MCP",
            route: "/club-library/mcp",
            icon: "book",
            on: on === "mcp",
          },
        ]
      : []),
  ];
}

// The endings of a word do not matter: «отчёты» finds «отчёт».
const stem = (word: string) =>
  word.length > 4 ? word.replace(/[аеёиоуыэюяйь]{1,2}$/, "") : word;
const words = (text: string) =>
  " " +
  text
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/[^\p{L}\p{N}.]+/gu, " ");
/** The server looks into the instructions, which a page does not receive. */
export function catalogueSearch(params: URLSearchParams) {
  const words = params
    .get("q")
    ?.trim()
    .slice(0, 160)
    .toLowerCase()
    .split(/\s+/);
  return words?.[0]
    ? JSON.stringify({ query: words.map(stem).join(" ") })
    : undefined;
}
export function findTools(tools: Tool[], query: string) {
  const terms = words(query).trim().split(" ").filter(Boolean).map(stem);
  if (!terms.length) return tools;
  return tools
    .map((tool) => {
      const names = words(tool.names);
      const all = names + words(tool.text);
      const inName = terms.every((t) => names.includes(" " + t));
      const anywhere = terms.every((t) => all.includes(" " + t));
      return { tool, weight: inName ? 2 : anywhere ? 1 : 0 };
    })
    .filter((found) => found.weight)
    .sort((a, b) => b.weight - a.weight)
    .map((found) => found.tool);
}

export function composition(bundle: Shelf): Composition {
  const system = systemOf(bundle)!;
  const titles = new Map(bundle.components.map((c) => [c.id, c.title]));
  const collections = new Map(bundle.collections?.map((c) => [c.id, c]));
  return {
    system: system.id,
    title: withoutPersonalLinks(titles.get(system.id)!),
    manual: bundle.showcase.manual,
    base: requiredParts(bundle, [system.id]).required,
    parts: system.parts.map(({ collectionId: id }) => {
      const { components, title } = collections.get(id)!;
      return {
        id,
        title: withoutPersonalLinks(title),
        components,
        brings: requiredParts(bundle, components).required,
      };
    }),
    names: Object.fromEntries(
      bundle.showcase.entries.flatMap((e) =>
        e.kind === "service" || e.kind === "system"
          ? []
          : [
              [
                e.id,
                {
                  name: withoutPersonalLinks(titles.get(e.id)!),
                  ...(e.kind === "pipeline" ? { members: e.members } : {}),
                },
              ],
            ],
      ),
    ),
  };
}
