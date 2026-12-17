import { z } from "zod";
import type { LiveCommand } from "../../../../packages/contracts/live.js";
import { livePreference } from "../../../../packages/contracts/live.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { accountForAuthorRoute } from "../delegation/index.js";
import {
  liveSessions,
  selectReminder,
  editLiveSession,
  liveSetting,
} from "../funnels/index.js";
import { publishedLessonSummaries } from "../materials/index.js";
import { getCourse } from "./adapters/database.js";
const fail = (status: number, error: string) =>
  Response.json({ error }, { status });
export async function authorLive(accountId: string, cmd: LiveCommand) {
  if (
    cmd.action === "schedule" &&
    "courseId" in cmd.audience &&
    !(await getCourse(cmd.audience.courseId))?.published
  )
    return fail(404, "not_found");
  if (
    cmd.action === "record" &&
    (await publishedLessonSummaries(cmd.materials)).length !==
      cmd.materials.length
  )
    return fail(400, "unknown_material");
  const result = await editLiveSession({ accountId, role: "author" }, cmd);
  return result ? Response.json(result) : fail(409, "programme_conflict");
}

export async function handleLive(req: Request, parts: string[]) {
  const account = await accountForAuthorRoute(req.headers);
  if (!account) return fail(401, "sign_in_required");
  const [id, action] = parts;
  if (parts.length > 2) return fail(404, "not_found");
  if (id && id !== "preferences" && !z.uuid().safeParse(id).success)
    return fail(404, "not_found");
  const category =
    id === "preferences" ? livePreference.safeParse(action).data : undefined;
  if (id === "preferences" && !category) return fail(404, "not_found");
  if (req.method === "GET") {
    if (category)
      return Response.json({
        enabled: await liveSetting(account.accountId, category),
      });
    if (action) return fail(404, "not_found");
    const feed = await liveSessions(account, id);
    return id && !feed.items.length
      ? fail(404, "not_found")
      : Response.json(feed, {
          headers: { "Cache-Control": "private, no-store" },
        });
  }
  if (req.method !== "POST") return fail(405, "method");
  const input = z
    .strictObject({ enabled: z.boolean() })
    .safeParse(await readJson(req, 4096));
  if (!input.success) return fail(400, "invalid_command");
  if (category) {
    const enabled = await liveSetting(
      account.accountId,
      category,
      input.data.enabled,
    );
    return enabled === null
      ? fail(401, "sign_in_required")
      : Response.json({ enabled });
  }
  if (
    id &&
    action === "reminder" &&
    (await selectReminder(account, id, input.data.enabled))
  )
    return Response.json(input.data);
  return fail(404, "not_found");
}
