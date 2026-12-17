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
