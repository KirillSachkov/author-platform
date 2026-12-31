export { sessionTickets } from "./protection.js";
export { issuePlayback, authorizePlayback } from "./playback.js";
import {
  publicRecording,
  detach,
  reserveDeletion,
  markDeleted,
  detachedRecordings,
  variants,
  resolveVariant,
} from "./adapters/video-database.js";
import { editAnnotations } from "./adapters/video-annotations.js";
import { removeOwned } from "./adapters/kinescope.js";
import type { LessonTransaction } from "./adapters/database.js";
import { newCourseLesson } from "./adapters/database.js";
export { videoWebhook, verifyPublishedVideos } from "./video.js";
import { videoCommand, recoverDetached } from "./video.js";
import { playbackSessionId } from "../identity/index.js";
import { issuePlayback } from "./playback.js";
import { sessionTickets } from "./protection.js";
import { closedRecordingId } from "./adapters/video-tickets.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  materialCommand,
  materialLimit,
  materialPath,
  type MaterialCommand,
  type Usage,
  type BlockBody,
  type Draft,
  type ImageWidth,
} from "../../../../packages/contracts/materials.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { authorizeAuthor } from "../delegation/index.js";
import {
  materialFacts as facts,
  publishedLessonSummaries as readPublishedSummaries,
  publicationFacts as readPublicationFacts,
  authorEdition,
  createDraft,
  renameDraft,
  getDraft,
  listDrafts,
  changeDraft,
} from "./adapters/database.js";
import {
  storeObject,
  openObject,
  readObject,
  objectSize,
  objectExists,
  imageType,
  streamFile,
} from "./adapters/objects.js";
import { imageEdition, sizedImage } from "./adapters/image-sizes.js";

function error(status: number, error: string) {
  return Response.json({ error }, { status });
}
const missing = () => error(404, "not_found");
const route = (id: string) => "/author/materials/" + id;
type CourseUsages = (materialId: string) => Promise<Usage[]>;
function summary(row: Draft) {
  return { id: row.id, title: row.title, route: route(row.id) };
}

import type { ComponentRef } from "../../../../packages/contracts/club-library.js";
type ResourceLookup = (id: string | ComponentRef) => Promise<boolean>;
async function run(
  command: MaterialCommand,
  courseUsages: CourseUsages,
  resourcePublished?: ResourceLookup,
) {
  if (command.action === "create") {
    const row = await createDraft(command.title);
    return Response.json({ ...summary(row), draft: row });
  }
  if (command.action === "rename") {
    const row = await renameDraft(
      command.materialId,
      command.version,
      command.title,
    );
    return row ? Response.json({ draft: row }) : error(409, "edition_conflict");
  }
  if (command.action === "search") {
    const query = command.query.toLocaleLowerCase();
    const matches = (await listDrafts()).flatMap((row) => {
      const fragments = row.blocks.flatMap((block, index) => {
        if (!query) return [];
        const { body } = block;
        const fields =
          body.kind === "interactive" ? [body.text, body.answer] : [body.text];
        const text = fields.find((field) =>
          field.toLocaleLowerCase().includes(query),
        );
        if (text === undefined) return [];
        return [
          {
            blockId: block.id,
            before: row.blocks[index - 1]?.body.text ?? null,
            text,
            after: row.blocks[index + 1]?.body.text ?? null,
          },
        ];
      });
      return fragments.length || row.title.toLocaleLowerCase().includes(query)
        ? [{ ...summary(row), fragments }]
        : [];
    });
    return Response.json({ matches });
  }
  if (
    command.action === "video_replace" ||
    command.action === "video_start" ||
    command.action === "video_status"
  )
    return videoCommand(command);
  const { materialId } = command;
  if (
    command.action === "video_annotations" ||
    command.action === "video_annotations_save"
  )
    return editAnnotations(command);
  if (command.action === "video_preview")
    return error(409, "viewer_session_unverified");
  if (command.action === "video_resolve")
    return (await resolveVariant(
      materialId,
      command.blockId,
      command.recordingId,
      command.version,
    ))
      ? Response.json({ ok: true })
      : error(409, "replacement_conflict");
  if (command.action === "video_detach")
    return (await detach(
      materialId,
      command.blockId,
      command.previous,
      command.version,
    ))
      ? Response.json({ ok: true })
      : error(409, "replacement_conflict");
  if (command.action === "video_delete") {
    await recoverDetached(materialId, command.recordingId);
    const row = await reserveDeletion(materialId, command.recordingId);
    if (!row) return error(409, "recording_referenced_or_unknown");
    if (!row.deleted) {
      if (
        (row.external !== null ||
          (row.init_sent && row.state !== "rejected")) &&
        !(await removeOwned(row))
      )
        return error(503, "deletion_unconfirmed");
      await markDeleted(row.id);
    }
    return Response.json({ deleted: true });
  }
  if (command.action === "read") {
    const edition = await authorEdition(materialId);
    if (!edition) return missing();
    const { row, publication } = edition;
    const usages = (await listDrafts()).flatMap((source) =>
      source.blocks
        .filter(
          (b) => b.body.kind === "reference" && b.body.target === materialId,
        )
        .map((b) => ({
          title: source.title,
          route: route(source.id) + "#" + b.id,
        })),
    );
    const courses = await courseUsages(materialId);
    return Response.json({
      draft: row,
      publication,
      courses,
      variants: await variants(materialId),
      detached: await detachedRecordings(materialId),
      route: route(row.id),
      usages: [...usages, ...courses],
    });
  }
  if (command.action === "upload") {
    if (!(await getDraft(materialId))) return missing();
    const data = Buffer.from(command.data, "base64");
    if (
      command.mime !== "application/octet-stream" &&
      imageType(data) !== command.mime
    )
      return error(400, "invalid_image");
    return Response.json({ assetId: await storeObject(materialId, data) });
  }
  if (command.action === "removeResource") {
    const { row, status } = await changeDraft(materialId, (draft) => {
      const index = draft.blocks.findIndex((b) => b.id === command.blockId);
      const block = draft.blocks[index];
      if (
        block?.body.kind !== "resource" &&
        block?.body.kind !== "clubComponent"
      )
        return 404;
      if (block.version !== command.version || block.alternatives.length)
        return 412;
      draft.blocks.splice(index, 1);
      return 200;
    });
    if (status === 412) return error(409, "edition_conflict");
    return status === 404 ? missing() : Response.json({ draft: row });
  }
  if (command.action === "move") {
    const { row, status } = await changeDraft(materialId, (draft) => {
      const current = draft.blocks.find(
        (block) => block.id === command.blockId,
      );
      if (!current) return 404;
      if (current.id === command.beforeBlockId) return 200;
      const remaining = draft.blocks.filter((block) => block.id !== current.id);
      const position =
        command.beforeBlockId === null
          ? remaining.length
          : remaining.findIndex((block) => block.id === command.beforeBlockId);
      if (position < 0) return 404;
      remaining.splice(position, 0, current);
      draft.blocks = remaining;
      return 200;
    });
    return status === 404 ? missing() : Response.json({ draft: row });
  }
  const body = command.body;
  if (
    command.action === "append" &&
    command.afterVideoId &&
    body.kind !== "resource" &&
    body.kind !== "clubComponent"
  )
    return error(400, "invalid_command");
  if (body.kind === "clubComponent" && !(await resourcePublished?.(body)))
    return missing();
  if (body.kind === "resource" && !(await resourcePublished?.(body.resourceId)))
    return missing();
  if (body.kind === "file" && !(await objectExists(materialId, body.assetId)))
    return missing();
  if (body.kind === "image") {
    for (const id of new Set(
      [body.assetId, body.portraitAssetId].filter((v) => v !== undefined),
    )) {
      if (!(await objectExists(materialId, id))) return missing();
      if (!imageType(await readObject(materialId, id)))
        return error(400, "invalid_image");
    }
  }
  if (body.kind === "reference" && !(await getDraft(body.target)))
    return missing();
  const { row, status } = await changeDraft(materialId, (draft) => {
    if (
      body.kind === "image" &&
      body.cover &&
      draft.blocks.some(
        (block) =>
          block.body.kind === "image" &&
          block.body.cover &&
          (command.action === "append" || block.id !== command.blockId),
      )
    )
      return 400;
    if (command.action === "append") {
      let position = draft.blocks.length;
      if (command.afterVideoId) {
        const video = draft.blocks.findIndex(
          (b) => b.id === command.afterVideoId && b.body.kind === "video",
        );
        if (video < 0) return 404;
        position = video + 1;
        while (
          draft.blocks[position]?.body.kind === "resource" ||
          draft.blocks[position]?.body.kind === "clubComponent"
        )
          position++;
      }
      draft.blocks.splice(position, 0, {
        id: randomUUID(),
        version: 1,
        body,
        alternatives: [],
      });
      return 200;
    }
    const current = draft.blocks.find((block) => block.id === command.blockId);
    if (!current) return 404;
    if (current.version !== command.version) {
      current.alternatives.push(body);
      current.version++;
      return 409;
    }
    current.body = body;
    current.version++;
    current.alternatives = [];
    return 200;
  });
  if (status === 400) return error(400, "cover_exists");
  if (status === 404) return missing();
  return Response.json(
    { draft: row, ...(status === 409 ? { error: "block_conflict" } : {}) },
    { status },
  );
}
export async function handleMaterials(
  request: Request,
  courseUsages: CourseUsages = () => Promise.resolve([]),
  resourcePublished?: ResourceLookup,
) {
  const auth = await authorizeAuthor(request.headers);
  if (auth instanceof Response) return auth;
  const path = new URL(request.url).pathname;
  if (request.method === "POST" && path === materialPath) {
    if (
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return error(415, "json_required");
    const command = materialCommand.safeParse(
      await readJson(request, materialLimit),
    );
    if (
      command.success &&
      command.data.action === "video_preview" &&
      sessionTickets() &&
      !("connectionId" in auth)
    ) {
      const session = await playbackSessionId(request.headers);
      if (session)
        return issuePlayback(command.data.materialId, command.data.blockId, 0, {
          account: auth.accountId,
          session,
          course: null,
          draft: true,
        });
    }
    return command.success
      ? run(command.data, courseUsages, resourcePublished)
      : error(400, "invalid_command");
  }
  const parts = path.slice(materialPath.length + 1).split("/");
  const [material, asset] = parts;
  if (
    request.method !== "GET" ||
    parts.length !== 3 ||
    asset !== "assets" ||
    !z.uuid().safeParse(material).success
  )
    return missing();
  const key = z.uuid().safeParse(parts[2]);
  if (!material || !key.success) return missing();
  const row = await getDraft(material);
  return row
    ? serveAsset(
        material,
        key.data,
        row.blocks.flatMap((block) => [block.body, ...block.alternatives]),
      )
    : missing();
}
import {
  publishLessons as publishSelected,
  publishedAttachments,
  publishedMaterial as readPublication,
} from "./adapters/database.js";
import type { ProgrammeCommand } from "../../../../packages/contracts/programmes.js";
export function publicationFacts(ids: string[]) {
  return readPublicationFacts(ids);
}
export function publishedLessonSummaries(
  ids?: string[],
  query?: Parameters<typeof readPublishedSummaries>[1],
) {
  return readPublishedSummaries(ids, query);
}
export function materialFacts(ids?: string[]) {
  return facts(ids);
}
import { synchronizeEmbeds } from "./adapters/privacy-database.js";
export function syncVideoPrivacy(ids: string[]) {
  return synchronizeEmbeds(ids);
}
export async function publishLessons(
  lessons: Extract<ProgrammeCommand, { action: "publishLessons" }>["lessons"],
  notify?: Parameters<typeof publishSelected>[1],
) {
  const result = await publishSelected(lessons, notify);
  if (result !== true) return result;
  return (
    (await synchronizeEmbeds(lessons.map((l) => l.materialId))) ||
    ("embed_privacy_unconfirmed" as const)
  );
}
export function publishedMaterial(id: string, generation: number) {
  return readPublication(id, generation);
}
export async function attachmentSizes(row: Draft) {
  const files = row.blocks.flatMap(({ body }) =>
    body.kind === "file" ? [body.assetId] : [],
  );
  return Object.fromEntries(
    await Promise.all(
      files.map(async (id) => [id, await objectSize(row.id, id)] as const),
    ),
  );
}
export async function publicationAsset(
  row: Draft,
  key: string,
  ifNoneMatch: string | null = null,
  width?: ImageWidth,
) {
  return serveAsset(
    row.id,
    key,
    row.blocks.map((block) => block.body),
    ifNoneMatch,
    width,
  );
}
export async function editionAsset(
  id: string,
  generation: number,
  key: string,
  ifNoneMatch: string | null,
  width?: ImageWidth,
) {
  const row = await publishedAttachments(id, generation);
  return row && publicationAsset(row, key, ifNoneMatch, width);
}
// The caller has checked the rights of this request. A stored object never changes
// under its key, so a picture the browser already holds is confirmed, not sent again.
async function serveAsset(
  material: string,
  key: string,
  bodies: BlockBody[],
  ifNoneMatch: string | null = null,
  width?: ImageWidth,
) {
  const references = bodies.filter(
    (body) =>
      (body.kind === "file" || body.kind === "image") &&
      (body.assetId === key ||
        (body.kind === "image" && body.portraitAssetId === key)),
  );
  if (!references.length) return missing();
  const object = await openObject(material, key);
  const mime = references.some((body) => body.kind === "image") && object.type;
  const send = (
    type: string,
    tag: string | null,
    path: string,
    size: number,
  ) => {
    const headers: Record<string, string> = tag
      ? { "Cache-Control": "private, no-cache", ETag: tag }
      : { "Cache-Control": "private, no-store" };
    return tag && ifNoneMatch === tag
      ? new Response(null, { status: 304, headers })
      : new Response(streamFile(path), {
          headers: {
            ...headers,
            "Content-Length": String(size),
            "Content-Type": type,
            "Content-Disposition":
              mime && mime !== "image/svg+xml" ? "inline" : "attachment",
            "Content-Security-Policy":
              "sandbox; default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
            "X-Content-Type-Options": "nosniff",
          },
        });
  };
  let tag = mime ? `"${key}"` : null;
  if (width && mime && mime !== "image/svg+xml") {
    // The browser's own copy is confirmed without making the server's one again.
    const copyTag = `"${key}-${width}.${imageEdition}"`;
    if (ifNoneMatch === copyTag) return send("image/webp", copyTag, "", 0);
    try {
      const small = await sizedImage(material, key, width);
      if (small) return send("image/webp", copyTag, small.path, small.size);
    } catch {
      // The original goes out this once, and the browser asks for the copy again.
      console.error("Smaller picture unavailable");
      tag = null;
    }
  }
  return send(
    mime || "application/octet-stream",
    tag,
    object.path,
    object.size,
  );
}

export function createCourseLesson(
  client: LessonTransaction,
  title: string,
  text: string,
  publish: boolean,
) {
  return newCourseLesson(client, title, text, publish);
}

export async function publishedRecordingId(
  mid: string,
  block: string,
  generation: number,
) {
  return (
    (await publicRecording({ material: mid, block, generation }))?.id ??
    (sessionTickets() ? await closedRecordingId(mid, block, generation) : null)
  );
}

import { publishedTitles } from "./adapters/database.js";
export function publishedMaterialTitles(ids: string[] | null) {
  return publishedTitles(ids);
}
