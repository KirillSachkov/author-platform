import { hasCourseGrant as activeGrant } from "./adapters/database.js";
export function hasCourseGrant(accountId: string, courseId: string) {
  return activeGrant(accountId, courseId);
}
