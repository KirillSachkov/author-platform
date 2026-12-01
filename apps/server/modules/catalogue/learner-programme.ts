import {
  placements,
  type Cover,
  type Outline,
} from "../../../../packages/contracts/programmes.js";
import type { PublicationFact } from "../../../../packages/contracts/learning.js";
import { publishedLessonSummaries } from "../materials/index.js";
import { courseHistory } from "../learning/index.js";

type Summary = Awaited<ReturnType<typeof publishedLessonSummaries>>[number];
type History = Awaited<ReturnType<typeof courseHistory>>;
export type PublishedCourse = {
  id: string;
  title: string;
  published: Outline | null;
  cover?: Cover;
};

export function publishedComposition(
  course: PublishedCourse,
  summaries: Summary[],
) {
  const published = new Set(summaries.map((m) => m.id));
  const entries = (course.published ?? []).flatMap((entry): Outline => {
    if (!("lessons" in entry))
      return published.has(entry.materialId) ? [entry] : [];
    return [
      {
        ...entry,
        lessons: entry.lessons.filter((p) => published.has(p.materialId)),
      },
    ];
  });
  const ordered = placements(entries);
  return {
    id: course.id,
    entries,
    materials: [...new Set(ordered.map((p) => p.materialId))],
    required: [
      ...new Set(ordered.filter((p) => !p.optional).map((p) => p.materialId)),
    ],
  };
}

export function learnerProgramme(
  course: PublishedCourse,
  summaries: Summary[],
  history: History,
  cards?: Map<string, PublicationFact>,
) {
  const composition = publishedComposition(course, summaries);
  const { entries, materials, required } = composition;
  const completion = history.completions.find((s) => s.course === course.id);
  const facts = new Map(summaries.map((m) => [m.id, m]));
  const marks = new Map(history.lessons.map((m) => [m.material, m]));
  const visit = history.visits.find(
    (v) => v.course === course.id && materials.includes(v.material),
  );
  const visited = visit?.material;
  const unfinished = required.filter((id) => !marks.get(id)?.completed);
  const index = visited ? materials.indexOf(visited) : -1;
  const next =
    visited && !marks.get(visited)?.completed
      ? visited
      : (unfinished.find((id) => materials.indexOf(id) > index) ??
        unfinished[0] ??
        visited ??
        materials[0]);
  const lessons = materials.map((id) => {
    const fact = facts.get(id)!;
    const mark = marks.get(id);
    const route = "/courses/" + course.id + "/lessons/" + id;
    return {
      id,
      title: fact.title,
      open: fact.open,
      completed: mark?.completed ?? false,
      video: fact.videoBlocks.length > 0,
      route: route + videoAnchor(mark?.last_block, fact.videoBlocks),
    };
  });
  return {
    id: course.id,
    title: course.title,
    cover: course.cover,
    full: true,
    entries,
    materials: lessons.map((m) => ({ ...m, fact: cards?.get(m.id) })),
    progress: {
      done: required.length - unfinished.length,
      total: required.length,
      completedAt: completion?.completed_at.toISOString() ?? null,
      newLessons: completion
        ? materials.filter((id) => !completion.materials.includes(id))
        : [],
      resume: lessons.find((m) => m.id === next) ?? null,
      visitedAt: visit?.visited_at.toISOString() ?? null,
      missing: unfinished[0] ?? null,
    },
  };
}

export function videoAnchor(
  lastBlock: string | null | undefined,
  publishedBlocks: string[],
) {
  return lastBlock && publishedBlocks.includes(lastBlock)
    ? "#video-" + lastBlock
    : "";
}
export async function learnerCourses(
  courses: PublishedCourse[],
  history: History,
) {
  const summaries = await publishedLessonSummaries(
    courses.flatMap((c) =>
      placements(c.published ?? []).map((p) => p.materialId),
    ),
  );
  return courses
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
}
