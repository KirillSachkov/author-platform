import type {
  ClubEnrollmentPlan,
  EnrollmentMode,
} from "../../../../packages/contracts/club-enrollment.js";

// The release operator permits payments separately from the author's schedule.
export function decideEnrollment(
  plan: ClubEnrollmentPlan,
  now: number,
  authorized: boolean,
  member: boolean,
): EnrollmentMode {
  const scheduled = plan.window;
  const mode =
    scheduled &&
    Date.parse(scheduled.startsAt) <= now &&
    now < Date.parse(scheduled.endsAt)
      ? scheduled.mode
      : plan.mode;
  if (member) return authorized ? "open" : "closed";
  return mode === "open" && !authorized ? "closed" : mode;
}
