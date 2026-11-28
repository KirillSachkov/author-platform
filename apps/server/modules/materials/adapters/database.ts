import { Pool } from "pg";
import {
  draft,
  type Draft,
} from "../../../../../packages/contracts/materials.js";

export const database = new Pool({
  connectionTimeoutMillis: 3000,
  allowExitOnIdle: true,
});
export async function createDraft(title: string) {
  const row = draft.parse(
    (
      await database.query(
        "INSERT INTO materials_drafts(title) VALUES ($1) RETURNING *",
        [title],
      )
    ).rows[0],
  );
  return row;
}
export async function getDraft(id: string) {
  const result = await database.query(
    "SELECT * FROM materials_drafts WHERE id=$1",
    [id],
  );
  return result.rowCount ? draft.parse(result.rows[0]) : undefined;
}
export async function listDrafts() {
  return (
    await database.query("SELECT * FROM materials_drafts ORDER BY title,id")
  ).rows.map((row) => draft.parse(row));
}
export async function changeDraft(id: string, apply: (row: Draft) => number) {
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      "SELECT * FROM materials_drafts WHERE id=$1 FOR UPDATE",
      [id],
    );
    const row = result.rowCount ? draft.parse(result.rows[0]) : undefined;
    const status = row ? apply(row) : 404;
    if (row && (status === 200 || status === 409))
      await client.query("UPDATE materials_drafts SET blocks=$2 WHERE id=$1", [
        id,
        JSON.stringify(row.blocks),
      ]);
    await client.query("COMMIT");
    return { row, status };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
