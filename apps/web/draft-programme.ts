import { z } from "zod";
import {
  course,
  lessonInfo,
  placements,
} from "../../packages/contracts/programmes.js";
import type { LearnerProgramme } from "../../packages/contracts/learning.js";

export const programmeDraft = z.object({
  course,
  materials: z.array(lessonInfo),
});

export function previewProgramme({
  course,
  materials,
}: z.infer<typeof programmeDraft>): LearnerProgramme {
  const facts = new Map(materials.map((m) => [m.id, m]));
  const placed = placements(course.entries);
  const lessons = [...new Set(placed.map((p) => p.materialId))].flatMap(
    (id) => {
      const m = facts.get(id);
      return m
        ? [
            {
              id,
              title: m.title,
              open: m.open,
              video: m.video ?? false,
              route: `/courses/${course.id}/lessons/${id}` as const,
            },
          ]
        : [];
    },
  );
  return {
    id: course.id,
    title: course.title,
    cover: course.cover,
    full: true,
    entries: course.entries,
    materials: lessons,
    progress: {
      total: new Set(placed.filter((p) => !p.optional).map((p) => p.materialId))
        .size,
      done: 0,
      completedAt: null,
      visitedAt: null,
      newLessons: [],
      missing: null,
      resume: lessons[0] ?? null,
    },
  };
}
