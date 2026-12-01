import type { Part } from "../../../../packages/contracts/commerce.js";
import type { offerRights } from "../access/index.js";

export function courseDestination(
  parts: Part[],
  rights: Awaited<ReturnType<typeof offerRights>> | null,
):
  { openCourse: string; singleCourse?: true; groupSupport?: true } | undefined {
  const courses = parts.filter((part) => part.kind === "course");
  if (!rights || !courses.length) return;
  const clubCourse = courses.find((course) =>
    rights.clubCourses.has(course.id.toLowerCase()),
  );
  const available = courses.filter(
    (course) =>
      rights.direct.has(course.id.toLowerCase()) ||
      rights.clubCourses.has(course.id.toLowerCase()),
  );
  const missingGroup = parts.some(
    (part) =>
      part.kind === "community" &&
      !rights.communities.has(part.id.toLowerCase()),
  );
  if (available.length < courses.length) {
    // A separate course group cannot be acquired as an upgrade to club access.
    if (clubCourse && missingGroup)
      return { openCourse: clubCourse.id.toLowerCase(), singleCourse: true };
    return;
  }
  return {
    openCourse: courses[0]!.id.toLowerCase(),
    ...(missingGroup && !clubCourse ? { groupSupport: true } : {}),
  };
}
