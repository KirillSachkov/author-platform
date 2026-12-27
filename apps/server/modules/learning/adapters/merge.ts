import type { AccountPair } from "../../../../../packages/runtime/account-merge.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";

export async function planMerge(
  query: TransactionQuery,
  { source, destination }: AccountPair,
) {
  const ids = [source, destination];
  for (const id of [...ids].sort())
    await query("SELECT pg_advisory_xact_lock(hashtextextended($1,62))", [id]);
  const {
    rows: [counts],
  } = await query<{ lessons: number; bookmarks: number; facts: string }>(
    `
    WITH lessons AS (
      SELECT material,completed,account_id FROM learning_lessons
      WHERE account_id IN ($1,$2) FOR UPDATE
    ), resources AS (
      SELECT resource_id,account_id FROM learning_resource_bookmarks
      WHERE account_id IN ($1,$2) FOR UPDATE
    ), saved AS (
      SELECT material_id,account_id FROM learning_bookmarks
      WHERE account_id IN ($1,$2) FOR UPDATE
    )
    SELECT (SELECT count(DISTINCT material)::int FROM lessons WHERE completed) AS lessons,
           (SELECT count(DISTINCT material_id)::int FROM saved)+(SELECT count(DISTINCT resource_id)::int FROM resources) AS bookmarks,
           jsonb_build_array(
             (SELECT jsonb_agg(r ORDER BY resource_id,account_id) FROM resources r),
             (SELECT jsonb_agg(l ORDER BY material,account_id) FROM lessons l),
             (SELECT jsonb_agg(b ORDER BY material_id,account_id) FROM saved b)
           )::text AS facts`,
    ids,
  );
  if (!counts) throw new Error("Missing progress summary");
  return {
    ...counts,
    async apply() {
      await query(
        `WITH moved AS (DELETE FROM learning_resource_bookmarks WHERE account_id=$1 RETURNING resource_id)
        INSERT INTO learning_resource_bookmarks(account_id, resource_id)
        SELECT $2,resource_id FROM moved ON CONFLICT DO NOTHING`,
        ids,
      );
      // A completion wins over a blank visit. Resume the newest lesson visit
      // but never keep its old browser's write capability.
      await query(
        `WITH moved AS (DELETE FROM learning_lessons WHERE account_id=$1 RETURNING *)
        INSERT INTO learning_lessons AS l(account_id,material,completed,last_block,last_course,updated_at)
        SELECT $2,material,completed,last_block,last_course,updated_at FROM moved
        ON CONFLICT(account_id,material) DO UPDATE SET completed=l.completed OR excluded.completed,
        last_block=CASE WHEN excluded.updated_at>l.updated_at THEN excluded.last_block ELSE l.last_block END,
        last_course=CASE WHEN excluded.updated_at>l.updated_at THEN excluded.last_course ELSE l.last_course END,
        updated_at=greatest(l.updated_at,excluded.updated_at), visit=NULL`,
        ids,
      );
      await query(
        "UPDATE learning_lessons SET visit=NULL WHERE account_id=$1 AND visit IS NOT NULL",
        [destination],
      );
      await query(
        `WITH moved AS (DELETE FROM learning_positions WHERE account_id=$1 RETURNING *)
        INSERT INTO learning_positions AS p(account_id,recording,seconds)
        SELECT $2,recording,seconds FROM moved
        ON CONFLICT(account_id,recording) DO UPDATE SET seconds=greatest(p.seconds,excluded.seconds)`,
        ids,
      );
      await query(
        `WITH moved AS (DELETE FROM learning_bookmarks WHERE account_id=$1 RETURNING *)
        INSERT INTO learning_bookmarks AS b(account_id,material_id,saved_at)
        SELECT $2,material_id,saved_at FROM moved
        ON CONFLICT(account_id,material_id) DO UPDATE SET saved_at=greatest(b.saved_at,excluded.saved_at)`,
        ids,
      );
      await query(
        `WITH moved AS (DELETE FROM learning_course_visits WHERE account_id=$1 RETURNING *)
        INSERT INTO learning_course_visits AS v(account_id,course,material,visited_at)
        SELECT $2,course,material,visited_at FROM moved
        ON CONFLICT(account_id,course,material) DO UPDATE SET visited_at=greatest(v.visited_at,excluded.visited_at)`,
        ids,
      );
      await query(
        `WITH moved AS (DELETE FROM learning_course_completions WHERE account_id=$1 RETURNING *)
        INSERT INTO learning_course_completions AS c(account_id,course,completed_at,materials)
        SELECT $2,course,completed_at,materials FROM moved
        ON CONFLICT(account_id,course) DO UPDATE SET completed_at=excluded.completed_at,materials=excluded.materials
        WHERE excluded.completed_at<c.completed_at`,
        ids,
      );
    },
  };
}
