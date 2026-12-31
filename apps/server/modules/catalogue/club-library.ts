import { catalogueAccount } from "./catalogue-account.js";
import { browseLibrary, selectLibrary } from "./adapters/library-delivery.js";
import {
  libraryAuthorCommand,
  libraryCommandBytes,
  libraryPath,
  librarySelection,
} from "../../../../packages/contracts/club-library.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { authorizeAuthor } from "../delegation/index.js";
import { editLibrary } from "./adapters/library.js";

export async function handleClubLibrary(req: Request) {
  const fail = (status: number, error: string) =>
    Response.json({ error }, { status });
  const url = new URL(req.url);
  if (url.search) return fail(400, "invalid_command");
  if (req.method === "GET" && url.pathname === libraryPath) {
    const account = await catalogueAccount(req.headers);
    return account
      ? browseLibrary(account.accountId)
      : fail(401, "sign_in_required");
  }
  if (req.method !== "POST") return fail(405, "method");
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
    return fail(415, "json_required");
  if (url.pathname === libraryPath + "/author") {
    const account = await authorizeAuthor(req.headers);
    if (account instanceof Response) return account;
    const parsed = libraryAuthorCommand.safeParse(
      await readJson(req, libraryCommandBytes),
    );
    return parsed.success
      ? editLibrary(parsed.data)
      : fail(400, "invalid_command");
  }
  if (url.pathname === libraryPath + "/select") {
    const account = await catalogueAccount(req.headers);
    if (!account) return fail(401, "sign_in_required");
    const parsed = librarySelection.safeParse(await readJson(req));
    return parsed.success
      ? selectLibrary(account.accountId, parsed.data)
      : fail(400, "invalid_command");
  }
  return fail(404, "not_found");
}
