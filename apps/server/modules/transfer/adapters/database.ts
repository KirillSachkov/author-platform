import { Pool } from "pg";
import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";

const database = guarded(new Pool(poolSettings(2)));

export async function resolveFormerLesson(slug: string) {
  const { rows } = await database.query<{ material: string }>(
    "SELECT material FROM transfer_alias WHERE slug=$1",
    [slug],
  );
  return rows[0] ?? null;
}
