import { hasCourseGrant as activeGrant } from "./adapters/database.js";
export function hasCourseGrant(accountId: string, courses: string | string[]) {
  return activeGrant(
    accountId,
    typeof courses === "string" ? [courses] : courses,
  );
}
