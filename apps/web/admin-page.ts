import { z } from "zod";
import { authorView } from "../../packages/contracts/identity.js";
import {
  course,
  courseSummary,
  lessonInfo,
  placements,
  unpublished,
} from "../../packages/contracts/programmes.js";
import { plural } from "./cabinet-shell.js";

export async function readAuthor(cookie: string) {
  const reply = await fetch(new URL("/api/v1/author", process.env.API_URL), {
    headers: { cookie },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!reply.ok) throw new Error("Author unavailable");
  return authorView.parse(await reply.json());
}

async function programmeCommand(cookie: string, body: unknown) {
  const reply = await fetch(new URL("/api/v1/courses", process.env.API_URL), {
    method: "POST",
    headers: { cookie, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!reply.ok) throw new Error("Programmes unavailable");
  return (await reply.json()) as unknown;
}
const programme = z.object({ course, materials: z.array(lessonInfo) });
export async function readProgrammes(cookie: string) {
  const { courses } = z
    .object({ courses: z.array(courseSummary) })
    .parse(await programmeCommand(cookie, { action: "list" }));
  const programmes = [];
  // One programme at a time keeps a long catalogue from crowding the database.
  for (const { id } of courses) {
    const view = programme.parse(
      await programmeCommand(cookie, { action: "read", courseId: id }),
    );
    const pending = unpublished(view.course, view.materials);
    programmes.push({
      ...view.course,
      lessons: placements(view.course.entries).filter((l) => !l.optional)
        .length,
      drafts: pending.lessons.map((m) => m.title),
      pending,
    });
  }
  return programmes;
}
export type Programme = Awaited<ReturnType<typeof readProgrammes>>[number];
export const draftsCount = (n: number) =>
  plural(n, ["черновик", "черновика", "черновиков"]);

// What the author is told about the publication of a programme.
export function publicationState(p: Programme) {
  return !p.published
    ? "new"
    : p.drafts.length
      ? "drafts"
      : p.pending.programme
        ? "changes"
        : "published";
}
