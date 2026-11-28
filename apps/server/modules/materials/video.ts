import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { readJson } from "../../../../packages/runtime/read-json.js";
import type { MaterialCommand } from "../../../../packages/contracts/materials.js";
import { getDraft } from "./adapters/database.js";
import { initialize, inspect } from "./adapters/kinescope.js";
import {
  confirm,
  findAttempt,
  findExternal,
  reserve,
  saveInit,
  type Attempt,
  type Start,
} from "./adapters/video-database.js";

async function reconcile(row: Attempt) {
  if (["ready", "failed", "rejected"].includes(row.state)) return;
  const current = await inspect(row);
  if (current)
    await confirm(row, current.external, current.state, current.embed);
}
function view(row: Attempt) {
  return {
    id: row.id,
    state: row.state,
    externalId: row.external,
    embed: row.embed,
    endpoint: row.state === "uploading" ? row.endpoint : null,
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
  if (command.action === "video_start" && !row && project) {
    const created = await reserve(command, project);
    if (created) {
      let initialized;
      try {
        initialized = await initialize(created);
      } catch {
        return Response.json({ attempt: view(created) });
      }
      await saveInit(
        created,
        initialized?.external ?? null,
        initialized?.endpoint ?? null,
      );
    }
    row = await findAttempt(materialId, blockId);
  }
  if (!row) return Response.json({ attempt: null });
  if (
    command.action === "video_start" &&
    (command.fingerprint !== row.fingerprint || command.bytes !== row.bytes)
  )
    return Response.json({ error: "different_file" }, { status: 409 });
  try {
    await reconcile(row);
  } catch {
    return Response.json({ attempt: view(row), warning: "lookup_unavailable" });
  }
  const latest = await findAttempt(materialId, blockId);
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
