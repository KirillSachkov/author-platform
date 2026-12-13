import { Pool } from "pg";
import { z } from "zod";
import { createHmac, randomUUID } from "node:crypto";
import {
  isSituation,
  type Situation,
} from "../../../../../packages/contracts/scenarios.js";
const pool = new Pool({ max: 2, connectionTimeoutMillis: 5000 });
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
  await pool.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await pool.query(`DROP ROLE IF EXISTS ${name}`);
  if (create) {
    await pool.query(
      `CREATE ROLE ${name} LOGIN PASSWORD '${databasePassword(id)}'`,
    );
    await pool.query(
      `CREATE DATABASE ${name} OWNER ${name} TEMPLATE template0`,
    );
  }
}
export async function releaseRun(id: string) {
  await pool.query("DELETE FROM stand.scenario_run WHERE id=$1", [id]);
}

const profileLocks = new Pool({ max: 1, allowExitOnIdle: true });
export async function withProfileSpace<T>(
  prepare: boolean,
  start: (id: string, fresh: boolean) => Promise<T>,
) {
  const client = await profileLocks.connect();
  try {
    await client.query("BEGIN");
    const {
      rows: [row],
    } = await client.query<{ id: string; prepared: boolean }>(
      "SELECT id,prepared FROM stand.profile_space FOR UPDATE",
    );
    if (!row || (!row.prepared && !prepare))
      throw Error("Verification profiles need preparation");
    if (!row.prepared) await resetDatabase(row.id, true);
    const result = await start(row.id, !row.prepared);
    await client.query(
      "UPDATE stand.profile_space SET prepared=true WHERE singleton",
    );
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function abandonedTrials() {
  return (await pool.query<{ id: string }>("SELECT id FROM stand.trial_run"))
    .rows;
}
export async function startTrialDatabase(id: string) {
  await pool.query("INSERT INTO stand.trial_run(id) VALUES ($1)", [id]);
  await resetDatabase(id, true);
}
export async function forgetTrial(id: string) {
  await pool.query("DELETE FROM stand.trial_run WHERE id=$1", [id]);
}
