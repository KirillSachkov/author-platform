import { Pool } from "pg";
import { z } from "zod";

const pool = new Pool({ connectionTimeoutMillis: 2000, query_timeout: 2500 });
export async function readTitle() {
  const result = await pool.query<{ title: unknown }>(
    "SELECT title FROM stand.samples WHERE id = 1",
  );
  return z.string().min(1).parse(result.rows[0]?.title);
}
