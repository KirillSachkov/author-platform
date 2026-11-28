import { activeCourses } from "./adapters/database.js";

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
export { grantPurchase } from "./adapters/database.js";
