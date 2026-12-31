import { z } from "zod";

const id = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/);
const version = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/);
export const clubBundleBytes = 512 * 1024;
const bytes = (value: string) => new TextEncoder().encode(value).length;
const unicode = z
  .string()
  .refine((value) => !value.includes("\0") && !/\p{Surrogate}/u.test(value));
const text = (max: number) => unicode.max(max).regex(/\S/);
const ids = z.array(id).max(64);
const description = {
  id,
  version,
  title: text(160),
  purpose: text(1000),
  required: ids,
  optional: ids,
};
const step = text(8000);
const component = z.strictObject({
  ...description,
  instructions: z.strictObject({
    explain: step,
    setup: step,
    adapt: step,
    diagnose: step,
    update: step,
  }),
  examples: z.array(step).min(1).max(16),
  files: z
    .array(
      z.strictObject({
        path: z.string().min(1).max(160),
        data: unicode.min(1).refine((value) => bytes(value) <= 128 * 1024),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
      }),
    )
    .min(1)
    .max(64),
});

const edition = z.strictObject({
  format: z.literal(1),
  access: z.literal("club"),
  ...description,
  required: ids.min(1),
  components: z.array(component).min(1).max(64),
});
export type ClubBundle = z.infer<typeof edition>;

function validGraph(bundle: ClubBundle) {
  const { components, required, optional } = bundle;
  const byId = new Map(components.map((c) => [c.id, c]));
  if (
    components.length > 64 ||
    byId.size !== components.length ||
    required.length + optional.length !== byId.size
  )
    return false;
  for (const item of [bundle, ...components]) {
    const links = [...item.required, ...item.optional];
    if (
      new Set(links).size !== links.length ||
      links.some((key) => !byId.has(key))
    )
      return false;
  }
  const visiting = new Set<string>();
  const done = new Set<string>();
  function visit(key: string): boolean {
    if (done.has(key)) return true;
    if (visiting.has(key)) return false;
    visiting.add(key);
    const c = byId.get(key)!;
    if (
      required.includes(key) &&
      c.required.some((dep) => !required.includes(dep))
    )
      return false;
    if (![...c.required, ...c.optional].every(visit)) return false;
    visiting.delete(key);
    done.add(key);
    return true;
  }
  return components.every((c) => visit(c.id));
}

function portableFiles(bundle: ClubBundle) {
  if (bundle.components.reduce((sum, c) => sum + c.files.length, 0) > 256)
    return false;
  const paths = new Map<string, string>();
  for (const component of bundle.components) {
    for (const { path } of component.files) {
      let prefix = "";
      for (const part of path.split("/")) {
        if (
          !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}$/.test(part) ||
          part.endsWith(".") ||
          /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)
        )
          return false;
        prefix = prefix ? prefix + "/" + part : part;
        const key = prefix.toLowerCase();
        // Directories may repeat only with identical spelling. Files never repeat.
        if (paths.has(key) && paths.get(key) !== prefix) return false;
        if (prefix === path && paths.has(key)) return false;
        paths.set(key, prefix === path ? "" : prefix);
      }
    }
  }
  return true;
}

export const clubBundle = edition
  .refine(validGraph, "Некорректный состав или зависимости")
  .refine(portableFiles, "Небезопасный путь или совпадение имён файлов")
  .refine(
    (bundle) => bytes(JSON.stringify(bundle)) <= clubBundleBytes,
    "Слишком большой комплект",
  );

export const clubChoice = z.strictObject({
  componentId: id.optional(),
  optional: ids,
});
export type ClubChoice = z.infer<typeof clubChoice>;

export function projectClubBundle(
  source: unknown,
  choice: unknown,
): ClubBundle {
  const bundle = clubBundle.parse(source);
  const { componentId, optional } = clubChoice.parse(choice);
  const byId = new Map(bundle.components.map((c) => [c.id, c]));
  const selected = new Set<string>();
  function include(key: string) {
    if (selected.has(key)) return;
    const c = byId.get(key);
    if (!c) throw new Error("Неизвестный компонент");
    selected.add(key);
    c.required.forEach(include);
  }
  (componentId ? [componentId] : bundle.required).forEach(include);
  const required = [...byId.keys()].filter((key) => selected.has(key));
  const requested = new Set(optional);
  if (
    requested.size !== optional.length ||
    optional.some((key) => selected.has(key))
  ) {
    throw new Error("Повторный выбор компонента");
  }
  if (!componentId) {
    for (const key of bundle.optional) if (requested.has(key)) include(key);
  } else {
    // Iteration also visits the newly added components and their requirements.
    for (const key of selected) {
      for (const dep of byId.get(key)!.optional)
        if (requested.has(dep)) include(dep);
    }
  }
  if (optional.some((key) => !selected.has(key)))
    throw new Error("Недоступное дополнение");
  return {
    ...bundle,
    required,
    optional: [...byId.keys()].filter(
      (key) => selected.has(key) && !required.includes(key),
    ),
    components: bundle.components
      .filter((c) => selected.has(c.id))
      .map((c) => ({
        ...c,
        optional: c.optional.filter((key) => selected.has(key)),
      })),
  };
}
