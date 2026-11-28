import { activity } from "../learning/index.js";
import { activeCourses } from "../access/index.js";
import { materialFacts, publishedMaterial } from "../materials/index.js";
import { publishedProgrammes } from "./adapters/database.js";
import { placements } from "../../../../packages/contracts/programmes.js";
export async function library(account: {
  accountId: string;
  role: "author" | "buyer";
}) {
  const [history, grants, programmes] = await Promise.all([
    activity(account.accountId),
    activeCourses(account.accountId),
    publishedProgrammes(),
  ]);
  const owned = new Set(grants);
  const facts = new Map(
    (await materialFacts(history.map((h) => h.material))).map((m) => [m.id, m]),
  );
  const materials: {
    id: string;
    title: string;
    courseId: string | null;
    completed: boolean;
    route: string;
  }[] = [];
  for (const item of history) {
    const info = facts.get(item.material);
    if (!info?.released) continue;
    const containing = programmes.filter((c) =>
      placements(c.published ?? []).some((p) => p.materialId === item.material),
    );
    const course = containing.find((c) => owned.has(c.id)) ?? containing[0];
    if (
      !info.open &&
      account.role !== "author" &&
      !(course && owned.has(course.id))
    )
      continue;
    const edition = await publishedMaterial(item.material, info.generation);
    if (!edition) continue;
    const route =
      (course ? "/courses/" + course.id : "") + "/lessons/" + item.material;
    const block = edition.blocks.find(
      (b) => b.id === item.last_block && b.body.kind === "video",
    );
    materials.push({
      id: item.material,
      title: edition.title,
      courseId: course?.id ?? null,
      completed: item.completed,
      route: route + (block ? "#video-" + block.id : ""),
    });
  }
  const courses = programmes
    .filter(
      (c) => owned.has(c.id) || materials.some((m) => m.courseId === c.id),
    )
    .map(({ id, title }) => ({
      id,
      title,
      continueRoute:
        materials.find((m) => m.courseId === id && !m.completed)?.route ?? null,
    }));
  return { courses, materials, purchases: null };
}
