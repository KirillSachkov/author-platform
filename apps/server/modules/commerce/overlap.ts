import type { Part } from "../../../../packages/contracts/commerce.js";
import type { offerRights } from "../access/index.js";

export function courseDestination(
  parts: Part[],
  rights: Awaited<ReturnType<typeof offerRights>> | null,
) {
  const courses = parts.filter((part) => part.kind === "course");
  const first = courses[0];
  if (
    !rights ||
    !first ||
    !courses.every(
      (course) =>
        rights.direct.has(course.id) || rights.clubCourses.has(course.id),
    )
  )
    return;
  const missingGroup = parts.some(
    (part) => part.kind === "community" && !rights.communities.has(part.id),
  );
  return {
    openCourse: first.id,
    ...(missingGroup &&
    !courses.every((course) => rights.clubCourses.has(course.id))
      ? { groupSupport: true }
      : {}),
  };
}
