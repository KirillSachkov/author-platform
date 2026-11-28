import { z } from "zod";
import { database } from "./database.js";
import {
  readPrivacy,
  confirmPrivacy,
  embedPrivacy,
  requestedDeletionMissing,
} from "./embed-privacy.js";

const work = z.object({
  id: z.uuid(),
  project: z.uuid(),
  external: z.uuid(),
  embed_privacy_before: embedPrivacy.nullable(),
  deleted: z.boolean(),
  delete_requested: z.boolean(),
});

async function synchronize(external: string, signal: AbortSignal) {
  const client = await database.connect();
  try {
    // Commit the original settings before sending a request whose result can be lost.
    for (;;) {
      signal.throwIfAborted();
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='3s'");
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [external],
      );
      const pending = await client.query(
        "SELECT id FROM materials_video_uploads WHERE external=$1 AND embed_privacy_state IN ('closing','opening') ORDER BY id FOR UPDATE",
        [external],
      );
      if (!pending.rowCount) {
        await client.query("COMMIT");
        return;
      }
      // Historical placements can carry another project's local ID for the same external video.
      const owner = await client.query(
        "SELECT id,project,external,embed_privacy_before,deleted,delete_requested FROM materials_video_uploads WHERE external=$1 AND project=$2 AND NOT encrypted AND (NOT deleted OR delete_requested) FOR UPDATE",
        [external, process.env.KINESCOPE_PROJECT_ID ?? null],
      );
      const row = work.parse(owner.rows[0]);
      if (
        row.deleted ||
        (row.delete_requested && (await requestedDeletionMissing(row, signal)))
      ) {
        if (!row.deleted)
          await client.query(
            "UPDATE materials_video_uploads SET deleted=true,endpoint=NULL,embed=NULL WHERE id=$1 AND deleting AND delete_requested",
            [row.id],
          );

        // A confirmed provider deletion also revokes the old embed of each imported placement.
        await client.query(
          "UPDATE materials_video_uploads SET embed_privacy_state='original',embed_privacy_request=NULL,embed_privacy_before=NULL WHERE external=$1 AND embed_privacy_state IN ('closing','opening')",
          [external],
        );
        await client.query("COMMIT");
        return;
      }
      const references = await client.query(
        "SELECT 1 FROM materials_published_videos p JOIN materials_publications edition ON edition.id=p.material JOIN materials_video_uploads u ON u.id=p.recording WHERE edition.open AND u.external=$1 LIMIT 1",
        [row.external],
      );
      const opening = Boolean(references.rowCount);

      if (!row.embed_privacy_before && !opening) {
        const before = await readPrivacy(row, signal);
        await client.query(
          "UPDATE materials_video_uploads SET embed_privacy_before=$2 WHERE id=$1",
          [row.id, JSON.stringify(before)],
        );
        await client.query("COMMIT");
        continue;
      }
      if (row.embed_privacy_before)
        await confirmPrivacy(row, row.embed_privacy_before, opening, signal);
      await client.query(
        "UPDATE materials_video_uploads SET embed_privacy_state=$2,embed_privacy_request=NULL,embed_privacy_before=CASE WHEN $2='original' THEN NULL ELSE embed_privacy_before END WHERE id=$1",
        [row.id, opening ? "original" : "closed"],
      );
      await client.query(
        "UPDATE materials_video_uploads SET embed_privacy_state='original',embed_privacy_request=NULL,embed_privacy_before=NULL WHERE external=$1 AND id<>$2 AND embed_privacy_state IN ('closing','opening')",
        [external, row.id],
      );
      await client.query("COMMIT");
      return;
    }
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export async function synchronizeEmbeds(materials: string[]) {
  const signal = AbortSignal.timeout(15000);
  const rows = await database.query<{ external: string }>(
    "SELECT DISTINCT external FROM materials_video_uploads WHERE (embed_privacy_request=ANY($1::uuid[]) OR material=ANY($1::uuid[])) AND embed_privacy_state IN ('closing','opening') ORDER BY external",
    [materials],
  );
  let confirmed = true;
  for (const row of rows.rows) {
    if (signal.aborted) return false;
    try {
      await synchronize(row.external, signal);
    } catch {
      confirmed = false;
    }
  }
  return confirmed;
}
