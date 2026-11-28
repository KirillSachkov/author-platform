import { z } from "zod";
import {
  programmeCommand,
  placements,
} from "../../../../packages/contracts/programmes.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import {
  materialFacts,
  createCourseLesson,
  publishedMaterial,
  publishLessons,
  publicationAsset,
} from "../materials/index.js";
import { authorizeAuthor } from "../delegation/index.js";
import { resolveAccount } from "../identity/index.js";
import { hasCourseGrant } from "../access/index.js";
import {
  changeCourse,
  addLesson,
  publishedCoursesFor,
  courses,
  createCourse,
  getCourse,
} from "./adapters/database.js";
import { courseUsages as findUsages } from "./adapters/database.js";
export function courseUsages(materialId: string) {
  return findUsages(materialId);
}
const error = (status: number, error: string) =>
  Response.json({ error }, { status });
export async function handleCourses(req: Request) {
  const path = new URL(req.url).pathname;
  const parts = path
    .split("/")
    .slice(4)
    .map((part) => part.toLowerCase());
  if (path === "/api/v1/lessons" || path.startsWith("/api/v1/lessons/")) {
    const [mid, assets, key] = parts;
    if (
      req.method !== "GET" ||
      !mid ||
      !z.uuid().safeParse(mid).success ||
      !(
        parts.length === 1 ||
        (parts.length === 3 &&
          assets === "assets" &&
          z.uuid().safeParse(key).success)
      )
    )
      return error(404, "not_found");
    const account = await resolveAccount(req.headers);
    const entitled =
      account?.role === "author" ||
      (!!account &&
        (await hasCourseGrant(
          account.accountId,
          await publishedCoursesFor(mid),
        )));
    return readLesson(mid, key, account, entitled);
  }
  if (req.method === "POST" && parts.length === 0) {
    const auth = await authorizeAuthor(req.headers);
    if (auth instanceof Response) return auth;
    if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
      return error(415, "json_required");
    const parsed = programmeCommand.safeParse(await readJson(req, 160000));
    if (!parsed.success) return error(400, "invalid_command");
    const c = parsed.data;
    switch (c.action) {
      case "list":
        return Response.json({ courses: await courses(true) });
      case "addLesson": {
        const lesson = await addLesson(c, (client) =>
          createCourseLesson(client, c.title, c.text, c.publish),
        );
        return lesson
          ? Response.json(lesson)
          : error(409, "programme_conflict");
      }
      case "create":
        return Response.json(await createCourse(c.title));
      case "read": {
        const row = await getCourse(c.courseId);
        return row
          ? Response.json({ course: row, materials: await materialFacts() })
          : error(404, "not_found");
      }
      case "publishLessons":
        return (await publishLessons(c.lessons))
          ? Response.json({ ok: true })
          : error(409, "edition_conflict");
      case "save": {
        const ids = [
          ...new Set(placements(c.entries).map((p) => p.materialId)),
        ];
        if ((await materialFacts(ids)).length !== ids.length)
          return error(400, "unknown_material");
      }
    }
    const row = await changeCourse(c);
    return row ? Response.json(row) : error(409, "programme_conflict");
  }
  if (req.method !== "GET") return error(405, "method");
  const account = await resolveAccount(req.headers);
  const author = account?.role === "author";
  if (!parts.length)
    return Response.json({ author, courses: await courses(author) });
  const [id, lessons, mid, assets, key] = parts;
  if (!id || !z.uuid().safeParse(id).success) return error(404, "not_found");
  const row = await getCourse(id);
  if (!row || !row.published) return error(404, "not_found");
  const refs = placements(row.published);
  if (parts.length === 1) {
    const facts = (await materialFacts(refs.map((p) => p.materialId)))
      .filter((m) => m.released !== null)
      .map(({ id, title, open }) => ({ id, title, open }));
    const released = new Set(facts.map((m) => m.id));
    const entries = row.published.flatMap((e): typeof row.entries =>
      "lessons" in e
        ? [
            {
              ...e,
              lessons: e.lessons.filter((p) => released.has(p.materialId)),
            },
          ]
        : released.has(e.materialId)
          ? [e]
          : [],
    );
    return Response.json({
      id,
      title: row.title,
      entries,
      materials: facts,
      author,
    });
  }
  if (
    !mid ||
    lessons !== "lessons" ||
    !refs.some((p) => p.materialId === mid) ||
    !(
      parts.length === 3 ||
      (parts.length === 5 &&
        assets === "assets" &&
        z.uuid().safeParse(key).success)
    )
  )
    return error(404, "not_found");
  const allowed =
    author || (!!account && (await hasCourseGrant(account.accountId, id)));
  return readLesson(mid, key, account, allowed);
}
async function readLesson(
  mid: string,
  key: string | undefined,
  account: Awaited<ReturnType<typeof resolveAccount>>,
  allowed: boolean,
) {
  const material = await publishedMaterial(mid, allowed);
  if (!material) {
    const info = (await materialFacts([mid]))[0];
    return info?.released
      ? error(account ? 403 : 401, "course_required")
      : error(404, "not_found");
  }
  return key
    ? publicationAsset(material, key)
    : Response.json({ material, author: account?.role === "author" });
}
