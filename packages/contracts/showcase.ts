import { publicLink } from "./resource-overview.js";
import { z } from "zod";

// What the section «Инструменты» shows. Kept apart from the components: it is
// never delivered, so the bytes and the digests of every v1 projection, and the
// clients that check them, do not depend on it.
export const showcaseBytes = 512 * 1024;
export const showcaseImageBytes = 96 * 1024;

export const libraryId = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/);
export const unicode = z
  .string()
  .refine((value) => !value.includes("\0") && !/\p{Surrogate}/u.test(value));
const inline = (max: number) => unicode.max(max).regex(/^[^\p{Cc}]*$/u);
const line = (max: number) => inline(max).regex(/\S/);
const prose = (max: number) => unicode.max(max).regex(/\S/);
const ids = (max: number) =>
  z
    .array(libraryId)
    .min(1)
    .max(max)
    .refine((keys) => new Set(keys).size === keys.length, "Повтор в списке");

export const toolKinds = [
  "system",
  "pipeline",
  "skill",
  "program",
  "file",
  "service",
] as const;
export type ToolKind = (typeof toolKinds)[number];

// Names of the drawings the site has. A picture of its own comes as an image.
export const glyphs = [
  "signpost",
  "chats",
  "mail-check",
  "gauge",
  "sliders",
  "pencil",
  "book",
  "clipboard",
  "chevrons",
  "ticket",
  "map",
  "code",
  "layers",
  "flask",
  "branch",
  "code-search",
  "window-check",
  "bug",
  "quotes",
  "plug",
  "frame",
  "history",
  "flame",
  "page-flame",
  "letters",
  "blocks",
  "columns",
  "page",
  "page-folder",
  "page-list",
  "page-check",
  "page-table",
  "page-arrow",
  "page-braces",
  "shield",
  "shelf",
  "checklist",
  "open-book",
  "tree",
  "path",
  "split",
  "tiles",
  "puzzle",
  "folders",
  "radar",
  "globe",
  "github",
  "terminal",
] as const;
export const tones = [
  "sand",
  "green",
  "blue",
  "violet",
  "lime",
  "rose",
  "accent",
  "dark",
  "plain",
] as const;
const icon = z.union([
  z.strictObject({ glyph: z.enum(glyphs), tone: z.enum(tones).optional() }),
  z.strictObject({ imageId: libraryId }),
]);

// The eight blocks of an illustration. Only text and a choice from a list:
// the site owns the markup, a new look needs a new block here.
const mark = z.enum(["add", "del", "hl"]).optional();
const block = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("say"), text: line(160) }),
  z.strictObject({
    type: z.literal("list"),
    rows: z
      .array(
        z.strictObject({
          text: line(60),
          state: z
            .enum(["ok", "bad", "wait", "on", "off", "number"])
            .optional(),
          note: line(32).optional(),
        }),
      )
      .min(1)
      .max(6),
  }),
  z.strictObject({
    type: z.literal("doc"),
    name: line(60),
    lines: z
      .array(z.strictObject({ text: line(90), mark }))
      .min(1)
      .max(6),
  }),
  z.strictObject({
    type: z.literal("code"),
    lines: z
      .array(
        z.strictObject({
          text: inline(60),
          mark: z.enum(["add", "del", "hl", "ok", "bad"]).optional(),
        }),
      )
      .min(1)
      .max(8),
  }),
  z.strictObject({
    type: z.literal("chat"),
    messages: z
      .array(z.strictObject({ from: z.enum(["me", "agent"]), text: line(120) }))
      .min(1)
      .max(4),
  }),
  z.strictObject({
    type: z.literal("win"),
    parts: z
      .array(
        z.strictObject({
          as: z.enum(["title", "button", "field"]),
          text: line(40),
          tag: line(8).optional(),
        }),
      )
      .min(1)
      .max(6),
  }),
  z.strictObject({ type: z.literal("vars") }),
  z.strictObject({ type: z.literal("graph") }),
]);
export type SceneBlock = z.infer<typeof block>;
const side = z.strictObject({ caption: line(60), block });
const scene = z.strictObject({ before: side, after: side });
export type Scene = z.infer<typeof scene>;

const helpers = ids(6).optional();
const flow = z.strictObject({
  lead: libraryId.optional(),
  // The person stands on both sides of the chain.
  start: line(240),
  finish: line(240),
  steps: z
    .array(
      z.union([
        z.strictObject({ componentId: libraryId, helpers }),
        z.strictObject({ performer: line(300), helpers }),
      ]),
    )
    .min(2)
    .max(8),
});
export type Flow = z.infer<typeof flow>;

const pairs = z
  .array(z.strictObject({ title: line(60), text: line(200) }))
  .min(1)
  .max(10)
  .optional();
const shown = {
  id: libraryId,
  // One line of a card. The page opens with lead, or with the purpose.
  summary: line(160),
  lead: line(420).optional(),
  // How the author uses it, in the first person. An empty line parts paragraphs.
  usage: prose(1200).optional(),
  icon: icon.optional(),
  keywords: line(300).optional(),
  scene: scene.optional(),
  asks: z
    .array(z.strictObject({ say: line(160), result: line(160) }))
    .min(1)
    .max(5)
    .optional(),
};
const audience = {
  fit: z.array(line(160)).min(1).max(4).optional(),
  // The rest of the sentence «Не понадобится, если …».
  unfit: line(160).optional(),
};
const source = {
  repository: publicLink.optional(),
  website: publicLink.optional(),
  install: z
    .strictObject({
      agent: prose(1200).optional(),
      terminal: prose(1200).optional(),
    })
    .optional(),
};
const path = z.string().min(1).max(160);
// What the original says, in the language of the reader. It stands above the text.
const original = { notes: pairs };
const text = z
  .array(path)
  .min(1)
  .max(16)
  .refine((paths) => new Set(paths).size === paths.length, "Повтор файла");

const entry = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("system"),
    ...shown,
    ...audience,
    parts: z
      .array(
        z.strictObject({
          collectionId: libraryId,
          icon: icon.optional(),
          scene: scene.optional(),
        }),
      )
      .min(1)
      .max(8),
  }),
  z.strictObject({
    kind: z.literal("pipeline"),
    ...shown,
    ...audience,
    ...source,
    members: ids(48),
    flow,
  }),
  z.strictObject({
    kind: z.literal("skill"),
    ...shown,
    ...source,
    group: line(40).optional(),
    calls: ids(16).optional(),
    steps: pairs,
    text: text.optional(),
    ...original,
  }),
  z.strictObject({
    kind: z.literal("program"),
    ...shown,
    ...audience,
    ...source,
    imageId: libraryId.optional(),
    features: pairs,
    needs: line(300).optional(),
    limits: z.array(line(200)).min(1).max(5).optional(),
  }),
  z.strictObject({
    kind: z.literal("file"),
    ...shown,
    text,
    where: line(200),
    highlight: z.array(line(160)).min(1).max(24).optional(),
    ...original,
  }),
  // Delivered as a requirement, but has no card, search result or count.
  z.strictObject({ kind: z.literal("service"), id: libraryId }),
]);
export type ToolEntry = z.infer<typeof entry>;

const image = z.strictObject({
  id: libraryId,
  alt: line(200),
  width: z.int().min(16).max(2000),
  height: z.int().min(16).max(2000),
  // WebP. The server also refuses metadata, which could name a person.
  data: z
    .base64()
    .min(1)
    .max(Math.ceil(showcaseImageBytes / 3) * 4),
});
export const showcase = z.strictObject({
  entries: z.array(entry).min(1).max(64),
  featured: z
    .strictObject({
      home: ids(6).optional(),
      catalogue: ids(32).optional(),
    })
    .optional(),
  retired: z
    .array(
      z.strictObject({
        id: libraryId,
        title: line(160),
        text: line(600),
        components: ids(6).optional(),
        parts: ids(6).optional(),
      }),
    )
    .max(64)
    .optional(),
  images: z.array(image).max(24).optional(),
  // The file an agent opens first. A prompt names it where its component comes along.
  manual: z.strictObject({ componentId: libraryId, path }).optional(),
});
export type Showcase = z.infer<typeof showcase>;
// The pages of the section ask for a picture by its address, never for all of them.
export const showcaseIndex = showcase.extend({
  images: z
    .array(image.omit({ data: true }))
    .max(24)
    .optional(),
});
export type ShowcaseIndex = z.infer<typeof showcaseIndex>;

const named = { bundleId: libraryId, title: prose(160) };
export const featuredTools = z.strictObject({
  tools: z.array(
    z.strictObject({
      ...named,
      version: z.string(),
      id: libraryId,
      kind: z.enum(toolKinds),
      summary: shown.summary,
      icon: icon.optional(),
    }),
  ),
});
export type FeaturedTool = z.infer<typeof featuredTools>["tools"][number];

type Edition = {
  components: {
    id: string;
    title: string;
    required: string[];
    optional: string[];
    files: { path: string; data: string }[];
  }[];
  collections?:
    { id: string; title: string; components: string[] }[] | undefined;
};
type Problem = { path: (string | number)[]; message: string };

// Cross-reference checks may still run after a field failed its format check.
// A rejected identifier could be a personal path, address or credential.
function diagnosticId(value: string) {
  return libraryId.safeParse(value).success ? value : "«недопустимый ID»";
}

/** Everything in the showcase that names a part of the edition must find it. */
export function showcaseProblems(view: Showcase, edition: Edition) {
  const problems: Problem[] = [];
  const say = (path: Problem["path"], message: string) =>
    problems.push({ path, message });
  const components = new Map(edition.components.map((c) => [c.id, c]));
  const collections = new Map(edition.collections?.map((c) => [c.id, c]));
  const kinds = new Map(view.entries.map((e) => [e.id, e.kind]));
  const images = new Set(view.images?.map((i) => i.id));

  if (kinds.size !== view.entries.length) say(["entries"], "Повтор компонента");
  for (const id of components.keys())
    if (!kinds.has(id))
      say(["entries"], `Не указан вид компонента ${diagnosticId(id)}`);
  if (images.size !== (view.images?.length ?? 0))
    say(["images"], "Повтор картинки");

  function expect(
    ids: string[] | undefined,
    path: Problem["path"],
    allowed: readonly ToolKind[],
  ) {
    for (const id of ids ?? []) {
      const kind = components.has(id) ? kinds.get(id) : undefined;
      if (!kind) say(path, `Нет компонента ${diagnosticId(id)}`);
      else if (!allowed.includes(kind))
        say(path, `Вид компонента ${diagnosticId(id)} здесь не подходит`);
    }
  }
  const { manual } = view;
  if (
    manual &&
    !components
      .get(manual.componentId)
      ?.files.some((f) => f.path === manual.path)
  )
    say(["manual"], "Нет такого файла у компонента");
  const visible = toolKinds.filter((kind) => kind !== "service");
  const parts = new Set<string>();
  view.entries.forEach((e, index) => {
    const at = ["entries", index];
    const component = components.get(e.id);
    if (!component) {
      say([...at, "id"], `Нет компонента ${diagnosticId(e.id)}`);
      return;
    }
    if (e.kind === "service") return;
    if (component.title.length > 48)
      say([...at, "id"], "Название на странице – до 48 знаков");
    const picture = (ref: string | undefined, key: string) => {
      if (ref && !images.has(ref))
        say([...at, key], `Нет картинки ${diagnosticId(ref)}`);
    };
    const glyph = (value: typeof e.icon, key: string) =>
      picture(value && "imageId" in value ? value.imageId : undefined, key);
    glyph(e.icon, "icon");
    if ("text" in e)
      for (const [i, file] of (e.text ?? []).entries())
        if (!component.files.some((f) => f.path === file))
          say([...at, "text", i], "Нет файла в компоненте");
    switch (e.kind) {
      case "system":
        if (parts.size) say(at, "Система в издании одна");
        for (const { collectionId, icon } of e.parts) {
          const part = collections.get(collectionId);
          if (!part)
            say([...at, "parts"], `Нет подборки ${diagnosticId(collectionId)}`);
          else {
            if (parts.has(collectionId))
              say(
                [...at, "parts"],
                `Повтор части ${diagnosticId(collectionId)}`,
              );
            if (part.title.length > 32)
              say([...at, "parts"], "Название части – до 32 знаков");
            expect(
              part.components,
              [...at, "parts"],
              ["pipeline", "skill", "program", "file"],
            );
          }
          parts.add(collectionId);
          glyph(icon, "parts");
        }
        break;
      case "pipeline": {
        expect(e.members, [...at, "members"], ["skill"]);
        for (const id of e.members)
          if (![...component.required, ...component.optional].includes(id))
            say(
              [...at, "members"],
              `Скилл ${diagnosticId(id)} не связан с пайплайном ни обязательно, ни по выбору`,
            );
        const nodes = e.flow.lead ? [e.flow.lead] : [];
        for (const step of e.flow.steps)
          if ("componentId" in step) nodes.push(step.componentId);
        for (const id of nodes)
          if (!e.members.includes(id))
            say(
              [...at, "flow"],
              `Шаг ${diagnosticId(id)} не входит в пайплайн`,
            );
        for (const { helpers } of e.flow.steps) {
          expect(helpers, [...at, "flow"], ["skill", "pipeline", "program"]);
          nodes.push(...(helpers ?? []));
        }
        if (nodes.includes(e.id) || new Set(nodes).size !== nodes.length)
          say([...at, "flow"], "Повтор на схеме");
        break;
      }
      case "skill":
        expect(e.calls, [...at, "calls"], ["skill", "pipeline"]);
        if (e.calls?.includes(e.id)) say([...at, "calls"], "Вызов самого себя");
        if (!e.text && !e.repository && !e.website)
          say(
            at,
            `У скилла ${diagnosticId(e.id)} нет ни текста, ни внешнего источника`,
          );
        break;
      case "program":
        picture(e.imageId, "imageId");
        if (!e.repository && !e.website)
          say(at, `У программы ${diagnosticId(e.id)} нет внешней ссылки`);
        break;
      case "file": {
        const example = component.files.find((f) => f.path === e.text[0]);
        for (const part of e.highlight ?? [])
          if (example && !example.data.includes(part))
            say([...at, "highlight"], "Выделенного текста нет в файле");
      }
    }
  });
  expect(view.featured?.home, ["featured", "home"], visible);
  expect(
    view.featured?.catalogue,
    ["featured", "catalogue"],
    ["pipeline", "skill", "program", "file"],
  );
  const retired = new Set<string>();
  view.retired?.forEach((page, index) => {
    const at = ["retired", index];
    if (components.has(page.id))
      say(at, `Адрес ${diagnosticId(page.id)} занят действующим компонентом`);
    if (retired.has(page.id)) say(at, `Повтор адреса ${diagnosticId(page.id)}`);
    retired.add(page.id);
    expect(page.components, [...at, "components"], visible);
    for (const id of page.parts ?? [])
      if (!parts.has(id))
        say([...at, "parts"], `Нет части системы ${diagnosticId(id)}`);
    if (!page.components && !page.parts)
      say(at, `Для адреса ${diagnosticId(page.id)} нужен хотя бы один вариант`);
  });
  return problems;
}
