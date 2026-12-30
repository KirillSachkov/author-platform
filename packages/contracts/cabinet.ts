import { z } from "zod";
import { courseProgress, publicationFact } from "./learning.js";
import { cover } from "./programmes.js";

export const courseCard = z.object({
  id: z.uuid(),
  title: z.string(),
  cover,
  fresh: z.boolean().optional(),
  publishedAt: z.iso.datetime().nullable().optional(),
  modules: z.int().nonnegative(),
  lessons: z.int().nonnegative(),
  club: z.boolean(),
  updated: z.boolean(),
  progress: courseProgress.optional(),
  // The place to continue from, when a video was stopped there.
  stopped: publicationFact.pick({ position: true, seconds: true }).nullable(),
});
export type CourseCard = z.infer<typeof courseCard>;
// Everything the navigation around a page needs. The server decides every right.
export const cabinetView = z
  .object({
    email: z.email().nullable(),
    author: z.boolean(),
    club: z.object({
      lifetime: z.literal(true).optional(),
      expires: z.string().nullable(),
      previous: z.string().nullable(),
    }),
    transfer: z
      .array(
        z.object({
          title: z.string(),
          expires: z.string().nullable(),
          active: z.boolean(),
        }),
      )
      .optional(),
    mine: z.int().nonnegative(),
    saved: z.int().nonnegative().optional(),
    lives: z.boolean(),
    navigator: z.boolean(),
    courses: z.array(courseCard),
  })
  .refine((cabinet) => !cabinet.author || cabinet.email !== null);
export type Cabinet = z.infer<typeof cabinetView>;
