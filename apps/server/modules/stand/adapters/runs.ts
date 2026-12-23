import { Pool } from "pg";
import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";
import { z } from "zod";
import { createHmac, randomUUID } from "node:crypto";
import {
  isSituation,
  type Situation,
} from "../../../../../packages/contracts/scenarios.js";
const pool = guarded(new Pool(poolSettings(1)));
// Only a local stand names a role that may create a database for a scenario.
const admin = guarded(
  new Pool({
    ...poolSettings(1),
    user: process.env.SCENARIO_ADMIN || process.env.PGUSER,
  }),
);
export type Run = {
  id: string;
  owner_id: string;
  situation: Situation;
  cutover: string | null;
  phase: "creating" | "active" | "cleaning";
};
export async function currentRun() {
  const row = (
    await pool.query<Run>(
      "SELECT id,owner_id,situation,phase,cutover::text FROM stand.scenario_run",
    )
  ).rows[0];
  if (
    row &&
    (!z.uuid().safeParse(row.id).success || !isSituation(row.situation))
  )
    throw Error("Invalid run record");
  return row;
}
export async function reserveRun(
  owner: string,
  situation: Situation,
  cutover: string | null = null,
) {
  await pool.query(
    "INSERT INTO stand.scenario_run (id,owner_id,situation,phase,cutover) VALUES ($1,$2,$3,'creating',$4) ON CONFLICT DO NOTHING",
    [randomUUID(), owner, situation, cutover],
  );
  return (await currentRun())!;
}
export async function setPhase(id: string, phase: Run["phase"]) {
  await pool.query("UPDATE stand.scenario_run SET phase=$2 WHERE id=$1", [
    id,
    phase,
  ]);
}
export function databaseName(id: string) {
  return "scenario_" + z.uuid().parse(id).replaceAll("-", "");
}
export function databasePassword(id: string) {
  return createHmac("sha256", process.env.BETTER_AUTH_SECRET!)
    .update("scenario-database:" + id)
    .digest("hex");
}
export async function resetDatabase(id: string, create: boolean) {
  const name = databaseName(id);
  await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.query(`DROP ROLE IF EXISTS ${name}`);
  if (create) {
    await admin.query(
      `CREATE ROLE ${name} LOGIN PASSWORD '${databasePassword(id)}'`,
    );
    await admin.query(
      `CREATE DATABASE ${name} OWNER ${name} TEMPLATE template0`,
    );
  }
}
export async function releaseRun(id: string) {
  await pool.query("DELETE FROM stand.scenario_run WHERE id=$1", [id]);
}
