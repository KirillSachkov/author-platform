import { annotations } from "../../../../../packages/contracts/video-annotations.js";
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
  encrypted_at_init: z.boolean(),
  init_sent: z.boolean(),
  delete_requested: z.boolean(),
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
    let variant = false;
    if (command.action === "video_replace") {
      const current = await client.query(
        "SELECT * FROM materials_video_uploads WHERE material=$1 AND block=$2 AND attached",
        [command.materialId, command.blockId],
      );
      if (!current.rowCount) throw new Error("replacement_conflict");
      const active = attempt.parse(current.rows[0]);
      const pending = await client.query(
        "SELECT * FROM materials_video_uploads WHERE material=$1 AND block=$2 AND replaces=$3 AND fingerprint=$4 AND bytes=$5 AND (attached OR variant)",
        [
          command.materialId,
          command.blockId,
          command.previous,
          command.fingerprint,
          command.bytes,
        ],
      );
      if (pending.rowCount) {
        await client.query("COMMIT");
        return attempt.parse(pending.rows[0]);
      }
      variant = active.id !== command.previous;
      if (variant && active.replaces !== command.previous)
        throw new Error("replacement_conflict");
      if (!variant) {
        if (
          (
            await client.query(
              "SELECT 1 FROM materials_video_uploads WHERE material=$1 AND block=$2 AND variant",
              [command.materialId, command.blockId],
            )
          ).rowCount
        )
          throw new Error("replacement_conflict");
        await client.query(
          "UPDATE materials_video_uploads SET attached=false WHERE id=$1",
          [active.id],
        );
      }
    }
    const result = await client.query(
      "INSERT INTO materials_video_uploads(material,block,project,filename,bytes,fingerprint,replaces,variant,attached) VALUES($1,$2,$3,$4,$5,$6,$7,$8,NOT $8) ON CONFLICT(material,block) WHERE attached DO NOTHING RETURNING *",
      [
        command.materialId,
        command.blockId,
        project,
        command.filename,
        command.bytes,
        command.fingerprint,
        command.action === "video_replace" ? command.previous : null,
        variant,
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
  duration: number | null = null,
) {
  const result = await database.query(
    "UPDATE materials_video_uploads SET external=$2,state=$3,embed=$4,encrypted=$7,expired=expired OR $6,duration_seconds=coalesce($8,duration_seconds),version=version+1 WHERE id=$1 AND version=$5 AND NOT deleting",
    [row.id, external, state, embed, row.version, expired, encrypted, duration],
  );
  return result.rowCount === 1;
}

export async function publicRecording(
  selection:
    | { material: string; block: string; generation: number }
    | { external: string },
) {
  const byExternal = "external" in selection;
  const result = await database.query(
    "SELECT u.*, p.annotations AS published_annotations, edition.generation FROM materials_video_uploads u " +
      "JOIN materials_published_videos p ON p.recording=u.id AND p.material=u.material AND p.block=u.block " +
      "JOIN materials_publications edition ON edition.id=p.material " +
      "WHERE edition.open AND NOT EXISTS (SELECT 1 FROM materials_video_uploads other WHERE other.external=u.external AND other.embed_privacy_state<>'original') AND u.state='ready' AND NOT u.deleting AND u.project=$1 AND " +
      (byExternal
        ? "u.external=$2"
        : "p.material=$2 AND p.block=$3 AND edition.generation=$4"),
    byExternal
      ? [process.env.KINESCOPE_PROJECT_ID, selection.external]
      : [
          process.env.KINESCOPE_PROJECT_ID,
          selection.material,
          selection.block,
          selection.generation,
        ],
  );
  return result.rowCount
    ? attempt
        .extend({
          generation: z.int(),
          published_annotations: annotations.nullable(),
        })
        .parse(result.rows[0])
    : null;
}
export async function detach(
  material: string,
  block: string,
  previous: string,
  version: number,
) {
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query(
      "SELECT 1 FROM materials_drafts WHERE id=$1 AND EXISTS (SELECT 1 FROM jsonb_array_elements(blocks) b WHERE b->>'id'=$2 AND b->'body'->>'kind'='video' AND (b->>'version')::integer=$3 AND b->'alternatives'='[]'::jsonb) FOR UPDATE",
      [material, block, version],
    );
    if (!locked.rowCount) {
      await client.query("ROLLBACK");
      return false;
    }
    const r = await client.query(
      "UPDATE materials_video_uploads SET attached=false WHERE material=$1 AND block=$2 AND id=$3 AND attached AND NOT EXISTS(SELECT 1 FROM materials_video_uploads v WHERE v.material=$1 AND v.block=$2 AND v.variant)",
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
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    // Keep the eligibility check in a fresh statement after any concurrent privacy sync commits.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended(external::text,0)) FROM materials_video_uploads WHERE material=$1 AND id=$2 AND external IS NOT NULL",
      [material, id],
    );
    const r = await client.query(
      `UPDATE materials_video_uploads u SET deleting=true
       WHERE material=$1 AND id=$2 AND NOT attached AND NOT variant
       AND embed_privacy_state NOT IN ('closing','opening')
       AND (external IS NOT NULL OR state='rejected' OR NOT init_sent)
       AND NOT EXISTS(SELECT 1 FROM materials_published_videos p JOIN materials_video_uploads ref ON ref.id=p.recording WHERE ref.id=u.id OR ref.external=u.external)
       AND NOT EXISTS(SELECT 1 FROM materials_video_uploads other WHERE other.external=u.external AND other.id<>u.id
         AND (other.attached OR other.variant OR other.embed_privacy_state IN ('closing','opening')))
       RETURNING u.*`,
      [material, id],
    );
    const candidate = r.rowCount
      ? attempt.extend({ deleted: z.boolean() }).parse(r.rows[0])
      : null;
    await client.query("COMMIT");
    return candidate;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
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
      "SELECT id,filename FROM materials_video_uploads WHERE material=$1 AND NOT attached AND NOT variant AND NOT deleted ORDER BY filename,id",
      [material],
    )
  ).rows;
}

export async function publishedRecordings() {
  const result = await database.query(
    "SELECT u.* FROM materials_published_videos p JOIN materials_video_uploads u ON u.id=p.recording ORDER BY u.id",
  );
  return attempt.array().parse(result.rows);
}

export async function recordingById(id: string) {
  const r = await database.query(
    "SELECT * FROM materials_video_uploads WHERE id=$1 AND NOT deleting",
    [id],
  );
  return r.rowCount ? attempt.parse(r.rows[0]) : undefined;
}
export async function variants(material: string) {
  return (
    await database.query<{ id: string; block: string; filename: string }>(
      "SELECT id,block,filename FROM materials_video_uploads u WHERE material=$1 AND (variant OR (attached AND EXISTS(SELECT 1 FROM materials_video_uploads v WHERE v.material=u.material AND v.block=u.block AND v.variant))) ORDER BY block,id",
      [material],
    )
  ).rows;
}
export async function resolveVariant(
  material: string,
  block: string,
  id: string,
  version: number,
) {
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query(
      "SELECT id FROM materials_drafts WHERE id=$1 AND version=$2 FOR UPDATE",
      [material, version],
    );
    const chosen = await client.query(
      "SELECT id FROM materials_video_uploads WHERE material=$1 AND block=$2 AND id=$3 AND (attached OR variant) AND EXISTS(SELECT 1 FROM materials_video_uploads WHERE material=$1 AND block=$2 AND variant)",
      [material, block, id],
    );
    if (!locked.rowCount || !chosen.rowCount) {
      await client.query("ROLLBACK");
      return false;
    }
    await client.query(
      "UPDATE materials_video_uploads SET attached=false,variant=false WHERE material=$1 AND block=$2 AND (attached OR variant)",
      [material, block],
    );
    await client.query(
      "UPDATE materials_video_uploads SET attached=true WHERE id=$1",
      [id],
    );
    await client.query(
      "UPDATE materials_drafts SET version=version+1 WHERE id=$1",
      [material],
    );
    await client.query("COMMIT");
    return true;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
export async function deletionRequested(id: string) {
  await database.query(
    "UPDATE materials_video_uploads SET delete_requested=true WHERE id=$1 AND deleting",
    [id],
  );
}
export async function claimInit(id: string, encrypted: boolean) {
  const r = await database.query(
    "UPDATE materials_video_uploads SET init_sent=true,encrypted_at_init=$2 WHERE id=$1 AND NOT init_sent AND NOT deleting AND (attached OR variant) RETURNING id",
    [id, encrypted],
  );
  return r.rowCount === 1;
}
