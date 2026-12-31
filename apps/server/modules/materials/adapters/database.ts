import { storedDraft, storeBlocks, restoreDraft } from "./component-links.js";
import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { playbackAvailable } from "../protection.js";
import { z } from "zod";
import MarkdownIt from "markdown-it";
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

export const database = guarded(
  new Pool({ ...poolSettings(5), connectionTimeoutMillis: 3000 }),
);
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
export async function renameDraft(id: string, version: number, title: string) {
  const result = await database.query(
    "UPDATE materials_drafts SET title=$3,version=version+1 WHERE id=$1 AND version=$2 RETURNING id,title,blocks,component_links",
    [id, version, title],
  );
  return result.rowCount
    ? restoreDraft(storedDraft.parse(result.rows[0]))
    : null;
}
export async function getDraft(id: string) {
  const result = await database.query(
    "SELECT id,title,blocks,component_links FROM materials_drafts WHERE id=$1",
    [id],
  );
  return result.rowCount
    ? restoreDraft(storedDraft.parse(result.rows[0]))
    : undefined;
}
export async function authorEdition(id: string) {
  const result = await database.query(
    'SELECT d.id,d.title,d.blocks,d.component_links,d.version,p.version AS released,coalesce(p.generation,0) AS generation,coalesce(p.open,false) AS open,EXISTS(SELECT 1 FROM materials_pending_embed_privacy u WHERE u.material=d.id OR u.embed_privacy_request=d.id) AS "privacyPending" FROM materials_drafts d LEFT JOIN materials_publications p ON p.id=d.id WHERE d.id=$1',
    [id],
  );
  if (!result.rowCount) return null;
  const { version, released, generation, open, privacyPending, ...stored } =
    storedDraft
      .extend({
        version: z.int(),
        released: z.int().nullable(),
        generation: z.int(),
        open: z.boolean(),
        privacyPending: z.boolean(),
      })
      .parse(result.rows[0]);
  const row = restoreDraft(stored);
  return {
    row,
    publication: {
      id: row.id,
      title: row.title,
      version,
      released,
      generation,
      open,
      privacyPending,
    },
  };
}
export async function listDrafts() {
  return (
    await database.query(
      "SELECT id,title,blocks,component_links FROM materials_drafts ORDER BY title,id",
    )
  ).rows.map((row) => restoreDraft(storedDraft.parse(row)));
}
export async function changeDraft(id: string, apply: (row: Draft) => number) {
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      "SELECT id,title,blocks,component_links FROM materials_drafts WHERE id=$1 FOR UPDATE",
      [id],
    );
    const stored = result.rowCount
      ? storedDraft.parse(result.rows[0])
      : undefined;
    const row = stored && restoreDraft(stored);
    const status = row ? apply(row) : 404;
    if (stored && row && (status === 200 || status === 409)) {
      await client.query(
        "UPDATE materials_drafts SET blocks=$2,component_links=$3,version=version+1 WHERE id=$1",
        [id, ...storeBlocks(row, stored.component_links)],
      );
      const videoBlocks = row.blocks
        .filter(
          (b) =>
            b.body.kind === "video" ||
            b.alternatives.some((v) => v.kind === "video"),
        )
        .map((b) => b.id);
      await client.query(
        "UPDATE materials_video_uploads SET attached=false,variant=false WHERE material=$1 AND (attached OR variant) AND NOT(block=ANY($2::uuid[]))",
        [id, videoBlocks],
      );
    }
    await client.query("COMMIT");
    return { row, status };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// Every write to the blocks of a publication raises its generation, so what is derived
// from the blocks alone holds for that generation. Reading and taking apart the whole
// text of every lesson again for each page was most of the work of the database.
// Titles, access, dates and recordings are read from the row each time.
function keptByGeneration<T>(
  derive: (ids: string[], query: TransactionQuery) => Promise<Edition<T>[]>,
) {
  const kept = new Map<string, Edition<T>>();
  return async (
    rows: { id: string; generation: number }[],
    query: TransactionQuery,
  ) => {
    const found = new Map<string, T>();
    const missing: string[] = [];
    for (const { id, generation } of rows) {
      const known = kept.get(id);
      if (known?.generation === generation) found.set(id, known.value);
      else missing.push(id);
    }
    if (missing.length)
      for (const edition of await derive(missing, query)) {
        found.set(edition.id, edition.value);
        // An unfinished transaction may still be undone and its generation given to
        // another text. A slower reader must not replace a newer generation.
        if (
          query === pooled &&
          (kept.get(edition.id)?.generation ?? 0) <= edition.generation
        )
          kept.set(edition.id, edition);
      }
    return found;
  };
}
type Edition<T> = { id: string; generation: number; value: T };
const pooled: TransactionQuery = (statement, parameters) =>
  database.query(statement, parameters);

const videoBlocks = keptByGeneration(async (ids, query) =>
  z
    .object({ id: z.uuid(), generation: z.int(), value: z.array(z.uuid()) })
    .array()
    .parse(
      (
        await query(
          `SELECT id,generation,ARRAY(SELECT b->>'id' FROM jsonb_array_elements(blocks) b WHERE b->'body'->>'kind'='video') AS value FROM materials_publications WHERE id=ANY($1::uuid[])`,
          [ids],
        )
      ).rows,
    ),
);
export async function publishedLessonSummaries(
  ids?: string[],
  query: TransactionQuery = pooled,
) {
  const result = await query(
    "SELECT id,title,open,generation FROM materials_publications WHERE ($1::uuid[] IS NULL OR id=ANY($1)) ORDER BY title,id",
    [ids ?? null],
  );
  const rows = lessonInfo
    .pick({ id: true, title: true, open: true, generation: true })
    .array()
    .parse(result.rows);
  const videos = await videoBlocks(rows, query);
  return rows.map(({ id, title, open }) => ({
    id,
    title,
    open,
    videoBlocks: videos.get(id) ?? [],
  }));
}

const attachments = keptByGeneration<Draft>(async (ids, query) => {
  const { rows } = await query<Record<string, unknown>>(
    "SELECT id,title,blocks,generation FROM materials_publications WHERE id=ANY($1::uuid[])",
    [ids],
  );
  return rows.map(({ generation, ...fields }) => {
    const row = draft.parse(fields);
    const blocks = row.blocks.filter(
      ({ body }) => body.kind === "file" || body.kind === "image",
    );
    return {
      id: row.id,
      generation: z.int().parse(generation),
      value: { ...row, blocks },
    };
  });
});
// The files and pictures of one edition, without the text around them.
export async function publishedAttachments(id: string, generation: number) {
  const found = await attachments([{ id, generation }], pooled);
  // Checked after the reading: files of an edition released meanwhile are not handed
  // out under the rights decided for this one.
  const { rowCount } = await database.query(
    "SELECT FROM materials_publications WHERE id=$1 AND generation=$2",
    [id, generation],
  );
  return rowCount ? found.get(id) : undefined;
}

const markdown = new MarkdownIt();
function excerpt(block: { style: string; text: string } | null) {
  if (!block || block.style !== "markdown") return block?.text ?? null;
  const tokens = markdown.parse(block.text, {});
  const paragraphs = tokens.flatMap((token, index) =>
    token.type === "inline" && tokens[index - 1]?.type === "paragraph_open"
      ? [
          (token.children ?? [])
            .map((part) => (part.type.endsWith("break") ? " " : part.content))
            .join(""),
        ]
      : [],
  );
  return paragraphs.join(" ").trim().slice(0, 400) || null;
}

const textFacts = keptByGeneration(async (ids, query) => {
  const { rows } = await query(
    `SELECT p.id, p.generation,
       coalesce((SELECT jsonb_agg(b->'body'->>'kind' ORDER BY n) FROM jsonb_array_elements(p.blocks) WITH ORDINALITY AS t(b,n) WHERE NOT coalesce(p.component_links ? (b->'body'->>'resourceId'),false) AND b->'body'->>'kind'<>'clubComponent' AND b->'body'->>'cover' IS DISTINCT FROM 'true'),'[]') AS kinds,
       (SELECT jsonb_build_object('text',left(b->'body'->>'text',400),'style',b->'body'->>'style') FROM jsonb_array_elements(p.blocks) WITH ORDINALITY AS t(b,n)
         WHERE b->'body'->>'kind'='text' AND b->'body'->>'style'<>'heading' ORDER BY n LIMIT 1) AS excerpt,
       (SELECT b->'body'->>'assetId' FROM jsonb_array_elements(p.blocks) WITH ORDINALITY AS t(b,n)
         WHERE b->'body'->>'kind'='image' ORDER BY (b->'body'->>'cover' = 'true') DESC NULLS LAST, n LIMIT 1) AS image,
       coalesce((SELECT jsonb_agg(b->'body'->>'text' ORDER BY n) FROM jsonb_array_elements(p.blocks) WITH ORDINALITY AS t(b,n)
         WHERE b->'body'->>'kind'='file'),'[]') AS files,
       coalesce((SELECT sum(array_length(regexp_split_to_array(btrim(b->'body'->>'text'),'\\s+'),1)) FROM jsonb_array_elements(p.blocks) b
         WHERE b->'body'->>'kind'='text'),0)::int AS words
     FROM materials_publications p WHERE p.id=ANY($1::uuid[])`,
    [ids],
  );
  return z
    .array(
      z.object({
        id: z.uuid(),
        generation: z.int(),
        kinds: z.array(z.string()),
        excerpt: z
          .object({ style: z.string(), text: z.string() })
          .nullable()
          .transform(excerpt),
        image: z.uuid().nullable(),
        files: z.array(z.string()),
        words: z.int(),
      }),
    )
    .parse(rows)
    .map(({ id, generation, ...value }) => ({ id, generation, value }));
});

export async function publicationFacts(ids: string[]) {
  const result = await database.query(
    `SELECT p.id, p.generation, p.published_at AS "publishedAt",
       coalesce((SELECT jsonb_agg(jsonb_build_object('block',v.block,'id',u.id,'seconds',u.duration_seconds))
         FROM materials_published_videos v JOIN materials_video_uploads u ON u.id=v.recording WHERE v.material=p.id),'[]') AS recordings
     FROM materials_publications p WHERE p.id=ANY($1::uuid[])`,
    [ids],
  );
  const rows = z
    .array(
      z.object({
        id: z.uuid(),
        generation: z.int(),
        publishedAt: z.date().nullable(),
        recordings: z.array(
          z.object({
            block: z.uuid(),
            id: z.uuid(),
            seconds: z.int().nullable(),
          }),
        ),
      }),
    )
    .parse(result.rows);
  const facts = await textFacts(rows, pooled);
  return rows.flatMap((row) => {
    const text = facts.get(row.id);
    return text ? [{ ...row, ...text }] : [];
  });
}

export async function materialFacts(ids?: string[]) {
  const result = await database.query(
    "SELECT d.id,d.title,d.version,p.version AS released,coalesce(p.generation,0) AS generation,coalesce(p.open,false) AS open, EXISTS (SELECT 1 FROM jsonb_array_elements(d.blocks) b WHERE b->'body'->>'kind'='video') AS video FROM materials_drafts d LEFT JOIN materials_publications p ON d.id=p.id WHERE ($1::uuid[] IS NULL OR d.id=ANY($1)) ORDER BY d.title,d.id",
    [ids ?? null],
  );
  return result.rows.map((r) => lessonInfo.parse(r));
}
async function retireEmbeds(
  client: PoolClient,
  material: string,
  retained: string[],
) {
  await client.query(
    `WITH retiring AS (
       SELECT DISTINCT u.external,u.id FROM materials_published_videos p
       JOIN materials_video_uploads u ON u.id=p.recording
       WHERE p.material=$1 AND NOT u.encrypted AND NOT(u.id=ANY($2::uuid[]))
       AND NOT EXISTS (SELECT 1 FROM materials_published_videos other
         JOIN materials_publications pub ON pub.id=other.material
         JOIN materials_video_uploads shared ON shared.id=other.recording
         WHERE shared.external=u.external AND other.material<>$1 AND pub.open)
     )
     UPDATE materials_video_uploads SET embed_privacy_state='closing',embed_privacy_request=$1
     WHERE embed_privacy_state IN ('original','opening') AND id IN (SELECT id FROM retiring)`,
    [material, retained],
  );
}
export async function publishLessons(
  lessons: Extract<ProgrammeCommand, { action: "publishLessons" }>["lessons"],
  notify?: (
    query: TransactionQuery,
    publication: { id: string; title: string; version: number; open: boolean },
  ) => Promise<void>,
) {
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    // Provider video identity is shared by every placement. Take the same locks as privacy reconciliation.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended(external::text,0)) FROM (SELECT DISTINCT external FROM materials_video_uploads WHERE (material=ANY($1::uuid[]) OR id IN (SELECT recording FROM materials_published_videos WHERE material=ANY($1::uuid[]))) AND external IS NOT NULL ORDER BY external) recordings",
      [lessons.map((l) => l.materialId)],
    );
    for (const lesson of [...lessons].sort((a, b) =>
      a.materialId.localeCompare(b.materialId),
    )) {
      const r = await client.query(
        "SELECT id,title,blocks,component_links,version FROM materials_drafts WHERE id=$1 FOR UPDATE",
        [lesson.materialId],
      );
      const snapshot = r.rows[0] as unknown;
      const row = storedDraft.extend({ version: z.int() }).safeParse(snapshot);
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
        await retireEmbeds(client, lesson.materialId, []);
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
      if (
        open &&
        !lesson.showResourcesToGuests &&
        restoreDraft(row.data).blocks.some((b) => b.body.kind === "resource")
      ) {
        await client.query("ROLLBACK");
        return "confirm_public_resources" as const;
      }
      const unavailable =
        recordings.rows.length !== videos.length ||
        recordings.rows.some((r) => !playbackAvailable(r, open));
      if (unavailable && !open) {
        await client.query("ROLLBACK");
        return "viewer_session_unverified" as const;
      }
      if (
        unavailable ||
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
      const retained = recordings.rows.map((r) => r.id);
      if (current?.open)
        await retireEmbeds(client, lesson.materialId, retained);
      if (open && retained.length)
        await client.query(
          "UPDATE materials_video_uploads SET embed_privacy_state='opening',embed_privacy_request=$2 WHERE external IN (SELECT external FROM materials_video_uploads WHERE id=ANY($1::uuid[])) AND embed_privacy_state IN ('closed','closing')",
          [retained, lesson.materialId],
        );
      await client.query(
        "INSERT INTO materials_publications(id,title,blocks,version,open,component_links) VALUES($1,$2,$3,$4,coalesce($5,false),$6) ON CONFLICT(id) DO UPDATE SET component_links=excluded.component_links,generation=materials_publications.generation+1,title=excluded.title,blocks=excluded.blocks,version=excluded.version,open=coalesce($5,materials_publications.open)",
        [
          lesson.materialId,
          row.data.title,
          JSON.stringify(row.data.blocks),
          lesson.version,
          lesson.visibility?.open ?? null,
          row.data.component_links,
        ],
      );
      await client.query(
        "DELETE FROM materials_published_videos WHERE material=$1",
        [lesson.materialId],
      );
      for (const recording of recordings.rows)
        await client.query(
          "INSERT INTO materials_published_videos(material,block,recording,annotations) SELECT $1,$2,id,annotations FROM materials_video_uploads WHERE id=$3",
          [lesson.materialId, recording.block, recording.id],
        );
      if (notify)
        await notify((sql, args) => client.query(sql, args), {
          id: lesson.materialId,
          title: row.data.title,
          version: lesson.version,
          open,
        });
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
    "SELECT id,title,blocks,component_links FROM materials_publications WHERE id=$1 AND generation=$2",
    [id, generation],
  );
  return r.rowCount ? restoreDraft(storedDraft.parse(r.rows[0])) : null;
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

export async function publishedTitles(ids: string[] | null) {
  return (
    await database.query<{ id: string; title: string }>(
      "SELECT id,title FROM materials_publications WHERE $1::uuid[] IS NULL OR id=ANY($1) ORDER BY title,id",
      [ids],
    )
  ).rows;
}
