import { Pool } from "pg";
const db = new Pool({ allowExitOnIdle: true });
export async function hasCourseGrant(accountId: string, courseIds: string[]) {
  return (
    (
      await db.query(
        "SELECT 1 FROM access_course_grants WHERE account_id=$1 AND course_id=ANY($2::uuid[]) AND (expires_at IS NULL OR expires_at>now()) LIMIT 1",
        [accountId, courseIds],
      )
    ).rowCount === 1
  );
}
export async function activeCourses(account: string) {
  return (
    await db.query<{ course_id: string }>(
      "SELECT course_id FROM access_course_grants WHERE account_id=$1 AND (expires_at IS NULL OR expires_at>now())",
      [account],
    )
  ).rows.map((r) => r.course_id);
}
