import { z } from "zod";
const id = z.uuid().toLowerCase();
const title = z.string().trim().min(1).max(200);
export const guideTarget = z.strictObject({
  kind: z.enum(["material", "course", "collection", "community"]),
  id,
});
// The author's comment on why the step is here.
const note = z.string().trim().max(300).optional();
export const guideSections = z
  .array(
    z.strictObject({
      title,
      steps: z.array(guideTarget.extend({ note })).max(200),
    }),
  )
  .max(100)
  .refine(
    (sections) => sections.reduce((n, s) => n + s.steps.length, 0) <= 500,
  );
export const collectionArt = z.enum([
  "models",
  "cost",
  "prompts",
  "context",
  "skills",
  "harness",
  "orchestration",
  "verification",
  "tools",
]);
const edition = z.strictObject({
  title,
  sections: guideSections,
  cover: collectionArt.optional(),
});
export const guide = z.strictObject({
  id,
  kind: z.enum(["collection", "navigation"]),
  scope: id.nullable(),
  version: z.int().positive(),
  draft: edition,
  published: edition.nullable(),
});
export const targetCard = guideTarget.extend({
  title,
  note,
  route: z.string().regex(/^\/(?!\/)[a-zA-Z0-9/?=#_-]+$/),
});
export const clubSelection = z.strictObject({
  kind: z.enum(["course", "material"]),
  id,
  archived: z.boolean(),
  category: title.nullable(),
});
export const guideCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("list") }),
  z.strictObject({
    action: z.literal("categorize"),
    ids: z.array(id).min(1).max(500),
    category: title.nullable(),
  }),
  z.strictObject({
    action: z.literal("create"),
    kind: guide.shape.kind,
    scope: id.nullable().optional(),
    title,
  }),
  z.strictObject({
    action: z.literal("save"),
    id,
    version: z.int().positive(),
    draft: edition,
  }),
  z.strictObject({
    action: z.literal("publish"),
    id,
    version: z.int().positive(),
  }),
  z.strictObject({
    action: z.literal("include"),
    items: z
      .array(guideTarget.extend({ kind: z.enum(["course", "material"]) }))
      .min(1)
      .max(500),
  }),
  z.strictObject({
    action: z.literal("archive"),
    items: z
      .array(guideTarget.extend({ kind: z.enum(["course", "material"]) }))
      .min(1)
      .max(500),
  }),
]);
export type GuideCommand = z.infer<typeof guideCommand>;
export type Guide = z.infer<typeof guide>;
export type TargetCard = z.infer<typeof targetCard>;
export const guideWorkspace = z.strictObject({
  guides: z.array(guide),
  selections: z.array(clubSelection),
  targets: z.array(targetCard),
});
export const guideReply = z.discriminatedUnion("status", [
  z.strictObject({
    status: z.literal(200),
    view: z.union([
      guide,
      guideWorkspace,
      z.strictObject({ ok: z.literal(true) }),
    ]),
  }),
  z.strictObject({
    status: z.union([
      z.literal(400),
      z.literal(401),
      z.literal(403),
      z.literal(404),
      z.literal(409),
      z.literal(415),
    ]),
    view: z.strictObject({ error: z.string() }),
  }),
]);
export function parseGuideReply(command: GuideCommand, raw: unknown) {
  const reply = guideReply.parse(raw);
  if (reply.status !== 200) return reply;
  const { view } = reply;
  switch (command.action) {
    case "list":
      if ("guides" in view) return reply;
      break;
    case "include":
    case "archive":
    case "categorize":
      if ("ok" in view) return reply;
      break;
    case "create":
      if (
        "id" in view &&
        view.kind === command.kind &&
        view.scope === (command.scope ?? null) &&
        view.version === 1 &&
        view.draft.title === command.title &&
        !view.draft.sections.length &&
        view.published === null
      )
        return reply;
      break;
    case "save":
    case "publish":
      if (
        "id" in view &&
        view.id === command.id &&
        view.version === command.version + 1 &&
        JSON.stringify(view.draft) ===
          JSON.stringify(
            command.action === "save" ? command.draft : view.published,
          )
      )
        return reply;
      break;
  }
  throw new Error("Unexpected guide operation result");
}
export function visibleSections(
  sections: z.infer<typeof guideSections>,
  targets: TargetCard[],
) {
  const lookup = new Map(targets.map((t) => [t.kind + t.id, t]));
  return sections.flatMap((section) => {
    const steps = section.steps.flatMap((step) => {
      const target = lookup.get(step.kind + step.id);
      return target ? [{ ...target, note: step.note }] : [];
    });
    return steps.length ? [{ title: section.title, steps }] : [];
  });
}
export const readerGuide = z.strictObject({
  cover: collectionArt.optional(),
  id,
  kind: guide.shape.kind,
  title,
  sections: z.array(z.strictObject({ title, steps: z.array(targetCard) })),
});
export type ReaderGuide = z.infer<typeof readerGuide>;
