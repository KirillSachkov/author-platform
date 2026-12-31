import {
  resourceBookmark,
  resourceCommand,
} from "../../../../packages/contracts/resources.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { clubRights } from "../access/index.js";
import { authorizeAuthor } from "../delegation/index.js";
import { saveResourceBookmark, savedResources } from "../learning/index.js";
import { catalogueAccount } from "./catalogue-account.js";
import {
  publishedResources,
  resourceList,
  resourcePublished,
  writeResource,
} from "./adapters/database.js";

export async function handleResources(req: Request) {
  const fail = (status: number, error: string) =>
    Response.json({ error }, { status });
  if (req.method !== "GET" && req.method !== "POST") return fail(405, "method");
  let bookmark;
  if (req.method === "POST") {
    if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
      return fail(415, "json_required");
    const body = await readJson(req, 160000);
    const command = resourceCommand.safeParse(body);
    if (command.success) {
      const auth = await authorizeAuthor(req.headers);
      if (auth instanceof Response) return auth;
      if (command.data.action === "resources")
        return Response.json(await resourceList());
      const result = await writeResource(command.data);
      return result ? Response.json(result) : fail(409, "version_conflict");
    }
    const input = resourceBookmark.safeParse(body);
    if (!input.success) return fail(400, "invalid_command");
    bookmark = input.data;
  }
  const account = await catalogueAccount(req.headers);
  if (!account) return fail(401, "sign_in_required");
  if (
    account.role !== "author" &&
    !(await clubRights(account.accountId)).active
  )
    return fail(403, "membership_required");
  if (bookmark) {
    if (bookmark.saved && !(await resourcePublished(bookmark.id)))
      return fail(404, "not_found");
    if (
      !(await saveResourceBookmark(
        account.accountId,
        bookmark.id,
        bookmark.saved,
      ))
    )
      return fail(401, "sign_in_required");
    return Response.json(bookmark);
  }
  const [rows, saved] = await Promise.all([
    publishedResources(),
    savedResources(account.accountId),
  ]);
  return Response.json(
    { resources: rows.map((r) => ({ ...r, saved: saved.has(r.id) })) },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
