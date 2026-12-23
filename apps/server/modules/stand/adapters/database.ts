import { Pool } from "pg";
import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";
import { z } from "zod";

const pool = guarded(
  new Pool({
    ...poolSettings(2),
    connectionTimeoutMillis: 2000,
    query_timeout: 2500,
  }),
);
export async function readTitle() {
  const result = await pool.query<{ title: unknown }>(
    "SELECT title FROM stand.samples WHERE id = 1",
  );
  return z.string().min(1).parse(result.rows[0]?.title);
}

export async function recordReport(report: { command: string }) {
  const inserted = await pool.query(
    "INSERT INTO stand.check_report(report) VALUES($1) ON CONFLICT ((report->>'command')) DO NOTHING",
    [report],
  );
  if (inserted.rowCount) return true;
  // A concurrent insert can have committed after the INSERT snapshot.
  const same = await pool.query(
    "SELECT FROM stand.check_report WHERE report->>'command'=$1 AND report=$2::jsonb",
    [report.command, report],
  );
  return same.rowCount === 1;
}
export async function checkReports() {
  const { rows } = await pool.query<{ entry: unknown }>(
    `SELECT report || jsonb_build_object('date',(submitted_at AT TIME ZONE 'UTC')::date::text) AS entry FROM stand.check_report ORDER BY id`,
  );
  return rows.map((row) => row.entry);
}
