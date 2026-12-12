import type { Part } from "../../../../packages/contracts/commerce.js";
import type { offerRights } from "../access/index.js";

export function lifetimeCourse(parts: Part[]) {
  const courses = parts.filter((p) => p.kind === "course");
  return courses.length === 1 && courses[0]?.days === null
    ? courses[0].id.toLowerCase()
    : undefined;
}

export function courseDestination(
  parts: Part[],
  rights: Awaited<ReturnType<typeof offerRights>> | null,
  members: boolean,
):
  | {
      openCourse?: string;
      existingCourses?: { id: string; basis: "lifetime" | "direct" | "club" }[];
      singleCourse?: true;
      groupSupport?: true;
      lifetimePurchase?: true;
    }
  | undefined {
  const courses = parts.filter((part) => part.kind === "course");
  if (!rights || !courses.length) return;
  const clubCourse = courses.find((course) =>
    rights.clubCourses.has(course.id.toLowerCase()),
  );
  const lifetime = members && clubCourse && lifetimeCourse(parts);
  if (lifetime && !rights.lifetime.has(lifetime))
    return { openCourse: lifetime, lifetimePurchase: true };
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
    if (!available.length) return;
    return {
      existingCourses: available.map((course) => {
        const id = course.id.toLowerCase();
        return {
          id,
          basis: rights.lifetime.has(id)
            ? "lifetime"
            : rights.direct.has(id)
              ? "direct"
              : "club",
        };
      }),
    };
  }
  return {
    openCourse: courses[0]!.id.toLowerCase(),
    ...(missingGroup && !clubCourse ? { groupSupport: true } : {}),
  };
}
