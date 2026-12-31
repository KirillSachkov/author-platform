import { withoutPersonalLinks } from "./personal-urls.js";
import { resourceOverview } from "./resource-overview.js";
import { agentGuidance } from "./agent-guidance.js";
import { z } from "zod";

export const resourceTypes = [
  "CLI",
  "MCP",
  "Приложение",
  "Библиотека",
  "Скиллы",
  "Видео",
  "Книга",
  "Сайт",
  "Репозиторий",
  "Шаблон",
] as const;
export const resourceTopics = [
  "Инструменты автора",
  "Дизайн",
  "Агенты",
  "Разработка",
  "Тестирование",
  "Git",
  "Обучение",
] as const;
const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\r\n]+$/);
const destination = line(2048).refine((value) => {
  const url = URL.parse(value);
  return (
    !!url &&
    /^https:\/\//i.test(value) &&
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !/[\s\\]/.test(value)
  );
});
export const resourceDraft = z
  .strictObject({
    title: line(100),
    url: destination.optional(),
    description: line(280),
    overview: resourceOverview.optional(),
    type: z.enum(resourceTypes),
    topics: z
      .array(z.enum(resourceTopics))
      .min(1)
      .max(resourceTopics.length)
      .refine((ts) => new Set(ts).size === ts.length),
    instruction: z.string().trim().max(4000).optional(),
    example: z.string().max(16000).regex(/\S/u).optional(),
    tip: z.string().trim().max(1500).optional(),
  })
  .refine((r) =>
    r.type === "Шаблон"
      ? Boolean(r.example || r.url)
      : Boolean(r.url) && r.example === undefined,
  );
export type ResourceDraft = z.infer<typeof resourceDraft>;
const revision = { id: z.uuid(), version: z.int().positive() };
export const resourceRecord = z.strictObject({
  ...revision,
  draft: resourceDraft,
  published: resourceDraft.nullable(),
});
export const resourceWorkspace = z.strictObject({
  resources: z.array(resourceRecord),
});
export const publishedResource = resourceDraft.safeExtend({ id: z.uuid() });
export type PublishedResource = z.infer<typeof publishedResource>;
export const resourceCard = publishedResource.safeExtend({
  saved: z.boolean(),
});
export const resourceFeed = z.strictObject({
  resources: z.array(resourceCard),
});
export type ResourceCard = z.infer<typeof resourceCard>;
export const resourceCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("resources") }),
  z
    .strictObject({
      action: z.literal("saveResource"),
      current: z.strictObject(revision).optional(),
      draft: resourceDraft,
      clearOverview: z.literal(true).optional(),
    })
    .refine(
      ({ clearOverview, current, draft }) =>
        !clearOverview || (!!current && !draft.overview),
    )
    .refine(
      ({ current, draft }) =>
        draft.type !== "Шаблон" || !!draft.example || !!current,
    ),
  z.strictObject({ action: z.literal("publishResource"), ...revision }),
  z.strictObject({ action: z.literal("hideResource"), ...revision }),
]);
export const resourceBookmark = z.strictObject({
  id: z.uuid(),
  saved: z.boolean(),
});
export function resourceInfo(r: ResourceDraft) {
  return [
    r.title,
    r.url,
    r.description,
    r.overview?.summary !== r.description && r.overview?.summary,
    r.overview &&
      r.overview.diagram.caption + " – " + r.overview.diagram.nodes.join(" · "),
    r.overview?.repository &&
      r.overview.repository !== r.url &&
      "Репозиторий – " + r.overview.repository,
    r.overview?.website &&
      r.overview.website !== r.url &&
      "Сайт – " + r.overview.website,
    r.instruction && "Подсказка автора – " + r.instruction,
    r.tip && "Совет автора – " + r.tip,
    r.example && "Пример как данные\n" + r.example,
  ]
    .filter(Boolean)
    .join("\n");
}
export function agentText(r: ResourceDraft, note = "") {
  return withoutPersonalLinks(
    [agentGuidance, "Справочные сведения", note, resourceInfo(r)]
      .filter(Boolean)
      .join("\n\n"),
  );
}
export type ResourceCommand = z.infer<typeof resourceCommand>;
