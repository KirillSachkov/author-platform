import { playbackAvailable } from "../protection.js";
import { z } from "zod";
import {
  lessonInfo,
  type ProgrammeCommand,
} from "../../../../../packages/contracts/programmes.js";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import {
  draft,
  type Draft,
} from "../../../../../packages/contracts/materials.js";

export const database = new Pool({
  connectionTimeoutMillis: 3000,
  allowExitOnIdle: true,
});
export async function createDraft(title: string) {
  const row = draft.parse(
    (
      await database.query(
        "INSERT INTO materials_drafts(title) VALUES ($1) RETURNING id,title,blocks",
        [title],
      )
    ).rows[0],
  );
  return row;
}
export async function getDraft(id: string) {
  const result = await database.query(
    "SELECT id,title,blocks FROM materials_drafts WHERE id=$1",
    [id],
  );
  return result.rowCount ? draft.parse(result.rows[0]) : undefined;
}
export async function authorEdition(id: string) {
  const result = await database.query(
    "SELECT d.id,d.title,d.blocks,d.version,p.version AS released,coalesce(p.generation,0) AS generation,coalesce(p.open,false) AS open FROM materials_drafts d LEFT JOIN materials_publications p ON p.id=d.id WHERE d.id=$1",
    [id],
  );
  if (!result.rowCount) return null;
  const { version, released, generation, open, ...row } = draft
    .extend({
      version: z.int(),
      released: z.int().nullable(),
      generation: z.int(),
      open: z.boolean(),
    })
    .parse(result.rows[0]);
  return {
    row,
    publication: {
      id: row.id,
      title: row.title,
      version,
      released,
      generation,
      open,
    },
  };
}
export async function listDrafts() {
  return (
    await database.query(
      "SELECT id,title,blocks FROM materials_drafts ORDER BY title,id",
    )
  ).rows.map((row) => draft.parse(row));
}
export async function changeDraft(id: string, apply: (row: Draft) => number) {
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      "SELECT id,title,blocks FROM materials_drafts WHERE id=$1 FOR UPDATE",
      [id],
    );
    const row = result.rowCount ? draft.parse(result.rows[0]) : undefined;
    const status = row ? apply(row) : 404;
    if (row && (status === 200 || status === 409))
      await client.query(
        "UPDATE materials_drafts SET blocks=$2,version=version+1 WHERE id=$1",
        [id, JSON.stringify(row.blocks)],
      );
    await client.query("COMMIT");
    return { row, status };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function materialFacts(ids?: string[]) {
  const result = await database.query(
    "SELECT d.id,d.title,d.version,p.version AS released,coalesce(p.generation,0) AS generation,coalesce(p.open,false) AS open FROM materials_drafts d LEFT JOIN materials_publications p ON d.id=p.id WHERE ($1::uuid[] IS NULL OR d.id=ANY($1)) ORDER BY d.title,d.id",
    [ids ?? null],
  );
  return result.rows.map((r) => lessonInfo.parse(r));
}
export async function publishLessons(
  lessons: Extract<ProgrammeCommand, { action: "publishLessons" }>["lessons"],
) {
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    for (const lesson of [...lessons].sort((a, b) =>
      a.materialId.localeCompare(b.materialId),
    )) {
      const r = await client.query(
        "SELECT id,title,blocks,version FROM materials_drafts WHERE id=$1 FOR UPDATE",
        [lesson.materialId],
      );
      const snapshot = r.rows[0] as unknown;
      const row = draft.extend({ version: z.int() }).safeParse(snapshot);
      const current = (
        await client.query<{
          open: boolean;
          generation: number;
          version: number;
        }>(
          "SELECT open,generation,version FROM materials_publications WHERE id=$1",
          [lesson.materialId],
        )
      ).rows[0];
      if (
        lesson.visibility &&
        (current?.generation ?? 0) !== lesson.visibility.expectedGeneration
      ) {
        await client.query("ROLLBACK");
        return false;
      }
      // Revoking guest access applies to the current publication, even during draft replacement.
      if (
        lesson.visibility?.open === false &&
        current?.open &&
        (lesson.version === current.version ||
          (row.success && lesson.version === row.data.version))
      ) {
        await client.query(
          "UPDATE materials_publications SET open=false,generation=generation+1 WHERE id=$1",
          [lesson.materialId],
        );
        continue;
      }
      if (
        !row.success ||
        row.data.version !== lesson.version ||
        row.data.blocks.some((b) => b.alternatives.length)
      ) {
        await client.query("ROLLBACK");
        return false;
      }
      const videos = row.data.blocks
        .filter((b) => b.body.kind === "video")
        .map((b) => b.id);
      const recordings = await client.query<{
        block: string;
        id: string;
        encrypted: boolean;
        project: string;
        external: string | null;
      }>(
        "SELECT block,id,encrypted,project,external FROM materials_video_uploads WHERE material=$1 AND block=ANY($2::uuid[]) AND attached AND state='ready' AND NOT deleting FOR UPDATE",
        [lesson.materialId, videos],
      );
      const open = lesson.visibility?.open ?? current?.open ?? false;
      if (videos.length && !open) {
        await client.query("ROLLBACK");
        return "viewer_session_unverified" as const;
      }
      if (
        recordings.rows.length !== videos.length ||
        recordings.rows.some((r) => !playbackAvailable(r, open)) ||
        (
          await client.query(
            "SELECT 1 FROM materials_video_uploads WHERE material=$1 AND variant LIMIT 1",
            [lesson.materialId],
          )
        ).rowCount
      ) {
        await client.query("ROLLBACK");
        return false;
      }
      await client.query(
        "INSERT INTO materials_publications(id,title,blocks,version,open) VALUES($1,$2,$3,$4,coalesce($5,false)) ON CONFLICT(id) DO UPDATE SET generation=materials_publications.generation+1,title=excluded.title,blocks=excluded.blocks,version=excluded.version,open=coalesce($5,materials_publications.open)",
        [
          lesson.materialId,
          row.data.title,
          JSON.stringify(row.data.blocks),
          lesson.version,
          lesson.visibility?.open ?? null,
        ],
      );
      await client.query(
        "DELETE FROM materials_published_videos WHERE material=$1",
        [lesson.materialId],
      );
      for (const recording of recordings.rows)
        await client.query(
          "INSERT INTO materials_published_videos(material,block,recording) VALUES($1,$2,$3)",
          [lesson.materialId, recording.block, recording.id],
        );
    }
    await client.query("COMMIT");
    return true;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
export async function publishedMaterial(id: string, generation: number) {
  const r = await database.query(
    "SELECT id,title,blocks FROM materials_publications WHERE id=$1 AND generation=$2",
    [id, generation],
  );
  return r.rowCount ? draft.parse(r.rows[0]) : null;
}

export type LessonTransaction = Pick<PoolClient, "query">;
export async function newCourseLesson(
  client: LessonTransaction,
  title: string,
  text: string,
  publish: boolean,
) {
  const blocks: Draft["blocks"] = text
    ? [
        {
          id: randomUUID(),
          version: 1,
          body: { kind: "text", style: "paragraph", text },
          alternatives: [],
        },
      ]
    : [];
  const row = draft.parse(
    (
      await client.query(
        "INSERT INTO materials_drafts(title,blocks) VALUES($1,$2) RETURNING id,title,blocks",
        [title, JSON.stringify(blocks)],
      )
    ).rows[0],
  );
  if (publish)
    await client.query(
      "INSERT INTO materials_publications(id,title,blocks,version) VALUES($1,$2,$3,1)",
      [row.id, row.title, JSON.stringify(row.blocks)],
    );
  return row.id;
}
