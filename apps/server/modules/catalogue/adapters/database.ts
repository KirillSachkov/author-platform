import { z } from "zod";
import {
  resourceDraft,
  resourceRecord,
  resourceWorkspace,
  type ResourceCommand,
} from "../../../../../packages/contracts/resources.js";
import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";
import { readOnce } from "../../../../../packages/runtime/request-reads.js";
import {
  guide,
  type GuideCommand,
} from "../../../../../packages/contracts/club-guides.js";

import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import {
  course,
  courseSummary,
  placements,
  outline,
  type ProgrammeCommand,
} from "../../../../../packages/contracts/programmes.js";
const db = guarded(new Pool(poolSettings(5)));
export async function courses(author: boolean) {
  return (
    await db.query(
      "SELECT id,CASE WHEN $1 THEN coalesce(draft_title,title) ELSE title END AS title FROM catalogue_programmes WHERE $1 OR published IS NOT NULL ORDER BY title,id",
      [author],
    )
  ).rows.map((r) => courseSummary.parse(r));
}
export async function getCourse(id: string, authorDraft = false) {
  const r = await db.query(
    'SELECT id, entries, published, version, CASE WHEN $2 THEN coalesce(draft_cover,cover) ELSE cover END AS cover, $2 AND coalesce(draft_cover<>cover,false) AS "coverChanged", $2 AND coalesce(draft_title<>title,false) AS renamed, CASE WHEN $2 THEN coalesce(draft_title,title) ELSE title END AS title FROM catalogue_programmes WHERE id=$1',
    [id, authorDraft],
  );
  return r.rowCount ? course.parse(r.rows[0]) : null;
}
export async function createCourse(title: string) {
  return course.parse(
    (
      await db.query(
        "INSERT INTO catalogue_programmes(title,cover) VALUES($1,(ARRAY['first','sound','light','free'])[1+(SELECT count(*) FROM catalogue_programmes)%4]) RETURNING *",
        [title],
      )
    ).rows[0],
  );
}
export async function changeCourse(
  c: Extract<
    ProgrammeCommand,
    { action: "save" | "publishProgramme" | "rename" | "cover" }
  >,
) {
  if (c.action === "cover") {
    const result = await db.query(
      "UPDATE catalogue_programmes SET draft_cover=$3,version=version+1 WHERE id=$1 AND version=$2 RETURNING id,entries,published,version,draft_cover AS cover,coalesce(draft_title,title) AS title",
      [c.courseId, c.version, c.cover],
    );
    return result.rowCount ? course.parse(result.rows[0]) : null;
  }
  if (c.action === "rename") {
    const result = await db.query(
      "UPDATE catalogue_programmes SET draft_title=$3,version=version+1 WHERE id=$1 AND version=$2 RETURNING id,entries,published,version,coalesce(draft_cover,cover) AS cover,draft_title AS title",
      [c.courseId, c.version, c.title],
    );
    return result.rowCount ? course.parse(result.rows[0]) : null;
  }
  const r =
    c.action === "save"
      ? await db.query(
          "UPDATE catalogue_programmes SET entries=$3,version=version+1 WHERE id=$1 AND version=$2 RETURNING id,entries,published,version,coalesce(draft_cover,cover) AS cover,coalesce(draft_title,title) AS title",
          [c.courseId, c.version, JSON.stringify(c.entries)],
        )
      : await db.query(
          "UPDATE catalogue_programmes SET first_published_at=CASE WHEN published IS NULL THEN now() ELSE first_published_at END,published=entries,title=coalesce(draft_title,title),draft_title=NULL,cover=coalesce(draft_cover,cover),draft_cover=NULL,version=version+1 WHERE id=$1 AND version=$2 RETURNING *",
          [c.courseId, c.version],
        );
  return r.rowCount ? course.parse(r.rows[0]) : null;
}
export async function courseUsages(materialId: string) {
  return (
    await db.query(
      "SELECT id,entries,published,version,cover,coalesce(draft_title,title) AS title FROM catalogue_programmes ORDER BY title,id",
    )
  ).rows
    .map((r) => course.parse(r))
    .filter((c) =>
      placements([...c.entries, ...(c.published ?? [])]).some(
        (l) => l.materialId === materialId,
      ),
    )
    .map((c) => ({ title: c.title, route: "/courses/" + c.id }));
}

export async function addLesson(
  c: Extract<ProgrammeCommand, { action: "addLesson" }>,
  create: (client: PoolClient) => Promise<string>,
) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      "SELECT * FROM catalogue_programmes WHERE id=$1 AND version=$2 FOR UPDATE",
      [c.courseId, c.version],
    );
    if (!result.rowCount) {
      await client.query("ROLLBACK");
      return null;
    }
    const row = course.parse(result.rows[0]);
    const materialId = await create(client);
    const placed = { id: randomUUID(), materialId };
    const module = row.entries.find(
      (e) => "lessons" in e && e.id === c.moduleId,
    );
    const entries = outline.safeParse(
      module
        ? row.entries.map((e) =>
            e === module && "lessons" in e
              ? { ...e, lessons: [...e.lessons, placed] }
              : e,
          )
        : [...row.entries, placed],
    );
    if (!entries.success || (c.moduleId && !module)) {
      await client.query("ROLLBACK");
      return null;
    }
    await client.query(
      "UPDATE catalogue_programmes SET entries=$2,version=version+1 WHERE id=$1",
      [row.id, JSON.stringify(entries.data)],
    );
    await client.query("COMMIT");
    return { materialId, route: "/author/materials/" + materialId };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
export async function publishedCoursesFor(materialId: string) {
  return (await publishedProgrammes())
    .filter((c) =>
      placements(c.published ?? []).some((p) => p.materialId === materialId),
    )
    .map((c) => c.id);
}
const publishedCourse = course.extend({
  first_published_at: z.date().nullable(),
});
export async function publishedProgrammes(ids: string[] | null = null) {
  const programmes = await readOnce(["publishedProgrammes"], async () =>
    (
      await db.query(
        "SELECT * FROM catalogue_programmes WHERE published IS NOT NULL ORDER BY title,id",
      )
    ).rows.map((r) => publishedCourse.parse(r)),
  );
  return ids ? programmes.filter((c) => ids.includes(c.id)) : programmes;
}

// Hold the authorized programme rows until the first-completion snapshot commits.
// A publication of their structure then falls entirely before or after this mark.
export async function lockedCourses(
  query: TransactionQuery,
  ids: string[] | null,
) {
  const result = await query(
    "SELECT * FROM catalogue_programmes WHERE $1::uuid[] IS NULL OR id=ANY($1) ORDER BY id FOR SHARE",
    [ids],
  );
  return result.rows.map((row) => course.parse(row));
}

export async function clubGuides() {
  return guide
    .array()
    .parse(
      (
        await db.query(
          "SELECT id,kind,scope,version,draft,published FROM catalogue_club_guides ORDER BY position",
        )
      ).rows,
    );
}
export async function writeClubGuide(
  command: Extract<GuideCommand, { action: "create" | "save" | "publish" }>,
) {
  const result =
    command.action === "create"
      ? await db.query(
          "INSERT INTO catalogue_club_guides(kind,draft,scope) VALUES($1,$2,$3) RETURNING id,kind,scope,version,draft,published",
          [
            command.kind,
            JSON.stringify({ title: command.title, sections: [] }),
            command.scope ?? null,
          ],
        )
      : command.action === "save"
        ? await db.query(
            "UPDATE catalogue_club_guides SET draft=$3,version=version+1 WHERE id=$1 AND version=$2 RETURNING id,kind,scope,version,draft,published",
            [command.id, command.version, JSON.stringify(command.draft)],
          )
        : await db.query(
            "UPDATE catalogue_club_guides SET published=draft,version=version+1 WHERE id=$1 AND version=$2 RETURNING id,kind,scope,version,draft,published",
            [command.id, command.version],
          );
  return result.rowCount ? guide.parse(result.rows[0]) : null;
}

export async function materialCategories(ids: string[]) {
  const { rows } = await db.query<{ material_id: string; category: string }>(
    "SELECT material_id,category FROM catalogue_club_categories WHERE material_id=ANY($1::uuid[])",
    [ids],
  );
  return new Map(rows.map((r) => [r.material_id, r.category]));
}
export async function categorizeMaterials(
  ids: string[],
  category: string | null,
) {
  if (!category)
    await db.query(
      "DELETE FROM catalogue_club_categories WHERE material_id=ANY($1::uuid[])",
      [ids],
    );
  else
    await db.query(
      "INSERT INTO catalogue_club_categories(material_id,category) SELECT DISTINCT id,$2 FROM unnest($1::uuid[]) AS u(id) ORDER BY id ON CONFLICT(material_id) DO UPDATE SET category=excluded.category",
      [ids, category],
    );
}

export async function publishedProgrammeIds() {
  return (
    await db.query<{ id: string }>(
      "SELECT id FROM catalogue_programmes WHERE published IS NOT NULL ORDER BY id",
    )
  ).rows.map((r) => r.id);
}

// Keep strict legacy JSON readable during rollback. After a legacy edit the
// side columns belong to an older version and cannot be published again.
const publishedCard = `CASE WHEN overview_version=version AND published_overview IS NOT NULL
 THEN published || jsonb_build_object('overview',published_overview) ELSE published END AS published`;
const resourceColumns = `id,version, CASE WHEN overview_version=version AND draft_overview IS NOT NULL
 THEN draft || jsonb_build_object('overview',draft_overview) ELSE draft END AS draft, ${publishedCard}`;

export async function publishedResources(ids?: string[]) {
  const { rows } = await db.query<{ id: string; published: unknown }>(
    `SELECT id,${publishedCard} FROM catalogue_resources WHERE published IS NOT NULL AND ($1::uuid[] IS NULL OR id=ANY($1)) ORDER BY published_at DESC,id`,
    [ids ?? null],
  );
  return rows.map(({ id, published }) => ({
    id,
    ...resourceDraft.parse(published),
  }));
}
export async function resourcePublished(id: string) {
  return (
    (
      await db.query(
        "SELECT id FROM catalogue_resources WHERE id=$1 AND published IS NOT NULL",
        [id],
      )
    ).rowCount === 1
  );
}
export async function resourceList() {
  return resourceWorkspace.parse({
    resources: (
      await db.query(
        `SELECT ${resourceColumns} FROM catalogue_resources ORDER BY created_at DESC,id`,
      )
    ).rows,
  });
}
export async function writeResource(
  cmd: Exclude<ResourceCommand, { action: "resources" }>,
) {
  const result =
    cmd.action === "saveResource"
      ? cmd.current
        ? await db.query(
            // Older linked templates can be renamed without adding an example.
            // A stale client must never silently discard a complete example.
            `UPDATE catalogue_resources SET draft=$3::jsonb-'overview',version=version+1,
             draft_overview=CASE WHEN NOT $5 THEN coalesce($3::jsonb->'overview',
                CASE WHEN overview_version=version THEN draft_overview END) END,
             published_overview=CASE WHEN overview_version=version THEN published_overview END,
             overview_version=version+1
             WHERE id=$1 AND version=$2
               AND (NOT $4 OR (draft->>'type'='Шаблон' AND NOT draft ? 'example'))
             RETURNING ${resourceColumns}`,
            [
              cmd.current.id,
              cmd.current.version,
              cmd.draft,
              cmd.draft.type === "Шаблон" && !cmd.draft.example,
              !!cmd.clearOverview,
            ],
          )
        : await db.query(
            `INSERT INTO catalogue_resources(draft,draft_overview,overview_version)
              VALUES($1::jsonb-'overview',$1::jsonb->'overview',1) RETURNING ${resourceColumns}`,
            [cmd.draft],
          )
      : await db.query(
          `UPDATE catalogue_resources SET
 published=CASE WHEN $3 THEN draft END,
 draft_overview=CASE WHEN overview_version=version THEN draft_overview END,
 published_overview=CASE WHEN $3 AND overview_version=version THEN draft_overview END,
 overview_version=version+1,
 published_at=CASE WHEN $3 THEN coalesce(published_at,now()) END,
 version=version+1 WHERE id=$1 AND version=$2 RETURNING ${resourceColumns}`,
          [cmd.id, cmd.version, cmd.action === "publishResource"],
        );
  return result.rowCount ? resourceRecord.parse(result.rows[0]) : null;
}

export async function programmeTitles() {
  const { rows } = await db.query<{ id: string; title: string }>(
    "SELECT id,coalesce(draft_title,title) AS title FROM catalogue_programmes",
  );
  return new Map(rows.map((r) => [r.id, r.title]));
}

export async function catalogueTransaction<T>(
  work: (client: PoolClient) => Promise<T>,
) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
