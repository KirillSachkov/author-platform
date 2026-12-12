import { Pool } from "pg";
import { z } from "zod";

const pool = new Pool({ connectionTimeoutMillis: 2000, query_timeout: 2500 });
export async function readTitle() {
  const result = await pool.query<{ title: unknown }>(
    "SELECT title FROM stand.samples WHERE id = 1",
  );
  return z.string().min(1).parse(result.rows[0]?.title);
}

export async function recordReport(report: object) {
  await pool.query("INSERT INTO stand.check_report(report) VALUES($1)", [
    report,
  ]);
}
export async function checkReports() {
  const { rows } = await pool.query<{ entry: unknown }>(
    `SELECT report || jsonb_build_object('date',(submitted_at AT TIME ZONE 'UTC')::date::text) AS entry FROM stand.check_report ORDER BY id`,
  );
  return rows.map((row) => row.entry);
}
