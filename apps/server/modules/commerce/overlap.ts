import type { Part } from "../../../../packages/contracts/commerce.js";
import type { offerRights } from "../access/index.js";

export function lifetimeCourse(parts: Part[]) {
  const courses = parts.filter((p) => p.kind === "course");
  return courses.length === 1 && courses[0]?.days === null
    ? courses[0].id.toLowerCase()
    : undefined;
}

/** What lets a person buy for good a course they already have. An ordinary offer needs the
 *  author's setting for members of the club, a personal link is that permission itself. */
export type LifetimeSale = "members" | "link" | null;

function sellsForGood(
  parts: Part[],
  courses: string[],
  rights: Awaited<ReturnType<typeof offerRights>>,
  sale: LifetimeSale,
) {
  if (!sale || courses.every((id) => rights.lifetime.has(id))) return false;
  return sale === "link"
    ? parts.every((part) => part.kind !== "course" || part.days === null)
    : !!lifetimeCourse(parts) &&
        courses.some((id) => rights.clubCourses.has(id));
}

export interface CourseDestination {
  openCourse?: string;
  existingCourses?: { id: string; basis: "lifetime" | "direct" | "club" }[];
  singleCourse?: true;
  groupSupport?: true;
  /** Everything is open now, but not for good: the purchase needs the buyer's word. */
  lifetimePurchase?: true;
}

export function courseDestination(
  parts: Part[],
  rights: Awaited<ReturnType<typeof offerRights>> | null,
  sale: LifetimeSale,
): CourseDestination | undefined {
  const courses = parts
    .filter((part) => part.kind === "course")
    .map((part) => part.id.toLowerCase());
  if (!rights || !courses.length) return;
  const clubCourse = courses.find((id) => rights.clubCourses.has(id));
  const forGood = sellsForGood(parts, courses, rights, sale);
  const available = courses.filter(
    (id) => rights.direct.has(id) || rights.clubCourses.has(id),
  );
  const existingCourses = available.map((id) => ({
    id,
    basis: rights.lifetime.has(id)
      ? ("lifetime" as const)
      : rights.direct.has(id)
        ? ("direct" as const)
        : ("club" as const),
  }));
  const missingGroup = parts.some(
    (part) =>
      part.kind === "community" &&
      !rights.communities.has(part.id.toLowerCase()),
  );
  if (available.length < courses.length) {
    // A separate course group cannot be acquired as an upgrade to club access.
    if (clubCourse && missingGroup && !forGood)
      return { openCourse: clubCourse, singleCourse: true };
    return available.length ? { existingCourses } : undefined;
  }
  if (forGood)
    return {
      openCourse: courses[0]!,
      lifetimePurchase: true,
      ...(sale === "link" ? { existingCourses } : {}),
    };
  return {
    openCourse: courses[0]!,
    ...(missingGroup && !clubCourse ? { groupSupport: true } : {}),
  };
}

/** The one course an owner goes to from an offer, open or closed. Nobody is sent away from
 *  something to buy, from a choice of several courses or from the way to the support. */
export function ownedCourse(
  parts: Part[],
  destination: CourseDestination | undefined,
) {
  if (destination?.lifetimePurchase || destination?.groupSupport) return;
  return destination?.singleCourse ||
    parts.filter((part) => part.kind === "course").length === 1
    ? destination?.openCourse
    : undefined;
}
