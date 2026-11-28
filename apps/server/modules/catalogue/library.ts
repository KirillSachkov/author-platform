import { activity, courseVisits } from "../learning/index.js";
import { activeCourses } from "../access/index.js";
import { materialFacts, publishedMaterial } from "../materials/index.js";
import { publishedProgrammes } from "./adapters/database.js";
import { placements } from "../../../../packages/contracts/programmes.js";
export async function library(account: {
  accountId: string;
  role: "author" | "buyer";
}) {
  const [history, grants, programmes, visits] = await Promise.all([
    activity(account.accountId),
    activeCourses(account.accountId),
    publishedProgrammes(),
    courseVisits(account.accountId),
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
    const accessible = containing.filter(
      (c) => info.open || account.role === "author" || owned.has(c.id),
    );
    if (!info.open && account.role !== "author" && !accessible.length) continue;
    const course = accessible.find((c) => c.id === item.last_course);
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
  const courses = programmes.flatMap((c) => {
    const current = new Set(
      placements(c.published ?? []).map((p) => p.materialId),
    );
    const eligible = visits.filter(
      (v) =>
        v.course === c.id &&
        current.has(v.material) &&
        (owned.has(c.id) ||
          account.role === "author" ||
          facts.get(v.material)?.open),
    );
    const last = eligible
      .map((v) => materials.find((m) => m.id === v.material))
      .find((m) => m && !m.completed);
    if (
      !owned.has(c.id) &&
      !eligible.some((v) => materials.some((m) => m.id === v.material))
    )
      return [];
    return [
      {
        id: c.id,
        title: c.title,
        continueRoute: last
          ? "/courses/" +
            c.id +
            "/lessons/" +
            last.id +
            (last.route.includes("#")
              ? last.route.slice(last.route.indexOf("#"))
              : "")
          : null,
      },
    ];
  });
  return { courses, materials, purchases: null };
}
