import { deliveredMaterialIds } from "../activity/index.js";
import { readDeliveredFiles } from "../funnels/index.js";
import { sampleFile } from "../../../../packages/contracts/telegram.js";
import { purchaseHistory } from "../commerce/index.js";
import { learnerProgramme } from "./learner-programme.js";
import { courseHistory } from "../learning/index.js";
import { lessonAccess } from "../access/index.js";
import {
  materialFacts,
  publishedMaterial,
  publishedLessonSummaries,
} from "../materials/index.js";
import { publishedProgrammes } from "./adapters/database.js";
import { placements } from "../../../../packages/contracts/programmes.js";
export async function library(account: {
  accountId: string;
  role: "author" | "buyer";
}) {
  const [history, access, programmes] = await Promise.all([
    courseHistory(account.accountId),
    lessonAccess(account),
    publishedProgrammes(),
  ]);
  const owned = access.grants;
  const facts = new Map(
    (await materialFacts(history.lessons.map((h) => h.material))).map((m) => [
      m.id,
      m,
    ]),
  );
  const materials: {
    id: string;
    title: string;
    courseId: string | null;
    completed: boolean;
    route: string;
    videoBlocks: string[];
    lastBlock: string | null;
  }[] = [];
  for (const item of history.lessons) {
    const info = facts.get(item.material);
    if (!info?.released) continue;
    const containing = programmes.filter((c) =>
      placements(c.published ?? []).some((p) => p.materialId === item.material),
    );
    if (
      !access.allows(
        "published",
        info.open,
        containing.map((c) => c.id),
        item.material,
      )
    )
      continue;
    const course = containing.find(
      (c) =>
        c.id === item.last_course &&
        access.allows("published", info.open, [c.id], item.material),
    );
    const edition = await publishedMaterial(item.material, info.generation);
    if (!edition) continue;
    const route =
      (course ? "/courses/" + course.id : "") + "/lessons/" + item.material;
    const videoBlocks = edition.blocks
      .filter((b) => b.body.kind === "video")
      .map((b) => b.id);
    materials.push({
      id: item.material,
      title: edition.title,
      courseId: course?.id ?? null,
      completed: item.completed,
      route,
      videoBlocks,
      lastBlock: item.last_block,
    });
  }
  const accessible = programmes.filter((c) => owned.has(c.id));
  const summaries = await publishedLessonSummaries(
    accessible.flatMap((c) =>
      placements(c.published ?? []).map((p) => p.materialId),
    ),
  );
  const courses = accessible
    .map((c) => {
      const { progress } = learnerProgramme(c, summaries, history);
      return {
        id: c.id,
        title: c.title,
        progress,
        continueRoute: progress.visitedAt
          ? (progress.resume?.route ?? null)
          : null,
      };
    })
    .sort((a, b) =>
      (b.progress.visitedAt ?? "").localeCompare(a.progress.visitedAt ?? ""),
    );
  const deliveries = await deliveredMaterialIds(account.accountId);
  const botFiles = await readDeliveredFiles(
    deliveries.filter((id) => id !== null),
  );
  if (deliveries.includes(null)) botFiles.push(sampleFile);
  return {
    botFiles,
    courses,
    materials: materials.map(
      ({ id, title, courseId, completed, route, lastBlock, videoBlocks }) => ({
        id,
        title,
        courseId,
        completed,
        route:
          route +
          (lastBlock && videoBlocks.includes(lastBlock)
            ? "#video-" + lastBlock
            : ""),
      }),
    ),
    purchases: await purchaseHistory(account.accountId),
  };
}
