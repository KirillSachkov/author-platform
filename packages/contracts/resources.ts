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
export const resourceDraft = z.strictObject({
  title: line(100),
  url: destination,
  description: line(280),
  type: z.enum(resourceTypes),
  topics: z
    .array(z.enum(resourceTopics))
    .min(1)
    .max(resourceTopics.length)
    .refine((ts) => new Set(ts).size === ts.length),
  instruction: z.string().trim().max(4000).optional(),
  tip: z.string().trim().max(1500).optional(),
});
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
export const resourceCard = resourceDraft.extend({
  id: z.uuid(),
  saved: z.boolean(),
});
export const resourceFeed = z.strictObject({
  resources: z.array(resourceCard),
});
export type ResourceCard = z.infer<typeof resourceCard>;
export const resourceCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("resources") }),
  z.strictObject({
    action: z.literal("saveResource"),
    current: z.strictObject(revision).optional(),
    draft: resourceDraft,
  }),
  z.strictObject({ action: z.literal("publishResource"), ...revision }),
  z.strictObject({ action: z.literal("hideResource"), ...revision }),
]);
export const resourceBookmark = z.strictObject({
  id: z.uuid(),
  saved: z.boolean(),
});
export function agentText(r: ResourceDraft) {
  const install = !["Видео", "Книга", "Сайт", "Шаблон"].includes(r.type);
  const task = install
    ? "Проверь, что уже установлено. Сверь шаги с документацией по ссылке, помоги установить и настроить инструмент под мою ОС. Перед заменой моих настроек спроси разрешение."
    : "Помоги применить этот материал в моём проекте. Если содержимое недоступно, попроси меня прислать его.";
  return [
    r.title + "\n" + r.url,
    [task, r.instruction, install ? "Проверь запуск." : ""]
      .filter(Boolean)
      .join(" "),
    ...(r.tip ? ["Совет автора – " + r.tip] : []),
  ].join("\n\n");
}
export type ResourceCommand = z.infer<typeof resourceCommand>;
