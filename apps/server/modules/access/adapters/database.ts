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
