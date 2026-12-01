import { lessonAccess } from "../access/index.js";
import { bookmarks, courseHistory } from "../learning/index.js";
import { liveSessions } from "../funnels/index.js";
import { publishedLessonSummaries } from "../materials/index.js";
import { placements } from "../../../../packages/contracts/programmes.js";
import {
  cabinetView,
  type Cabinet,
  type CourseCard,
} from "../../../../packages/contracts/cabinet.js";
import { clubGuides, publishedProgrammes } from "./adapters/database.js";
import { factCards } from "./cards.js";
import { learnerProgramme } from "./learner-programme.js";

export async function cabinet(account: {
  accountId: string;
  email: string;
  role: "author" | "buyer";
}): Promise<Cabinet> {
  const [access, programmes, history, saved, sessions, guides] =
    await Promise.all([
      lessonAccess(account),
      publishedProgrammes(),
      courseHistory(account.accountId),
      bookmarks(account.accountId),
      liveSessions(account),
      clubGuides(),
    ]);
  const visible = programmes.filter((c) => access.allowsCourse(c.id));
  const summaries = await publishedLessonSummaries(
    visible.flatMap((c) =>
      placements(c.published ?? []).map((p) => p.materialId),
    ),
  );
  const readable = visible.map((row) => ({
    row,
    view: learnerProgramme(row, summaries, history),
  }));
  const facts = await factCards(
    readable.flatMap(({ view }) =>
      view.progress.resume ? [view.progress.resume.id] : [],
    ),
    account.accountId,
  );
  const courses = readable.map(({ row, view }): CourseCard => {
    const { resume } = view.progress;
    const fact = resume && facts.get(resume.id);
    return {
      id: row.id,
      title: row.title,
      cover: row.cover,
      modules: view.entries.filter((e) => "lessons" in e).length,
      lessons: view.progress.total,
      club: access.clubCourses.has(row.id),
      updated: view.progress.newLessons.length > 0,
      progress: view.progress as CourseCard["progress"],
      stopped: fact?.position
        ? { position: fact.position, seconds: fact.seconds }
        : null,
    };
  });
  // The last opened programme leads, then the catalogue order.
  courses.sort((a, b) =>
    (b.progress?.visitedAt ?? "").localeCompare(a.progress?.visitedAt ?? ""),
  );
  const own = new Set([
    ...saved.map((row) => row.material_id),
    ...access.received.map((row) => row.material_id),
  ]);
  return cabinetView.parse({
    email: account.email,
    author: account.role === "author",
    club: {
      expires: access.club?.expires?.toISOString() ?? null,
      previous: access.club?.previous?.toISOString() ?? null,
    },
    mine: own.size,
    lives: sessions.items.length > 0,
    navigator:
      (account.role === "author" || Boolean(access.club?.expires)) &&
      guides.some((g) => g.kind === "navigation" && !g.scope && g.published),
    courses,
  });
}
