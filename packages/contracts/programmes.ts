import { liveCommand } from "./live.js";
import {
  announcementCommand,
  pinAnnouncement,
  reviewAnnouncement,
} from "./announcements.js";

import { z } from "zod";

const id = z.uuid().toLowerCase();
const title = z.string().trim().min(1).max(200);
// The illustrations approved for programmes.
export const cover = z.enum(["first", "sound", "light", "free"]);
export type Cover = z.infer<typeof cover>;
export const placement = z.strictObject({
  id,
  materialId: id,
  optional: z.boolean().optional(),
});
export const moduleEntry = z.strictObject({
  id,
  title,
  lessons: z.array(placement).max(500),
});
export const outline = z
  .array(z.union([placement, moduleEntry]))
  .max(500)
  .refine((entries) => {
    const ids = entries.flatMap((e) =>
      "lessons" in e ? [e.id, ...e.lessons.map((l) => l.id)] : [e.id],
    );
    return ids.length <= 500 && new Set(ids).size === ids.length;
  });
export type Outline = z.infer<typeof outline>;
export function placements(entries: Outline) {
  return entries.flatMap((e) => ("lessons" in e ? e.lessons : [e]));
}
export const edition = z.strictObject({
  materialId: id,
  version: z.int().positive(),
  showResourcesToGuests: z.literal(true).optional(),
  visibility: z
    .strictObject({
      open: z.boolean(),
      expectedGeneration: z.int().nonnegative(),
    })
    .optional(),
});
export const programmeCommand = z.discriminatedUnion("action", [
  announcementCommand,
  reviewAnnouncement,
  pinAnnouncement,
  z.strictObject({ action: z.literal("live"), command: liveCommand }),
  z.strictObject({ action: z.literal("list") }),
  z.strictObject({ action: z.literal("syncVideoPrivacy"), materialId: id }),
  z.strictObject({
    action: z.literal("addLesson"),
    courseId: id,
    version: z.int().positive(),
    title,
    text: z.string().trim().max(16000),
    publish: z.boolean(),
    // Without a module the lesson joins the end of the programme.
    moduleId: id.optional(),
  }),
  z.strictObject({
    action: z.literal("rename"),
    courseId: id,
    version: z.int().positive(),
    title: title,
  }),
  z.strictObject({
    action: z.literal("cover"),
    courseId: id,
    version: z.int().positive(),
    cover,
  }),
  z.strictObject({ action: z.literal("create"), title }),
  z.strictObject({ action: z.literal("read"), courseId: id }),
  z.strictObject({
    action: z.literal("save"),
    courseId: id,
    version: z.int().positive(),
    entries: outline,
  }),
  z.strictObject({
    action: z.literal("publishProgramme"),
    courseId: id,
    version: z.int().positive(),
  }),
  z
    .strictObject({
      action: z.literal("publishLessons"),
      notifyReaders: z.literal(true).optional(),
      lessons: z
        .array(edition)
        .min(1)
        .max(500)
        .refine((a) => new Set(a.map((l) => l.materialId)).size === a.length),
    })
    .refine(
      (c) =>
        !c.notifyReaders ||
        (c.lessons.length === 1 && c.lessons[0]?.visibility?.open !== false),
    ),
]);
export type ProgrammeCommand = z.infer<typeof programmeCommand>;
export const course = z.object({
  id,
  title,
  version: z.int(),
  entries: outline,
  published: outline.nullable(),
  cover: cover.default("first"),
  // The author's draft has another title than readers see.
  renamed: z.boolean().optional(),
  // The author's draft has another cover than readers see.
  coverChanged: z.boolean().optional(),
});
export const lessonInfo = z.object({
  id,
  title,
  version: z.int(),
  released: z.int().nullable(),
  generation: z.int().nonnegative(),
  open: z.boolean(),
  privacyPending: z.boolean().optional(),
  video: z.boolean().optional(),
});
export const courseSummary = z.object({ id, title });

// A placed lesson is a draft while its saved edition is not published.
export const isDraft = (lesson: z.infer<typeof lessonInfo>) =>
  lesson.released !== lesson.version;
// What the author's draft of a programme has that readers do not see yet.
export function unpublished(
  programme: z.infer<typeof course>,
  materials: z.infer<typeof lessonInfo>[],
) {
  const facts = new Map(materials.map((m) => [m.id, m]));
  const placed = new Set(
    placements(programme.entries).map((p) => p.materialId),
  );
  const title = Boolean(programme.renamed);
  const cover = Boolean(programme.coverChanged);
  const structure =
    JSON.stringify(programme.entries) !== JSON.stringify(programme.published);
  return {
    lessons: [...placed].flatMap((id) => {
      const fact = facts.get(id);
      return fact && isDraft(fact) ? [fact] : [];
    }),
    title,
    cover,
    structure,
    programme: title || cover || structure,
  };
}
