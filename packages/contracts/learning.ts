import { z } from "zod";
import { providerAddress } from "./video-result.js";
import { courseSummary } from "./programmes.js";

const videoAnchor = z.templateLiteral(["#video-", z.uuid()]).optional();
const directLesson = z.templateLiteral(["/lessons/", z.uuid(), videoAnchor]);
const courseLesson = z.templateLiteral(["/courses/", z.uuid(), directLesson]);
const lessonRoute = z.union([directLesson, courseLesson]);
export const libraryReply = z.object({
  botFiles: z
    .array(z.object({ title: z.string(), content: z.string() }))
    .default([]),
  courses: z.array(
    courseSummary.extend({ continueRoute: courseLesson.nullable() }),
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
