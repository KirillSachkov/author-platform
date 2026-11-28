import { Pool } from "pg";
const db = new Pool({ allowExitOnIdle: true });
export async function hasCourseGrant(accountId: string, courseId: string) {
  return (
    (
      await db.query(
        "SELECT 1 FROM access_course_grants WHERE account_id=$1 AND course_id=$2 AND (expires_at IS NULL OR expires_at>now())",
        [accountId, courseId],
      )
    ).rowCount === 1
  );
}
