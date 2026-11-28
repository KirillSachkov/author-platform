import { Pool } from "pg";
import {
  course,
  courseSummary,
  placements,
  type ProgrammeCommand,
} from "../../../../../packages/contracts/programmes.js";
const db = new Pool({ allowExitOnIdle: true });
export async function courses(author: boolean) {
  return (
    await db.query(
      "SELECT id,title FROM catalogue_programmes WHERE $1 OR published IS NOT NULL ORDER BY title,id",
      [author],
    )
  ).rows.map((r) => courseSummary.parse(r));
}
export async function getCourse(id: string) {
  const r = await db.query("SELECT * FROM catalogue_programmes WHERE id=$1", [
    id,
  ]);
  return r.rowCount ? course.parse(r.rows[0]) : null;
}
export async function createCourse(title: string) {
  return course.parse(
    (
      await db.query(
        "INSERT INTO catalogue_programmes(title) VALUES($1) RETURNING *",
        [title],
      )
    ).rows[0],
  );
}
export async function changeCourse(
  c: Extract<ProgrammeCommand, { action: "save" | "publishProgramme" }>,
) {
  const r =
    c.action === "save"
      ? await db.query(
          "UPDATE catalogue_programmes SET entries=$3,version=version+1 WHERE id=$1 AND version=$2 RETURNING *",
          [c.courseId, c.version, JSON.stringify(c.entries)],
        )
      : await db.query(
          "UPDATE catalogue_programmes SET published=entries,version=version+1 WHERE id=$1 AND version=$2 RETURNING *",
          [c.courseId, c.version],
        );
  return r.rowCount ? course.parse(r.rows[0]) : null;
}
export async function courseUsages(materialId: string) {
  return (
    await db.query("SELECT * FROM catalogue_programmes ORDER BY title,id")
  ).rows
    .map((r) => course.parse(r))
    .filter((c) =>
      placements([...c.entries, ...(c.published ?? [])]).some(
        (l) => l.materialId === materialId,
      ),
    )
    .map((c) => ({ title: c.title, route: "/courses/" + c.id }));
}
