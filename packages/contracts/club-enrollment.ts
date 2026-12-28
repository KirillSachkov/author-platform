import { z } from "zod";

export const enrollmentMode = z.enum(["closed", "waitlist", "open"]);
export type EnrollmentMode = z.infer<typeof enrollmentMode>;
const instant = z.iso.datetime({ offset: true });
const enrollmentWindow = z
  .strictObject({
    mode: enrollmentMode,
    startsAt: instant,
    endsAt: instant,
  })
  .refine((value) => Date.parse(value.startsAt) < Date.parse(value.endsAt));
export const clubEnrollmentPlan = z.strictObject({
  revision: z.int().nonnegative().max(2147483646),
  mode: enrollmentMode,
  window: enrollmentWindow.nullable(),
});
export type ClubEnrollmentPlan = z.infer<typeof clubEnrollmentPlan>;
export const enrollmentSettings = clubEnrollmentPlan.extend({
  effective: enrollmentMode,
  authorized: z.boolean(),
  waiting: z.int().nonnegative(),
});
export const enrollmentView = clubEnrollmentPlan
  .pick({ revision: true, mode: true })
  .extend({
    waiting: z.boolean(),
    /** Whether the person agreed to messages about the sales. Only for `X-Club-Notices: 1`. */
    notices: z.boolean().optional(),
  });
export type EnrollmentView = z.infer<typeof enrollmentView>;
export const waitlistChange = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("join"),
    revision: clubEnrollmentPlan.shape.revision,
    /** The edition of the notice the person agreed to. */
    notices: z.int().positive().optional(),
  }),
  z.strictObject({ action: z.literal("leave") }),
]);
export type WaitlistChange = z.infer<typeof waitlistChange>;
