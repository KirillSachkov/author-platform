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
  encrypted: z.boolean(),
  replaces: z.uuid().nullable(),
});
export type Attempt = z.infer<typeof attempt>;
export type Start = Extract<
  MaterialCommand,
  { action: "video_start" | "video_replace" }
>;
export async function reserve(command: Start, project: string) {
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query(
      "SELECT 1 FROM materials_drafts WHERE id=$1 AND blocks @> $2::jsonb FOR UPDATE",
      [
        command.materialId,
        JSON.stringify([{ id: command.blockId, body: { kind: "video" } }]),
      ],
    );
    if (!locked.rowCount) throw new Error("video_block_missing");
    if (command.action === "video_replace") {
      const detached = await client.query(
        "UPDATE materials_video_uploads SET attached=false WHERE id=$1 AND material=$2 AND block=$3 AND attached",
        [command.previous, command.materialId, command.blockId],
      );
      if (!detached.rowCount) throw new Error("replacement_conflict");
    }
    const result = await client.query(
      "INSERT INTO materials_video_uploads(material,block,project,filename,bytes,fingerprint,replaces) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(material,block) WHERE attached DO NOTHING RETURNING *",
      [
        command.materialId,
        command.blockId,
        project,
        command.filename,
        command.bytes,
        command.fingerprint,
        command.action === "video_replace" ? command.previous : null,
      ],
    );
    if (result.rowCount)
      await client.query(
        "UPDATE materials_drafts SET version=version+1 WHERE id=$1",
        [command.materialId],
      );
    await client.query("COMMIT");
    return result.rowCount ? attempt.parse(result.rows[0]) : undefined;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
export async function findAttempt(material: string, block: string) {
  const result = await database.query(
    "SELECT * FROM materials_video_uploads WHERE material=$1 AND block=$2 AND attached",
    [material, block],
  );
  return result.rowCount ? attempt.parse(result.rows[0]) : undefined;
}
export async function findExternal(project: string, external: string) {
  const result = await database.query(
    "SELECT * FROM materials_video_uploads WHERE project=$1 AND external=$2 AND NOT deleting",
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
    "UPDATE materials_video_uploads SET external=$2, endpoint=$3, state=CASE WHEN state='unknown' THEN $4 ELSE state END, version=version+1 WHERE id=$1 AND NOT deleting AND (external IS NULL OR external=$2)",
    [row.id, external, endpoint, external ? "uploading" : "rejected"],
  );
}
export async function confirm(
  row: Attempt,
  external: string,
  state: VideoState,
  embed: string | null,
  expired: boolean,
  encrypted: boolean,
) {
  const result = await database.query(
    "UPDATE materials_video_uploads SET external=$2,state=$3,embed=$4,encrypted=$7,expired=expired OR $6,version=version+1 WHERE id=$1 AND version=$5 AND NOT deleting",
    [row.id, external, state, embed, row.version, expired, encrypted],
  );
  return result.rowCount === 1;
}

export async function editionRecording(
  material: string,
  block: string,
  preview: boolean,
  generation?: number,
) {
  const source = preview
    ? "JOIN materials_drafts d ON d.id=u.material WHERE u.attached AND d.blocks @> $3::jsonb"
    : "JOIN materials_published_videos p ON p.recording=u.id JOIN materials_publications edition ON edition.id=p.material WHERE edition.generation=$3 AND p.material=$1 AND p.block=$2";
  const result = await database.query(
    "SELECT u.* FROM materials_video_uploads u " +
      source +
      " AND u.material=$1 AND u.block=$2 AND u.state='ready' AND NOT u.deleting",
    preview
      ? [
          material,
          block,
          JSON.stringify([{ id: block, body: { kind: "video" } }]),
        ]
      : [material, block, generation],
  );
  return result.rowCount ? attempt.parse(result.rows[0]) : null;
}
export async function detach(
  material: string,
  block: string,
  previous: string,
) {
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT id FROM materials_drafts WHERE id=$1 FOR UPDATE",
      [material],
    );
    const r = await client.query(
      "UPDATE materials_video_uploads SET attached=false WHERE material=$1 AND block=$2 AND id=$3 AND attached",
      [material, block, previous],
    );
    if (r.rowCount)
      await client.query(
        "UPDATE materials_drafts SET version=version+1, blocks=coalesce((SELECT jsonb_agg(b ORDER BY ord) FROM jsonb_array_elements(blocks) WITH ORDINALITY a(b,ord) WHERE NOT (b->>'id'=$2 AND b->'body'->>'kind'='video')), '[]'::jsonb) WHERE id=$1",
        [material, block],
      );
    await client.query("COMMIT");
    return r.rowCount === 1;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
export async function reserveDeletion(material: string, id: string) {
  const r = await database.query(
    "UPDATE materials_video_uploads u SET deleting=true WHERE material=$1 AND id=$2 AND NOT attached AND NOT EXISTS(SELECT 1 FROM materials_published_videos p WHERE p.recording=u.id) RETURNING u.*",
    [material, id],
  );
  return r.rowCount
    ? attempt.extend({ deleted: z.boolean() }).parse(r.rows[0])
    : null;
}
export async function markDeleted(id: string) {
  await database.query(
    "UPDATE materials_video_uploads SET deleted=true,endpoint=NULL,embed=NULL WHERE id=$1 AND deleting",
    [id],
  );
}
export async function detachedRecordings(material: string) {
  return (
    await database.query<{ id: string; filename: string }>(
      "SELECT id,filename FROM materials_video_uploads WHERE material=$1 AND NOT attached AND NOT deleted ORDER BY filename,id",
      [material],
    )
  ).rows;
}
