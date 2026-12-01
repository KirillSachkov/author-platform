import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { readJson } from "../../../../packages/runtime/read-json.js";
import type { MaterialCommand } from "../../../../packages/contracts/materials.js";
import { getDraft } from "./adapters/database.js";
import {
  initialize,
  inspect,
  transferExpired,
  uploadLabel,
} from "./adapters/kinescope.js";
import {
  confirm,
  publishedRecordings,
  recordingById,
  findAttempt,
  findExternal,
  reserve,
  saveInit,
  type Attempt,
  type Start,
} from "./adapters/video-database.js";

export async function verifyPublishedVideos() {
  const results = [];
  for (const row of await publishedRecordings()) {
    let available = false;
    if (row.external && row.project === process.env.KINESCOPE_PROJECT_ID) {
      try {
        const current = await inspect(row);
        available = current?.state === "ready" && current.embed === row.embed;
      } catch {
        // A missing response or a mismatched project cannot confirm the stored link.
      }
    }
    results.push({ recording: row.id, external: row.external, available });
  }
  return results;
}

async function reconcile(initial: Attempt) {
  let row = initial;
  for (let conflict = 0; conflict < 3; conflict++) {
    if (!row.init_sent) return;
    if (["ready", "failed", "rejected"].includes(row.state)) return;
    const current = await inspect(row);
    if (!current) return;
    const expired =
      current.state === "uploading" &&
      !row.expired &&
      row.endpoint !== null &&
      (await transferExpired(row.endpoint));
    if (
      await confirm(
        row,
        current.external,
        current.state,
        current.embed,
        expired,
        current.encrypted,
        current.duration,
      )
    )
      return;
    const updated = await recordingById(initial.id);
    if (!updated || updated.id !== initial.id) return;
    row = updated;
  }
  throw new Error("retry_reconciliation");
}
function view(row: Attempt) {
  return {
    id: row.id,
    label: uploadLabel(row),
    transferIssue: row.expired ? "expired" : null,
    state: row.state,
    externalId: row.external,
    embed: null,
    endpoint: row.state === "uploading" && !row.expired ? row.endpoint : null,
    filename: row.filename,
    bytes: row.bytes,
  };
}
export async function videoCommand(
  command: Start | Extract<MaterialCommand, { action: "video_status" }>,
) {
  const { materialId, blockId } = command;
  if (
    !(await getDraft(materialId))?.blocks.some(
      (b) => b.id === blockId && b.body.kind === "video",
    )
  )
    return Response.json({ error: "video_block_missing" }, { status: 404 });
  const project = process.env.KINESCOPE_PROJECT_ID;
  const configured =
    z.uuid().safeParse(project).success && !!process.env.KINESCOPE_API_TOKEN;
  let row = await findAttempt(materialId, blockId);
  if (!configured || (row && row.project !== project))
    return Response.json({ error: "provider_configuration" }, { status: 503 });
  if (
    command.action !== "video_status" &&
    project &&
    ((command.action === "video_start" && !row) ||
      command.action === "video_replace")
  ) {
    let created;
    try {
      created = await reserve(command, project);
    } catch (error) {
      if (
        error instanceof Error &&
        ["replacement_conflict", "video_block_missing"].includes(error.message)
      )
        return Response.json({ error: error.message }, { status: 409 });
      throw error;
    }
    row = created ?? (await findAttempt(materialId, blockId));
  }
  if (!row)
    return command.action === "video_replace"
      ? Response.json({ error: "replacement_conflict" }, { status: 409 })
      : Response.json({ attempt: null });
  if (
    command.action !== "video_status" &&
    ((command.action === "video_replace" &&
      row.replaces !== command.previous) ||
      command.fingerprint !== row.fingerprint ||
      command.bytes !== row.bytes)
  )
    return Response.json({ error: "different_file" }, { status: 409 });
  if (command.action !== "video_status" && !row.init_sent) {
    const id = row.id;
    try {
      const initialized = await initialize(row);
      if (initialized !== undefined)
        await saveInit(
          row,
          initialized?.external ?? null,
          initialized?.endpoint ?? null,
        );
    } catch {
      const latest = await recordingById(id);
      return Response.json({
        attempt: latest ? view(latest) : null,
        ...(latest && !latest.init_sent ? { warning: "retry_start" } : {}),
      });
    }
    row = await recordingById(id);
    if (!row)
      return Response.json({ error: "replacement_conflict" }, { status: 409 });
  }
  try {
    await reconcile(row);
  } catch (error) {
    if (error instanceof Error && error.message === "recording_mismatch")
      return Response.json({
        attempt: { ...view(row), endpoint: null, embed: null },
        warning: "recording_mismatch",
      });
    return Response.json({ attempt: view(row), warning: "lookup_unavailable" });
  }
  const latest = await recordingById(row.id);
  return Response.json({ attempt: latest ? view(latest) : null });
}
export async function videoWebhook(request: Request) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const credentials = process.env.KINESCOPE_WEBHOOK_CREDENTIALS;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  if (
    !credentials ||
    !timingSafeEqual(
      digest(request.headers.get("authorization") ?? ""),
      digest("Basic " + Buffer.from(credentials).toString("base64")),
    )
  )
    return new Response(null, { status: 401 });
  const event = z
    .object({
      event: z.literal("media.update.status"),
      data: z.object({ id: z.uuid(), status: z.string().min(1).max(64) }),
    })
    .safeParse(await readJson(request, 16384));
  if (!event.success) return new Response(null, { status: 400 });
  const project = process.env.KINESCOPE_PROJECT_ID;
  if (!project) return new Response(null, { status: 503 });
  const row = await findExternal(project, event.data.data.id);
  // Init also reconciles after binding, including when the event arrived first.
  if (row) await reconcile(row);
  return Response.json({ accepted: true });
}

export async function recoverDetached(material: string, id: string) {
  const row = await recordingById(id);
  if (
    row &&
    row.material === material &&
    !row.external &&
    row.state === "unknown" &&
    row.project === process.env.KINESCOPE_PROJECT_ID
  )
    await reconcile(row);
}
