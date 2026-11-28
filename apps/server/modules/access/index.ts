import { hasCourseGrant as activeGrant } from "./adapters/database.js";
export function hasCourseGrant(accountId: string, courses: string | string[]) {
  return activeGrant(
    accountId,
    typeof courses === "string" ? [courses] : courses,
  );
}

export async function lessonAllowed(
  subject: { accountId: string; role: "buyer" | "author" } | null,
  edition: "preview" | "published",
  open: boolean,
  courses: string[],
) {
  if (subject?.role === "author") return true;
  if (edition === "preview") return false;
  return (
    open || (!!subject && (await hasCourseGrant(subject.accountId, courses)))
  );
}
import { activeCourses as granted } from "./adapters/database.js";
export function activeCourses(account: string) {
  return granted(account);
}
