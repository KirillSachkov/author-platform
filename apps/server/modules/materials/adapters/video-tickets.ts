import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { annotations } from "../../../../../packages/contracts/video-annotations.js";
import { providerAddress } from "../../../../../packages/contracts/video-result.js";
import { playbackAvailable } from "../protection.js";
import { database } from "./database.js";

type Viewer = {
  account: string;
  session: string;
  course: string | null;
  draft: boolean;
};

// A published player can renew licences throughout a lesson. Drafts and
// the experimental profile retain the short, two-request preview permit.
function lessonPlayback(draft: boolean) {
  return !draft && process.env.KINESCOPE_DRM_MODE === "standard";
}

function digest(token: string) {
  return createHash("sha256").update(token).digest();
}

const recording = z.object({
  id: z.uuid(),
  project: z.uuid(),
  external: z.uuid(),
  encrypted: z.literal(true),
  embed: z.string(),
  notes: annotations.nullable(),
});

// Both issuance and each license request resolve the current binding. A draft
// replacement must leave the published recording playable until publication.
async function current(
  draft: boolean,
  material: string,
  block: string,
  generation: number,
) {
  const result = await database.query(
    `SELECT u.id,u.project,u.external,u.encrypted,u.embed,
       CASE WHEN $3 THEN u.annotations ELSE p.annotations END AS notes
     FROM materials_video_uploads u
     JOIN materials_drafts d ON d.id=u.material
     LEFT JOIN materials_published_videos p ON p.material=u.material
       AND p.block=u.block AND p.recording=u.id
     LEFT JOIN materials_publications e ON e.id=p.material
     WHERE u.material=$1 AND u.block=$2 AND u.project=$5 AND u.encrypted
       AND u.state='ready' AND NOT u.deleting AND NOT u.deleted AND NOT u.delete_requested
       AND u.embed_privacy_state='original'
       AND CASE WHEN $3 THEN u.attached AND d.blocks @> jsonb_build_array(
         jsonb_build_object('id',u.block,'body',jsonb_build_object('kind','video')))
       ELSE NOT e.open AND e.generation=$4 END`,
    [material, block, draft, generation, process.env.KINESCOPE_STRICT_PROJECT],
  );
  if (result.rowCount !== 1) return null;
  const row = recording.safeParse(result.rows[0]);
  return row.success && playbackAvailable(row.data, false) ? row.data : null;
}

export async function createTicket(
  viewer: Viewer,
  material: string,
  block: string,
  generation: number,
) {
  const row = await current(viewer.draft, material, block, generation);
  if (!row) return null;
  const embed = new URL(providerAddress(row.embed, "embed"));
  embed.search = "";
  const token = "v2." + randomBytes(32).toString("base64url");
  await database.query(
    `WITH expired AS (
       DELETE FROM materials_video_tickets WHERE expires_at <= now()
     )
     INSERT INTO materials_video_tickets
       (digest,account,session_id,course,draft,material,block,generation,recording,external,expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,clock_timestamp()+$11::interval)`,
    [
      digest(token),
      viewer.account,
      viewer.session,
      viewer.course,
      viewer.draft,
      material,
      block,
      generation,
      row.id,
      row.external,
      lessonPlayback(viewer.draft) ? "24 hours" : "60 seconds",
    ],
  );
  return {
    token,
    embed: embed.href,
    recording: row.id,
    ...(row.notes ? { annotations: row.notes } : {}),
  };
}

export async function readTicket(token: string, external: string) {
  if (
    !/^v2\.[A-Za-z0-9_-]{43}$/.test(token) ||
    !z.uuid().safeParse(external).success
  )
    return null;
  const key = digest(token);
  const result = await database.query<
    Viewer & {
      material: string;
      block: string;
      generation: number;
      recording: string;
    }
  >(
    `SELECT account,session_id AS session,course,draft,material,block,generation,recording
     FROM materials_video_tickets
     WHERE digest=$1 AND external=$2 AND expires_at>clock_timestamp()`,
    [key, external],
  );
  const ticket = result.rows[0];
  if (!ticket) return null;
  if (!lessonPlayback(ticket.draft)) {
    const reserved = await database.query(
      `UPDATE materials_video_tickets SET callbacks=callbacks+1
       WHERE digest=$1 AND expires_at>clock_timestamp() AND callbacks<2`,
      [key],
    );
    if (!reserved.rowCount) return null;
  }
  const { recording: id, block, ...scope } = ticket;
  const row = await current(
    scope.draft,
    scope.material,
    block,
    scope.generation,
  );
  return row?.id === id && row.external === external ? scope : null;
}

export async function closedRecordingId(
  material: string,
  block: string,
  generation: number,
): Promise<string | null> {
  return (await current(false, material, block, generation))?.id ?? null;
}
