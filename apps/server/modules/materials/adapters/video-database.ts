import { z } from "zod";
import { database } from "./database.js";
import {
  videoState,
  type VideoState,
} from "../../../../../packages/contracts/video.js";
import type { MaterialCommand } from "../../../../../packages/contracts/materials.js";

const attempt = z.object({
  id: z.uuid(),
  material: z.uuid(),
  block: z.uuid(),
  project: z.uuid(),
  filename: z.string(),
  bytes: z.coerce.number().int().positive(),
  fingerprint: z.string(),
  state: videoState,
  external: z.uuid().nullable(),
  endpoint: z.string().nullable(),
  expired: z.boolean(),
  embed: z.string().nullable(),
  version: z.int(),
});
export type Attempt = z.infer<typeof attempt>;
export type Start = Extract<MaterialCommand, { action: "video_start" }>;
export async function reserve(command: Start, project: string) {
  const result = await database.query(
    "INSERT INTO materials_video_uploads(material,block,project,filename,bytes,fingerprint) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT(material,block) DO NOTHING RETURNING *",
    [
      command.materialId,
      command.blockId,
      project,
      command.filename,
      command.bytes,
      command.fingerprint,
    ],
  );
  return result.rowCount ? attempt.parse(result.rows[0]) : undefined;
}
export async function findAttempt(material: string, block: string) {
  const result = await database.query(
    "SELECT * FROM materials_video_uploads WHERE material=$1 AND block=$2",
    [material, block],
  );
  return result.rowCount ? attempt.parse(result.rows[0]) : undefined;
}
export async function findExternal(project: string, external: string) {
  const result = await database.query(
    "SELECT * FROM materials_video_uploads WHERE project=$1 AND external=$2",
    [project, external],
  );
  return result.rowCount ? attempt.parse(result.rows[0]) : undefined;
}
export async function saveInit(
  row: Attempt,
  external: string | null,
  endpoint: string | null,
) {
  // A status check may have already recovered this exact recording by its unique title.
  await database.query(
    "UPDATE materials_video_uploads SET external=$2, endpoint=$3, state=CASE WHEN state='unknown' THEN $4 ELSE state END, version=version+1 WHERE id=$1 AND (external IS NULL OR external=$2)",
    [row.id, external, endpoint, external ? "uploading" : "rejected"],
  );
}
export async function confirm(
  row: Attempt,
  external: string,
  state: VideoState,
  embed: string | null,
  expired: boolean,
) {
  const result = await database.query(
    "UPDATE materials_video_uploads SET external=$2,state=$3,embed=$4,expired=expired OR $6,version=version+1 WHERE id=$1 AND version=$5",
    [row.id, external, state, embed, row.version, expired],
  );
  return result.rowCount === 1;
}
