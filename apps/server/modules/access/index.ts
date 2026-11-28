import {
  activeCourses,
  grantPurchase as persistPurchase,
} from "./adapters/database.js";

export async function lessonAccess(
  subject: { accountId: string; role: "buyer" | "author" } | null,
) {
  const grants = new Set(subject ? await activeCourses(subject.accountId) : []);
  return {
    grants,
    allows(edition: "preview" | "published", open: boolean, courses: string[]) {
      return (
        subject?.role === "author" ||
        (edition === "published" &&
          (open || courses.some((id) => grants.has(id))))
      );
    },
  };
}
export function grantPurchase(
  purchase: string,
  account: string,
  paidAt: string,
  parts: import("../../../../packages/contracts/commerce.js").Part[],
) {
  return persistPurchase(purchase, account, paidAt, parts);
}
import {
  communityRights as readRights,
  purchasedCommunities as readBundled,
} from "./adapters/database.js";
export function communityRights(account: string) {
  return readRights(account);
}
export function purchasedCommunities(account: string, course: string) {
  return readBundled(account, course);
}
