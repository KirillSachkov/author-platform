import { publishedComponents, lessonComponents } from "./adapters/library.js";
import {
  type ComponentRef,
  libraryPath,
} from "../../../../packages/contracts/club-library.js";
import { handleClubLibrary } from "./club-library.js";
import { handleResources } from "./resources.js";
import { catalogueAccount } from "./catalogue-account.js";
import { playbackReply } from "../../../../packages/contracts/learning.js";
import { handleLive, authorLive } from "./live.js";
import { imageWidth } from "../../../../packages/contracts/materials.js";
import {
  announcementsFor,
  optionalNews,
  pinAnnouncement,
  publishAnnouncement,
  notifyPublicationReaders,
} from "../funnels/index.js";
import { learnerProgramme, publishedComposition } from "./learner-programme.js";
import { courseHistory } from "../learning/index.js";
import { recordVisit } from "../activity/index.js";
import { cabinet } from "./cabinet.js";
import { factCards } from "./cards.js";
import { handleClubGuides } from "./club-guides.js";
import { handleClub } from "./club.js";
import { knowledge, authorLibrary } from "./knowledge.js";
import { bookmarks, setBookmark } from "../learning/index.js";
import { openedPublication, publicationFromToken } from "../access/index.js";
import { continuation, library } from "./library.js";
import {
  completed,
  mark,
  position,
  savePosition,
  visit,
} from "../learning/index.js";
import { publishedRecordingId } from "../materials/index.js";
import { z } from "zod";
import {
  programmeCommand,
  placements,
} from "../../../../packages/contracts/programmes.js";
import type { TransactionQuery } from "../../../../packages/runtime/transaction-query.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import {
  sessionTickets,
  issuePlayback,
  authorizePlayback,
  materialFacts,
  publishedLessonSummaries,
  createCourseLesson,
  publishedMaterial,
  publishLessons,
  syncVideoPrivacy,
  editionAsset,
  attachmentSizes,
} from "../materials/index.js";
import { authorizeAuthor } from "../delegation/index.js";
import {
  sessionActive,
  isAuthor,
  playbackSessionId,
} from "../identity/index.js";
import { clubIncludes, lessonAccess } from "../access/index.js";
import {
  publishedResources,
  resourcePublished as isPublished,
  lockedCourses,
  changeCourse,
  addLesson,
  publishedCoursesFor,
  publishedProgrammes,
  courses,
  createCourse,
  getCourse,
} from "./adapters/database.js";
import { courseUsages as findUsages } from "./adapters/database.js";
export async function coursesReady(query: TransactionQuery, ids: string[]) {
  const programmes = await lockedCourses(query, ids);
  if (programmes.length !== ids.length) return false;
  const lessons = await publishedLessonSummaries(
    programmes.flatMap((c) =>
      placements(c.published ?? []).map((p) => p.materialId),
    ),
    query,
  );
  return programmes.every(
    (c) => publishedComposition(c, lessons).materials.length > 0,
  );
}

export async function resourcePublished(id: string | ComponentRef) {
  return typeof id === "string"
    ? isPublished(id)
    : (await publishedComponents([id])).length > 0;
}

export function courseUsages(materialId: string) {
  return findUsages(materialId);
}
const error = (status: number, error: string) =>
  Response.json({ error }, { status });
export function handleCourses(req: Request) {
  return serveCatalogue(req);
}
async function serveCatalogue(req: Request) {
  const path = new URL(req.url).pathname;
  if (path === libraryPath || path.startsWith(libraryPath + "/"))
    return handleClubLibrary(req);
  if (path === "/api/v1/courses/resources") return handleResources(req);
  if (path === "/api/v1/courses/club/guides") return handleClubGuides(req);
  if (path === "/api/v1/courses/club") return handleClub(req);
  const parts = path
    .split("/")
    .slice(4)
    .map((part) => part.toLowerCase());
  if (parts[0] === "live" && path.startsWith("/api/v1/courses/"))
    return handleLive(req, parts.slice(1));
  if (path === "/api/v1/courses/news-preference") {
    const account = await catalogueAccount(req.headers);
    if (!account) return error(401, "sign_in_required");
    if (req.method === "GET")
      return Response.json({ enabled: await optionalNews(account.accountId) });
    if (req.method !== "POST") return error(405, "method");
    const input = z
      .strictObject({ enabled: z.boolean() })
      .safeParse(await readJson(req, 4096));
    if (!input.success) return error(400, "invalid_command");
    const enabled = await optionalNews(account.accountId, input.data.enabled);
    return enabled === null
      ? error(401, "sign_in_required")
      : Response.json({ enabled });
  }
  if (
    req.method === "GET" &&
    parts[0] === "announcements" &&
    path.startsWith("/api/v1/courses/") &&
    parts.length <= 2
  ) {
    const id = parts[1] ?? null;
    if (id !== null && !z.uuid().safeParse(id).success)
      return error(404, "not_found");
    const items = await announcementsFor(
      await catalogueAccount(req.headers, true),
      id,
      new URL(req.url).searchParams.get("q")?.trim() ?? "",
    );
    return id && !items.length
      ? error(404, "not_found")
      : Response.json({ items });
  }
  if (req.method === "GET" && path === "/api/v1/courses/cabinet") {
    const account = await catalogueAccount(req.headers);
    return account
      ? Response.json(await cabinet(account), {
          headers: { "Cache-Control": "private, no-store" },
        })
      : error(401, "sign_in_required");
  }
  if (req.method === "GET" && path === "/api/v1/courses/continuation") {
    const account = await catalogueAccount(req.headers);
    return account
      ? Response.json(await continuation(account))
      : error(401, "sign_in_required");
  }
  if (req.method === "GET" && path === "/api/v1/courses/knowledge") {
    const account = await catalogueAccount(req.headers, true);
    const params = new URL(req.url).searchParams;
    if (params.get("author") === "1") {
      if (!account) return error(401, "sign_in_required");
      if (account.role !== "author") return error(403, "author_required");
      return Response.json(await authorLibrary(account.accountId), {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    return account
      ? Response.json(await knowledge(account, params), {
          headers: { "Cache-Control": "private, no-store" },
        })
      : error(401, "sign_in_required");
  }
  if (
    req.method === "POST" &&
    parts.length === 2 &&
    parts[1] === "bookmark" &&
    path.startsWith("/api/v1/lessons/")
  ) {
    const id = z.uuid().safeParse(parts[0]);
    if (!id.success) return error(404, "not_found");
    const account = await catalogueAccount(req.headers);
    if (!account) return error(401, "sign_in_required");
    const input = z
      .strictObject({ saved: z.boolean() })
      .safeParse(await readJson(req, 4096));
    if (!input.success) return error(400, "invalid_bookmark");
    if (
      input.data.saved &&
      !(await editionAccess(id.data, null, account))?.allowed
    )
      return error(403, "course_required");
    if (!(await setBookmark(account.accountId, id.data, input.data.saved)))
      return error(401, "sign_in_required");
    return Response.json({ saved: input.data.saved });
  }
  if (req.method === "GET" && path === "/api/v1/courses/library") {
    const account = await catalogueAccount(req.headers);
    return account
      ? Response.json(await library(account))
      : error(401, "sign_in_required");
  }
  if (req.method === "POST" && parts.at(-1) === "progress")
    return handleProgress(req, parts, path.startsWith("/api/v1/lessons/"));
  if (path === "/api/v1/lessons" || path.startsWith("/api/v1/lessons/")) {
    const [mid, assets, key] = parts;
    if (
      req.method === "POST" &&
      parts.length === 2 &&
      assets === "opened" &&
      mid &&
      z.uuid().safeParse(mid).success
    ) {
      const token = deliveryToken(req.headers);
      if (token) await openedPublication(token, mid);
      return new Response(null, { status: 204 });
    }
    if (
      req.method !== "GET" ||
      !mid ||
      !z.uuid().safeParse(mid).success ||
      !(
        parts.length === 1 ||
        (parts.length === 3 &&
          (assets === "assets" ||
            assets === "playback" ||
            assets === "recordings") &&
          z.uuid().safeParse(key).success)
      )
    )
      return error(404, "not_found");
    return readLesson(mid, key, assets, req, null);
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
      case "live":
        return authorLive(auth.accountId, c.command);
      case "reviewAnnouncement":
      case "announce": {
        if (
          "courseId" in c.audience &&
          !(await getCourse(c.audience.courseId))?.published
        )
          return error(404, "not_found");
        const result = await publishAnnouncement(c, auth.accountId);
        return result
          ? Response.json(result)
          : error(409, "programme_conflict");
      }
      case "pinAnnouncement":
        return (await pinAnnouncement(c.id, c.pinned))
          ? Response.json({ ok: true })
          : error(404, "not_found");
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
        const row = await getCourse(c.courseId, true);
        return row
          ? Response.json({ course: row, materials: await materialFacts() })
          : error(404, "not_found");
      }
      case "syncVideoPrivacy":
        return (await syncVideoPrivacy([c.materialId]))
          ? Response.json({ ok: true })
          : error(503, "embed_privacy_unconfirmed");
      case "publishLessons": {
        const outcome = await publishLessons(
          c.lessons,
          c.notifyReaders
            ? (query, publication) =>
                notifyPublicationReaders(
                  query,
                  publication,
                  publishedCoursesFor,
                )
            : undefined,
        );
        return outcome === true
          ? Response.json({ ok: true })
          : error(
              outcome === "embed_privacy_unconfirmed" ? 503 : 409,
              outcome || "edition_conflict",
            );
      }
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
  const account = await catalogueAccount(req.headers, true);
  const author = account?.role === "author";
  if (!parts.length) {
    const list = await courses(
      author && !new URL(req.url).searchParams.has("published"),
    );
    const access = await lessonAccess(account);
    return Response.json({
      author,
      courses: list.filter((c) => access.allowsCourse(c.id)),
    });
  }
  const [id, lessons, mid, assets, key] = parts;
  if (!id || !z.uuid().safeParse(id).success) return error(404, "not_found");
  const row = await getCourse(id);
  if (!row || !row.published) return error(404, "not_found");
  const refs = placements(row.published);
  if (parts.length === 1) {
    const access = await lessonAccess(account);
    const full = access.allowsCourse(id);
    const facts = (
      await publishedLessonSummaries(refs.map((p) => p.materialId))
    ).filter((m) => access.allows("published", m.open, [id], m.id));
    const released = new Set(facts.map((m) => m.id));
    if (!full && !released.size) return closed(account, [id], null);
    const entries = row.published.flatMap((entry): typeof row.entries => {
      if (!("lessons" in entry))
        return released.has(entry.materialId) ? [entry] : [];
      const lessons = entry.lessons.filter((p) => released.has(p.materialId));
      return full ? [{ ...entry, lessons }] : lessons;
    });
    if (
      account &&
      !(await recordVisit("programme.opened", {
        account: account.accountId,
        course: id,
      }))
    )
      return error(401, "sign_in_required");
    if (full && account)
      return Response.json({
        ...learnerProgramme(
          row,
          facts,
          await courseHistory(account.accountId),
          await factCards(
            facts.map((m) => m.id),
            account.accountId,
          ),
        ),
        author,
      });
    const cards = await factCards(
      facts.map((m) => m.id),
      account?.accountId,
    );
    return Response.json({
      id,
      title: full ? row.title : "Доступные материалы",
      full,
      entries,
      materials: facts.map((m) => ({ ...m, fact: cards.get(m.id) })),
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
  return readLesson(mid, key, assets, req, id);
}

async function handleProgress(
  req: Request,
  parts: string[],
  standalone: boolean,
) {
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
  const account = await catalogueAccount(req.headers);
  if (!account) return error(401, "sign_in_required");
  const edition = await editionAccess(mid, course ?? null, account);
  if (!edition) return error(404, "not_found");
  if (!edition.allowed) return error(403, "course_required");
  const input = z
    .union([
      z.strictObject({ visit: z.literal(true) }),
      z.strictObject({ completed: z.boolean() }),
      z.strictObject({
        block: z.uuid(),
        recording: z.uuid(),
        visitId: z.uuid(),
        seconds: z.number().nonnegative().max(31536000),
      }),
    ])
    .safeParse(await readJson(req, 4096));
  if (!input.success) return error(400, "invalid_progress");
  if ("visit" in input.data) {
    const visitId = await visit(account.accountId, mid, course ?? null);
    if (!visitId) return error(401, "sign_in_required");
    return Response.json(
      { visitId },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  if ("completed" in input.data) {
    const active = await mark(
      account.accountId,
      mid,
      input.data.completed,
      async (query) => {
        const allowed =
          account.role === "author" ? null : [...edition.access.grants];
        const courses = (await lockedCourses(query, allowed)).filter((c) =>
          placements(c.published ?? []).some(
            (p) => p.materialId === mid && !p.optional,
          ),
        );
        const facts = await publishedLessonSummaries(
          courses.flatMap((c) =>
            placements(c.published ?? []).map((p) => p.materialId),
          ),
          query,
        );
        return courses
          .map((c) => publishedComposition(c, facts))
          .filter((c) => c.required.includes(mid));
      },
    );
    if (!active) return error(401, "sign_in_required");
  } else {
    const { block, recording } = input.data;
    if (
      (await publishedRecordingId(mid, block, edition.info.generation)) !==
      recording
    )
      return error(409, "recording_changed");
    if (
      !(await savePosition({
        account: account.accountId,
        material: mid,
        ...input.data,
      }))
    )
      return error(409, "visit_changed");
  }
  return Response.json({ ok: true });
}
// A person who may not read it learns whether the subscription would open it.
async function closed(
  account: { accountId: string } | null,
  courses: string[],
  material: string | null,
) {
  if (!account) return error(401, "course_required");
  const club = await clubIncludes(courses, material);
  return Response.json({ error: "course_required", club }, { status: 403 });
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
  const access = await lessonAccess(account);
  const context = course ? [course] : courses;
  const allowed = access.allows("published", info.open, context, mid);
  return {
    info,
    access,
    allowed,
    courses,
    clubCourses: context.filter((id) => access.clubCourses.has(id)),
    purchasedCourses: courses.filter((id) => access.grants.has(id)),
  };
}
async function readLesson(
  mid: string,
  key: string | undefined,
  resource: string | undefined,
  request: Request,
  course: string | null,
) {
  const { headers } = request;
  const account = await catalogueAccount(headers);
  const edition = await editionAccess(mid, course, account);
  if (!edition) return error(404, "not_found");
  if (
    !edition.allowed ||
    (!account &&
      !course &&
      headers.get("cookie")?.includes("publication_delivery="))
  ) {
    const token = deliveryToken(headers);
    if (course || !token || (await publicationFromToken(token)) !== mid)
      return closed(account, course ? [course] : edition.courses, mid);
  }
  if (key && resource === "playback") {
    const session =
      !edition.info.open && account && edition.allowed
        ? await playbackSessionId(headers)
        : undefined;
    if (!edition.info.open && !session)
      return error(409, "viewer_session_unverified");
    const playback = await issuePlayback(
      mid,
      key,
      edition.info.generation,
      session && account
        ? { account: account.accountId, session, course, draft: false }
        : undefined,
    );
    if (!account || !playback.ok) return playback;
    const data = playbackReply.parse(await playback.json());
    return Response.json(
      { ...data, seconds: await position(account.accountId, data.recording) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }
  // A picture needs the rights of the lesson, not its text.
  if (key && resource === "assets") {
    const asked = new URL(request.url).searchParams.get("w");
    const width = asked === null ? undefined : imageWidth(asked);
    if (asked !== null && !width) return error(400, "invalid_width");
    return (
      (await editionAsset(
        mid,
        edition.info.generation,
        key,
        headers.get("if-none-match"),
        width,
      )) ?? error(409, "edition_changed")
    );
  }
  const material = await publishedMaterial(mid, edition.info.generation);
  if (!material) return error(409, "edition_changed");
  // Posters and range requests are not lesson visits.
  if (key && resource === "recordings") {
    if (!account) return error(403, "sign_in_required");
    const body = material.blocks.find((block) => block.id === key)?.body;
    if (body?.kind !== "text" || body.style !== "markdown")
      return error(404, "not_found");
    return Response.json(
      { text: body.text },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const placement = new URL(request.url).searchParams.get("placement");
  if (placement !== null) {
    material.blocks = material.blocks.filter(({ id, body }) =>
      placement === "resources"
        ? body.kind === "resource"
        : id === placement &&
          (body.kind === "resource" || body.kind === "clubComponent"),
    );
    if (!material.blocks.length) return error(404, "not_found");
  }
  // Only resolve placements from this authorized publication. A hidden card
  // removes its local note as well, including from delivery text.
  const ids = material.blocks.flatMap(({ body }) =>
    body.kind === "resource" ? [body.resourceId] : [],
  );
  const resources = ids.length ? await publishedResources(ids) : [];
  const visible = new Set(resources.map((r) => r.id));
  material.blocks = material.blocks.filter(
    ({ body }) => body.kind !== "resource" || visible.has(body.resourceId),
  );
  const targets = material.blocks.flatMap(({ body }) =>
    body.kind === "reference" ? [body.target] : [],
  );
  if (targets.length) {
    const targetFacts = await materialFacts(targets);
    const containingCourse = new Map<string, string>();
    if (edition.access.grants.size) {
      for (const programme of await publishedProgrammes()) {
        if (!edition.access.grants.has(programme.id)) continue;
        for (const placement of placements(programme.published ?? []))
          containingCourse.set(placement.materialId, programme.id);
      }
    }
    const visible = new Set(
      targetFacts
        .filter((target) => {
          const course = containingCourse.get(target.id);
          return (
            target.released !== null &&
            edition.access.allows(
              "published",
              target.open,
              course ? [course] : [],
              target.id,
            )
          );
        })
        .map((target) => target.id),
    );
    material.blocks = material.blocks.filter(
      ({ body }) => body.kind !== "reference" || visible.has(body.target),
    );
  }
  if (
    account &&
    placement === null &&
    !(await recordVisit(
      "lesson.opened",
      {
        account: account.accountId,
        course,
        lesson: mid,
        ...(!course
          ? {
              targets: edition.purchasedCourses.map((id) => ({
                kind: "course" as const,
                id,
              })),
            }
          : {}),
      },
      edition.clubCourses,
    ))
  )
    return error(401, "sign_in_required");
  let programme = null;
  if (
    placement === null &&
    account &&
    course &&
    edition.access.allowsCourse(course)
  ) {
    const row = await getCourse(course);
    if (row?.published) {
      const ids = placements(row.published).map((p) => p.materialId);
      programme = learnerProgramme(
        row,
        await publishedLessonSummaries(ids),
        await courseHistory(account.accountId),
        await factCards(ids, account.accountId),
      );
    }
  }
  const details =
    placement === null
      ? {
          programme,
          fact: (await factCards([mid], account?.accountId)).get(mid),
          club:
            edition.access.clubMaterials.has(mid) ||
            edition.access.clubRecordings.has(mid),
          received: edition.access.received
            .filter((r) => r.material_id === mid)
            .map((r) => ({
              at: r.received_at.toISOString(),
              personal: r.direct,
            }))
            .slice(0, 1),
          sizes: await attachmentSizes(material),
          inCourse: edition.courses.length > 0,
          author: account?.role === "author",
          ...(sessionTickets() && !edition.info.open
            ? { deferPlayback: true }
            : {}),
          saved:
            account && edition.allowed
              ? (await bookmarks(account.accountId)).some(
                  (row) => row.material_id === mid,
                )
              : null,
          completed: programme
            ? (programme.materials.find((m) => m.id === mid)?.completed ??
              false)
            : account && edition.allowed
              ? await completed(account.accountId, mid)
              : null,
        }
      : {};
  const refs = material.blocks.flatMap(({ body }) =>
    body.kind === "clubComponent" &&
    (account?.role === "author" || edition.access.club?.active)
      ? [body]
      : [],
  );
  const components =
    account && (refs.length || placement !== null)
      ? await lessonComponents(account, refs)
      : [];
  if (!components) return error(401, "sign_in_required");
  material.blocks = material.blocks.filter(
    ({ body }) =>
      body.kind !== "clubComponent" ||
      components.some(
        (c) =>
          c.bundleId === body.bundleId && c.componentId === body.componentId,
      ),
  );
  if (placement !== null && !material.blocks.length)
    return error(404, "not_found");
  return Response.json(
    {
      ...details,
      material,
      ...(components.length ? { components } : {}),
      ...(resources.length ? { resources } : {}),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
export function providerAuthorization(req: Request) {
  return authorizePlayback(req, async (ticket) => {
    if (!(await sessionActive(ticket.account, ticket.session))) return false;
    const author = await isAuthor(ticket.account);
    if (ticket.draft) return author;
    const edition = await editionAccess(ticket.material, ticket.course, {
      accountId: ticket.account,
      role: author ? "author" : "buyer",
    });
    return (
      !!edition?.allowed &&
      !edition.info.open &&
      edition.info.generation === ticket.generation
    );
  });
}

export function publicationCourses(materialId: string) {
  return publishedCoursesFor(materialId);
}

// Resolve the same published placements and direct rights as a buyer opening a lesson.
export async function supportMaterials(accountId: string) {
  const access = await lessonAccess({ accountId, role: "buyer" });
  const programmes = await publishedProgrammes([...access.grants]);
  const summaries = await publishedLessonSummaries();
  const sources = new Map<string, Set<string>>();
  function add(id: string, source: string) {
    const values = sources.get(id) ?? new Set<string>();
    values.add(source);
    sources.set(id, values);
  }
  for (const course of programmes) {
    const viaClub = access.club?.entries.some(
      (entry) => entry.kind === "course" && entry.id === course.id,
    );
    for (const id of publishedComposition(course, summaries).materials) {
      if (viaClub) add(id, "Клуб · " + course.title);
      if (access.direct.has(course.id)) add(id, "Курс · " + course.title);
    }
  }
  for (const grant of access.received)
    if (grant.active)
      add(grant.material_id, grant.direct ? "Личная выдача" : grant.source);
  for (const id of access.clubMaterials) add(id, "Коллекция клуба");
  for (const id of access.recordings) add(id, "Запись эфира");
  return summaries.flatMap(({ id, title, open }) => {
    if (open) add(id, "Открыто гостям");
    return sources.has(id)
      ? [{ id, title, sources: [...sources.get(id)!] }]
      : [];
  });
}

import { materialCategories } from "./adapters/database.js";
export function publicationTopics(ids: string[]) {
  return materialCategories(ids);
}

function deliveryToken(headers: Headers) {
  const value = headers
    .get("cookie")
    ?.match(/(?:^|;\s*)publication_delivery=([0-9a-f-]{36})(?:;|$)/)?.[1];
  return z.uuid().safeParse(value).data;
}
import { publishedProgrammeIds as readPublishedIds } from "./adapters/database.js";
export function publishedProgrammeIds() {
  return readPublishedIds();
}

import { programmeTitles as readProgrammeTitles } from "./adapters/database.js";
export function programmeTitles() {
  return readProgrammeTitles();
}
