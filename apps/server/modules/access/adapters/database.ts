import { Pool } from "pg";
const db = new Pool({ allowExitOnIdle: true });
export async function activeCourses(account: string) {
  return (
    await db.query<{ course_id: string }>(
      "SELECT course_id FROM access_course_grants WHERE account_id=$1 AND (expires_at IS NULL OR expires_at>now())",
      [account],
    )
  ).rows.map((r) => r.course_id);
}
