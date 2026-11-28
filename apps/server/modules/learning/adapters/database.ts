import { Pool } from "pg";
const db = new Pool({ allowExitOnIdle: true });
export async function activity(account: string) {
  return (
    await db.query<{
      material: string;
      completed: boolean;
      last_block: string | null;
    }>(
      "SELECT material,completed,last_block FROM learning_lessons WHERE account_id=$1 ORDER BY updated_at DESC, material",
      [account],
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
export async function mark(account: string, material: string, value: boolean) {
  await db.query(
    "INSERT INTO learning_lessons(account_id,material,completed) VALUES($1,$2,$3) ON CONFLICT(account_id,material) DO UPDATE SET completed=EXCLUDED.completed, updated_at=now()",
    [account, material, value],
  );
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
export async function savePosition(
  account: string,
  material: string,
  block: string,
  recording: string,
  seconds: number,
) {
  await db.query(
    `WITH saved AS (
 INSERT INTO learning_positions(account_id,recording,seconds) VALUES($1,$4,$5)
 ON CONFLICT(account_id,recording) DO UPDATE SET seconds=EXCLUDED.seconds)
 INSERT INTO learning_lessons(account_id,material,last_block) VALUES($1,$2,$3)
 ON CONFLICT(account_id,material) DO UPDATE SET last_block=EXCLUDED.last_block, updated_at=now()`,
    [account, material, block, recording, seconds],
  );
}
