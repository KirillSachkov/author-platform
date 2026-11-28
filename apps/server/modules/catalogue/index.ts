import { library } from "./library.js";
import { completed, mark, position, savePosition } from "../learning/index.js";
import { publishedRecordingId } from "../materials/index.js";
import { z } from "zod";
import {
  programmeCommand,
  placements,
} from "../../../../packages/contracts/programmes.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import {
  issuePlayback,
  authorizePlayback,
  type PlaybackContext,
  materialFacts,
  createCourseLesson,
  publishedMaterial,
  publishLessons,
  publicationAsset,
} from "../materials/index.js";
import { authorizeAuthor, delegationActive } from "../delegation/index.js";
import {
  resolveAccount,
  playbackSessionId,
  isAuthor,
  sessionActive,
} from "../identity/index.js";
import { lessonAllowed } from "../access/index.js";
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
  if (req.method === "GET" && path === "/api/v1/courses/library") {
    const account = await resolveAccount(req.headers);
    return account
      ? Response.json(await library(account))
      : error(401, "sign_in_required");
  }
  if (req.method === "POST" && parts.at(-1) === "progress") {
    const standalone = path.startsWith("/api/v1/lessons/");
    const mid = standalone ? parts[0] : parts[2];
    const course = standalone ? null : parts[0];
    if (
      !(standalone
        ? parts.length === 2
        : parts.length === 4 &&
          parts[1] === "lessons" &&
          z.uuid().safeParse(course).success) ||
      !mid ||
      !z.uuid().safeParse(mid).success
    )
      return error(404, "not_found");
    const account = await resolveAccount(req.headers);
    if (!account) return error(401, "sign_in_required");
    const edition = await editionAccess(mid, course ?? null, account);
    if (!edition) return error(404, "not_found");
    if (!edition.allowed) return error(403, "course_required");
    const input = z
      .union([
        z.strictObject({ completed: z.boolean() }),
        z.strictObject({
          block: z.uuid(),
          recording: z.uuid(),
          seconds: z.number().nonnegative().max(31536000),
        }),
      ])
      .safeParse(await readJson(req, 4096));
    if (!input.success) return error(400, "invalid_progress");
    if ("completed" in input.data)
      await mark(account.accountId, mid, input.data.completed);
    else {
      const { block, recording, seconds } = input.data;
      if (
        (await publishedRecordingId(mid, block, edition.info.generation)) !==
        recording
      )
        return error(409, "recording_changed");
      await savePosition(account.accountId, mid, block, recording, seconds);
    }
    return Response.json({ ok: true });
  }
  if (path === "/api/v1/lessons" || path.startsWith("/api/v1/lessons/")) {
    const [mid, assets, key] = parts;
    if (
      req.method !== "GET" ||
      !mid ||
      !z.uuid().safeParse(mid).success ||
      !(
        parts.length === 1 ||
        (parts.length === 3 &&
          (assets === "assets" || assets === "playback") &&
          z.uuid().safeParse(key).success)
      )
    )
      return error(404, "not_found");
    return readLesson(mid, key, assets, req.headers, null);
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
        (assets === "assets" || assets === "playback") &&
        z.uuid().safeParse(key).success)
    )
  )
    return error(404, "not_found");
  return readLesson(mid, key, assets, req.headers, id);
}

async function editionAccess(
  mid: string,
  course: string | null,
  account: { accountId: string; role: "author" | "buyer" } | null,
) {
  const info = (await materialFacts([mid]))[0];
  if (!info?.released) return null;
  const courses = await publishedCoursesFor(mid);
  if (course && !courses.includes(course)) return null;
  const allowed = await lessonAllowed(
    account,
    "published",
    info.open,
    course ? [course] : courses,
  );
  return { info, allowed };
}
async function readLesson(
  mid: string,
  key: string | undefined,
  resource: string | undefined,
  headers: Headers,
  course: string | null,
) {
  const account = await resolveAccount(headers);
  const edition = await editionAccess(mid, course, account);
  if (!edition) return error(404, "not_found");
  if (!edition.allowed) return error(account ? 403 : 401, "course_required");
  if (key && resource === "playback") {
    const session = account ? await playbackSessionId(headers) : null;
    if (account && !session) return error(401, "session_expired");
    const playback = await issuePlayback(
      {
        material: mid,
        block: key,
        course,
        preview: false,
        account: account?.accountId ?? null,
        session: session ?? null,
        delegation: null,
      },
      edition.info.open,
      edition.info.generation,
    );
    if (!playback.ok) return playback;
    const data = z
      .object({ embed: z.url(), recording: z.uuid() })
      .parse(await playback.json());
    return Response.json({
      ...data,
      seconds: account ? await position(account.accountId, data.recording) : 0,
    });
  }
  const material = await publishedMaterial(mid, edition.info.generation);
  if (!material) return error(409, "edition_changed");
  return key
    ? publicationAsset(material, key)
    : Response.json({
        material,
        author: account?.role === "author",
        completed: account ? await completed(account.accountId, mid) : null,
      });
}
export function providerAuthorization(req: Request) {
  return authorizePlayback(req, async (ctx: PlaybackContext) => {
    if (
      ctx.account &&
      !(ctx.delegation
        ? await delegationActive(ctx.account, ctx.delegation)
        : ctx.session && (await sessionActive(ctx.account, ctx.session)))
    )
      return false;
    const account = ctx.account
      ? {
          accountId: ctx.account,
          role: (await isAuthor(ctx.account))
            ? ("author" as const)
            : ("buyer" as const),
        }
      : null;
    if (ctx.preview) return lessonAllowed(account, "preview", false, []);
    const edition = await editionAccess(ctx.material, ctx.course, account);
    return (
      edition?.allowed === true && edition.info.generation === ctx.generation
    );
  });
}
