import { z } from "zod";
import { providerAddress } from "./video-result.js";
import { cover, courseSummary, outline } from "./programmes.js";

import { annotations } from "./video-annotations.js";
const videoAnchor = z.templateLiteral(["#video-", z.uuid()]).optional();
const directLesson = z.templateLiteral(["/lessons/", z.uuid(), videoAnchor]);
const courseLesson = z.templateLiteral(["/courses/", z.uuid(), directLesson]);
const lessonRoute = z.union([directLesson, courseLesson]);
export const publicationFact = z.object({
  kind: z.enum(["video", "text", "file"]),
  excerpt: z.string().nullable(),
  files: z.array(z.string()),
  minutes: z.int().nonnegative(),
  publishedAt: z.iso.datetime().nullable(),
  seconds: z.int().nullable(),
  position: z.number().nonnegative(),
  topic: z.string().nullable(),
  // Explicit cover, falling back to the first illustration of this publication.
  image: z.uuid().nullable().default(null),
});
export type PublicationFact = z.infer<typeof publicationFact>;
const programmeLesson = courseSummary.extend({
  fact: publicationFact.optional(),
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
  cover: cover.optional(),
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
  annotations: annotations.optional(),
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
  // Filters offer everything the reader may open, whatever is selected now.
  topics: z.array(z.string()).default([]),
  programmes: z.array(courseSummary).default([]),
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
      club: z.boolean().default(false),
      live: z.boolean().default(false),
      fresh: z.boolean().default(false),
      fact: publicationFact.optional(),
      funnel: z.boolean().optional(),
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

export const libraryView = z.object({
  author: z.literal(true),
  cards: z.array(
    knowledgeView.shape.cards.element
      .pick({ id: true, title: true, open: true, courses: true, live: true })
      .extend({
        fact: publicationFact
          .pick({ kind: true, minutes: true, publishedAt: true, topic: true })
          .optional(),
      }),
  ),
});
export type LibraryCard = z.infer<typeof libraryView>["cards"][number];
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
