import { deliveredFiles } from "./delivered-files.js";
import { purchaseHistory } from "../commerce/index.js";
import { learnerCourses, videoAnchor } from "./learner-programme.js";
import { courseHistory } from "../learning/index.js";
import { lessonAccess } from "../access/index.js";
import { materialFacts, publishedLessonSummaries } from "../materials/index.js";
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
  const opened = history.lessons.map((h) => h.material);
  const [released, summaries] = await Promise.all([
    materialFacts(opened),
    publishedLessonSummaries(opened),
  ]);
  const facts = new Map(released.map((m) => [m.id, m]));
  const editions = new Map(summaries.map((m) => [m.id, m]));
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
    const edition = editions.get(item.material);
    if (!edition) continue;
    const route =
      (course ? "/courses/" + course.id : "") + "/lessons/" + item.material;
    materials.push({
      id: item.material,
      title: edition.title,
      courseId: course?.id ?? null,
      completed: item.completed,
      route,
      videoBlocks: edition.videoBlocks,
      lastBlock: item.last_block,
    });
  }
  const accessible = programmes.filter((c) => owned.has(c.id));
  const courses = await learnerCourses(accessible, history);
  const files = await deliveredFiles(access.receipts, true);
  const botFiles = files.map(({ id, title, source, content }) => ({
    id,
    title,
    source,
    content,
  }));
  return {
    botFiles,
    courses,
    materials: materials.map(
      ({ id, title, courseId, completed, route, lastBlock, videoBlocks }) => ({
        id,
        title,
        courseId,
        completed,
        route: route + videoAnchor(lastBlock, videoBlocks),
      }),
    ),
    purchases: await purchaseHistory(account.accountId),
  };
}

export async function continuation(account: {
  accountId: string;
  role: "buyer" | "author";
}) {
  const access = await lessonAccess(account);
  if (!access.grants.size) return null;
  const courses = await publishedProgrammes([...access.grants]);
  const history = await courseHistory(account.accountId, {
    courses: courses.map((c) => c.id),
    materials: courses.flatMap((c) =>
      placements(c.published ?? []).map((p) => p.materialId),
    ),
  });
  return (
    (await learnerCourses(courses, history)).find((c) => c.progress.resume) ??
    null
  );
}
