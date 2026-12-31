import { Pool } from "pg";
import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import type { PositionUpdate } from "../position.js";
import {
  lockCurrentAccount,
  withCurrentAccount,
} from "../../identity/index.js";
const db = guarded(new Pool(poolSettings(5)));
export async function activity(
  account: string,
  query: TransactionQuery = db.query.bind(db),
  ids: string[] | null = null,
) {
  return (
    await query<{
      material: string;
      completed: boolean;
      last_block: string | null;
      last_course: string | null;
    }>(
      "SELECT material,completed,last_block,last_course FROM learning_lessons WHERE account_id=$1 AND ($2::uuid[] IS NULL OR material=ANY($2)) ORDER BY updated_at DESC, material",
      [account, ids],
    )
  ).rows;
}
export async function completed(account: string, material: string) {
  return (
    (
      await db.query(
        "SELECT 1 FROM learning_lessons WHERE account_id=$1 AND material=$2 AND completed",
        [account, material],
      )
    ).rowCount === 1
  );
}
export interface CompletionCourse {
  id: string;
  materials: string[];
  required: string[];
}
async function completions(
  account: string,
  query: TransactionQuery,
  ids: string[] | null,
) {
  return (
    await query<{ course: string; completed_at: Date; materials: string[] }>(
      "SELECT course,completed_at,materials FROM learning_course_completions WHERE account_id=$1 AND ($2::uuid[] IS NULL OR course=ANY($2))",
      [account, ids],
    )
  ).rows;
}
export async function mark(
  account: string,
  material: string,
  value: boolean,
  readComposition: (query: TransactionQuery) => Promise<CompletionCourse[]>,
) {
  return withCurrentAccount(account, async (query) => {
    await query("SELECT pg_advisory_xact_lock(hashtextextended($1,62))", [
      account,
    ]);
    const change = await query(
      `INSERT INTO learning_lessons(account_id,material,completed) VALUES($1,$2,$3)
       ON CONFLICT(account_id,material) DO UPDATE SET completed=EXCLUDED.completed,updated_at=now()
       WHERE learning_lessons.completed IS DISTINCT FROM EXCLUDED.completed RETURNING 1`,
      [account, material, value],
    );
    if (value && change.rows.length) {
      for (const course of await readComposition(query)) {
        await query(
          `INSERT INTO learning_course_completions(account_id,course,materials)
           SELECT $1,$2,$3::uuid[] WHERE NOT EXISTS (
             SELECT unnest($4::uuid[]) EXCEPT
             SELECT material FROM learning_lessons WHERE account_id=$1 AND completed
           ) ON CONFLICT DO NOTHING`,
          [account, course.id, course.materials, course.required],
        );
      }
    }
  });
}
export async function positions(account: string, recordings: string[]) {
  const { rows } = await db.query<{ recording: string; seconds: number }>(
    "SELECT recording,seconds FROM learning_positions WHERE account_id=$1 AND recording=ANY($2::uuid[])",
    [account, recordings],
  );
  return new Map(rows.map((row) => [row.recording, row.seconds]));
}
export async function position(account: string, recording: string) {
  return (
    (
      await db.query<{ seconds: number }>(
        "SELECT seconds FROM learning_positions WHERE account_id=$1 AND recording=$2",
        [account, recording],
      )
    ).rows[0]?.seconds ?? 0
  );
}
async function courseVisits(
  account: string,
  query: TransactionQuery,
  ids: string[] | null,
) {
  return (
    await query<{ course: string; material: string; visited_at: Date }>(
      "SELECT course,material,visited_at FROM learning_course_visits WHERE account_id=$1 AND ($2::uuid[] IS NULL OR course=ANY($2)) ORDER BY visited_at DESC,material",
      [account, ids],
    )
  ).rows;
}
export async function visit(
  account: string,
  material: string,
  course: string | null,
  visitId: string,
) {
  return withCurrentAccount(account, (query) =>
    query(
      `WITH current_lesson AS (
 INSERT INTO learning_lessons(account_id,material,last_course,visit) VALUES($1,$2,$3,$4)
 ON CONFLICT(account_id,material) DO UPDATE SET last_course=EXCLUDED.last_course, visit=EXCLUDED.visit,updated_at=now())
 INSERT INTO learning_course_visits(account_id,course,material)
 SELECT $1,$3,$2 WHERE $3::uuid IS NOT NULL
 ON CONFLICT(account_id,course,material) DO UPDATE SET visited_at=clock_timestamp()`,
      [account, material, course, visitId],
    ),
  );
}
export async function savePosition({
  account,
  material,
  block,
  recording,
  seconds,
  visitId,
}: PositionUpdate) {
  const result = await db.query(
    `WITH active_visit AS (
 UPDATE learning_lessons SET last_block=$3 WHERE account_id=$1 AND material=$2 AND visit=$6 RETURNING account_id)
 INSERT INTO learning_positions(account_id,recording,seconds) SELECT account_id,$4,$5 FROM active_visit
 ON CONFLICT(account_id,recording) DO UPDATE SET seconds=EXCLUDED.seconds`,
    [account, material, block, recording, seconds, visitId],
  );
  return result.rowCount === 1;
}

export async function courseHistory(
  account: string,
  scope?: { courses: string[]; materials: string[] },
) {
  const client = await db.connect();
  try {
    await client.query(
      "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    const query: TransactionQuery = client.query.bind(client);
    const lessons = await activity(account, query, scope?.materials ?? null);
    const visits = await courseVisits(account, query, scope?.courses ?? null);
    const dates = await completions(account, query, scope?.courses ?? null);
    await client.query("COMMIT");
    return { lessons, visits, completions: dates };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function bookmarks(account: string) {
  return (
    await db.query<{ material_id: string; saved_at: Date }>(
      "SELECT material_id,saved_at FROM learning_bookmarks WHERE account_id=$1 ORDER BY saved_at DESC,material_id",
      [account],
    )
  ).rows;
}
export async function setBookmark(
  account: string,
  material: string,
  saved: boolean,
) {
  return withCurrentAccount(account, (query) =>
    query(
      saved
        ? "INSERT INTO learning_bookmarks(account_id,material_id) VALUES ($1,$2) ON CONFLICT DO NOTHING"
        : "DELETE FROM learning_bookmarks WHERE account_id=$1 AND material_id=$2",
      [account, material],
    ),
  );
}

export async function savedResources(account: string) {
  const { rows } = await db.query<{ resource_id: string }>(
    "SELECT resource_id FROM learning_resource_bookmarks WHERE account_id=$1",
    [account],
  );
  return new Set(rows.map((r) => r.resource_id));
}
export async function saveResourceBookmark(
  account: string,
  id: string,
  saved: boolean,
  transaction?: TransactionQuery,
) {
  const write = (query: TransactionQuery) =>
    query(
      saved
        ? "INSERT INTO learning_resource_bookmarks(account_id,resource_id) VALUES ($1,$2) ON CONFLICT DO NOTHING"
        : "DELETE FROM learning_resource_bookmarks WHERE account_id=$1 AND resource_id=$2",
      [account, id],
    );
  if (!transaction) return withCurrentAccount(account, write);
  if (!(await lockCurrentAccount(transaction, account))) return false;
  await write(transaction);
  return true;
}
