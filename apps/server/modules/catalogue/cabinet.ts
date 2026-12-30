import { lessonAccess, transferredTerms } from "../access/index.js";
import { courseHistory } from "../learning/index.js";
import { liveSessions } from "../funnels/index.js";
import { publishedLessonSummaries } from "../materials/index.js";
import { placements } from "../../../../packages/contracts/programmes.js";
import {
  cabinetView,
  type Cabinet,
  type CourseCard,
} from "../../../../packages/contracts/cabinet.js";
import { publishedProgrammes } from "./adapters/database.js";
import { readerGuides } from "./club-guides.js";
import { freshPublication, knowledge } from "./knowledge.js";
import { factCards } from "./cards.js";
import { learnerProgramme } from "./learner-programme.js";

import type { AccountView } from "../../../../packages/contracts/identity.js";

export async function cabinet(account: AccountView): Promise<Cabinet> {
  const [access, programmes, history, own, sessions, guides, transfer] =
    await Promise.all([
      lessonAccess(account),
      publishedProgrammes(),
      courseHistory(account.accountId),
      knowledge(account, new URLSearchParams("filter=mine")),
      liveSessions(account),
      readerGuides(account, null),
      transferredTerms(account.accountId),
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
    new Map(history.lessons.map((m) => [m.material, m.last_block])),
  );
  const courses = readable.map(({ row, view }): CourseCard => {
    const { resume } = view.progress;
    const publishedAt = row.first_published_at?.toISOString() ?? null;
    const fact = resume && facts.get(resume.id);
    return {
      id: row.id,
      title: row.title,
      cover: row.cover,
      publishedAt,
      fresh:
        !view.progress.visitedAt &&
        !view.progress.done &&
        freshPublication(publishedAt),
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
  return cabinetView.parse({
    email: account.email,
    author: account.role === "author",
    club: {
      expires: access.club?.expires?.toISOString() ?? null,
      ...(access.club?.lifetime ? { lifetime: true } : {}),
      previous: access.club?.previous?.toISOString() ?? null,
    },
    transfer,
    mine: own.cards.length,
    saved: own.cards.filter((card) => "saved" in card && card.saved).length,
    lives: sessions.items.length > 0,
    navigator: guides.some((g) => g.kind === "navigation"),
    courses,
  });
}
