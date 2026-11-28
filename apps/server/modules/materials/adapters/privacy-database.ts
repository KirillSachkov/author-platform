import { z } from "zod";
import { database } from "./database.js";
import { readPrivacy, confirmPrivacy, embedPrivacy } from "./embed-privacy.js";

const work = z.object({
  id: z.uuid(),
  project: z.uuid(),
  external: z.uuid(),
  embed_privacy_state: z.enum(["closing", "opening"]),
  embed_privacy_before: embedPrivacy.nullable(),
});

async function synchronize(id: string) {
  const client = await database.connect();
  try {
    // Commit the original settings before sending a request whose result can be lost.
    for (;;) {
      await client.query("BEGIN");
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended(external::text,0)) FROM materials_video_uploads WHERE id=$1",
        [id],
      );
      const result = await client.query(
        "SELECT id,project,external,embed_privacy_state,embed_privacy_before FROM materials_video_uploads WHERE id=$1 AND embed_privacy_state IN ('closing','opening') FOR UPDATE",
        [id],
      );
      if (!result.rowCount) {
        await client.query("COMMIT");
        return;
      }
      const row = work.parse(result.rows[0]);
      const references = await client.query(
        "SELECT 1 FROM materials_published_videos p JOIN materials_publications edition ON edition.id=p.material JOIN materials_video_uploads u ON u.id=p.recording WHERE edition.open AND u.external=$1 LIMIT 1",
        [row.external],
      );
      const opening = Boolean(references.rowCount);

      if (!row.embed_privacy_before && !opening) {
        const before = await readPrivacy(row);
        await client.query(
          "UPDATE materials_video_uploads SET embed_privacy_before=$2 WHERE id=$1",
          [id, JSON.stringify(before)],
        );
        await client.query("COMMIT");
        continue;
      }
      if (row.embed_privacy_before)
        await confirmPrivacy(row, row.embed_privacy_before, opening);
      await client.query(
        "UPDATE materials_video_uploads SET embed_privacy_state=$2,embed_privacy_request=NULL,embed_privacy_before=CASE WHEN $2='original' THEN NULL ELSE embed_privacy_before END WHERE id=$1",
        [id, opening ? "original" : "closed"],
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
  const rows = await database.query<{ id: string }>(
    "SELECT id FROM materials_video_uploads WHERE (embed_privacy_request=ANY($1::uuid[]) OR material=ANY($1::uuid[])) AND embed_privacy_state IN ('closing','opening') ORDER BY id",
    [materials],
  );
  let confirmed = true;
  for (const row of rows.rows) {
    try {
      await synchronize(row.id);
    } catch {
      confirmed = false;
    }
  }
  return confirmed;
}
