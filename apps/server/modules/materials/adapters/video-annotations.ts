import { database } from "./database.js";
import type { MaterialCommand } from "../../../../../packages/contracts/materials.js";
import { annotationDraft } from "../../../../../packages/contracts/video-annotations.js";

type Command = Extract<
  MaterialCommand,
  { action: "video_annotations" | "video_annotations_save" }
>;
export async function editAnnotations(command: Command) {
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const draft = await client.query(
      "SELECT 1 FROM materials_drafts WHERE id=$1 AND blocks @> $2::jsonb FOR UPDATE",
      [
        command.materialId,
        JSON.stringify([{ id: command.blockId, body: { kind: "video" } }]),
      ],
    );
    const current =
      draft.rowCount &&
      (await client.query(
        `SELECT id AS "recordingId",annotation_version AS version,fingerprint,duration_seconds AS duration,
      coalesce(annotations->'chapters','[]') AS chapters, coalesce(annotations->'tracks','[]') AS tracks
      FROM materials_video_uploads WHERE material=$1 AND block=$2 AND attached AND state='ready' FOR UPDATE`,
        [command.materialId, command.blockId],
      ));
    if (!current || !current.rowCount) {
      await client.query("ROLLBACK");
      return Response.json(
        { error: "ready_recording_required" },
        { status: 409 },
      );
    }
    const row = annotationDraft.parse(current.rows[0]);
    let result: unknown = row;
    if (command.action === "video_annotations_save") {
      if (
        command.recordingId !== row.recordingId ||
        command.version !== row.version
      ) {
        await client.query("ROLLBACK");
        return Response.json(
          { error: "replacement_conflict" },
          { status: 409 },
        );
      }
      const duration = row.duration;
      if (
        duration !== null &&
        command.chapters.some((c) => c.position >= duration)
      ) {
        await client.query("ROLLBACK");
        return Response.json(
          { error: "chapter_outside_recording" },
          { status: 400 },
        );
      }
      await client.query(
        "UPDATE materials_video_uploads SET annotations=$2,annotation_version=annotation_version+1 WHERE id=$1",
        [
          row.recordingId,
          JSON.stringify({
            chapters: command.chapters,
            tracks: command.tracks,
          }),
        ],
      );
      const updated = await client.query<{ version: number }>(
        "UPDATE materials_drafts SET version=version+1 WHERE id=$1 RETURNING version",
        [command.materialId],
      );
      result = { materialVersion: updated.rows[0]!.version };
    }
    await client.query("COMMIT");
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
