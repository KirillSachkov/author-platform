import { z } from "zod";
import { providerAddress } from "./video-result.js";
import { courseSummary, outline } from "./programmes.js";

const videoAnchor = z.templateLiteral(["#video-", z.uuid()]).optional();
const directLesson = z.templateLiteral(["/lessons/", z.uuid(), videoAnchor]);
const courseLesson = z.templateLiteral(["/courses/", z.uuid(), directLesson]);
const lessonRoute = z.union([directLesson, courseLesson]);
const programmeLesson = courseSummary.extend({
  open: z.boolean(),
  completed: z.boolean().optional(),
  video: z.boolean().optional(),
  route: courseLesson.optional(),
});
export const courseProgress = z.object({
  done: z.int().nonnegative(),
  total: z.int().nonnegative(),
  completedAt: z.iso.datetime().nullable(),
  visitedAt: z.iso.datetime().nullable(),
  newLessons: z.array(z.uuid()),
  missing: z.uuid().nullable(),
  resume: programmeLesson.extend({ route: courseLesson }).nullable(),
});
export const learnerProgrammeReply = z.object({
  id: z.uuid(),
  title: z.string(),
  entries: outline,
  materials: z.array(programmeLesson),
  full: z.boolean(),
  progress: courseProgress.optional(),
});
export type LearnerProgramme = z.infer<typeof learnerProgrammeReply>;
export const continuationReply = courseSummary
  .extend({ progress: courseProgress })
  .nullable();
export const libraryReply = z.object({
  botFiles: z
    .array(
      z.object({
        title: z.string(),
        content: z.string(),
        id: z.hash("sha256").optional(),
        source: z.string().nullable().optional(),
      }),
    )
    .default([]),
  courses: z.array(
    courseSummary.extend({
      continueRoute: courseLesson.nullable(),
      progress: courseProgress.optional(),
    }),
  ),
  materials: z.array(
    courseSummary.extend({ route: lessonRoute, completed: z.boolean() }),
  ),
  purchases: z
    .array(
      z.object({
        id: z.uuid(),
        title: z.string(),
        amount: z.int().positive(),
        currency: z.literal("RUB"),
      }),
    )
    .nullable(),
});
export const visitReply = z.strictObject({ visitId: z.uuid() });
export const playbackReply = z.strictObject({
  recording: z.uuid(),
  embed: z.string().refine((value) => {
    try {
      return !new URL(providerAddress(value, "embed")).search;
    } catch {
      return false;
    }
  }),
  seconds: z.number().nonnegative().max(31536000).default(0),
  drm: z
    .strictObject({ auth: z.strictObject({ token: z.string().min(1) }) })
    .optional(),
});

export const knowledgeView = z.object({
  cards: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      route: lessonRoute.nullable(),
      saved: z.boolean(),
      course: z.string().nullable(),
      courses: z.array(courseSummary).default([]),
      open: z.boolean(),
      recent: z.string().nullable(),
      received: z.array(
        z.object({
          source: z.string(),
          expires: z.string().nullable(),
          active: z.boolean(),
          renewable: z.boolean(),
        }),
      ),
      repeat: z.url().nullable(),
    }),
  ),
});
export type KnowledgeCard = z.infer<typeof knowledgeView>["cards"][number];

export const recentKnowledgeView = z.object({
  cards: z.array(
    z.union([
      knowledgeView.shape.cards.element,
      z.object({
        file: z.literal(true),
        id: z.hash("sha256"),
        title: z.string(),
        source: z.string().nullable(),
        recent: z.iso.datetime(),
      }),
    ]),
  ),
});
