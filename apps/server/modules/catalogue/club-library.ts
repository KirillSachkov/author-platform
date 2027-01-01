import { z } from "zod";
import {
  memberPath,
  memberClientPath,
  memberBearerPath,
  memberStart,
  memberToken,
  memberRead,
  memberCredential,
  memberManagement,
} from "../../../../packages/contracts/club-library.js";
import { memberOperation } from "./adapters/library-connections.js";

import { catalogueAccount } from "./catalogue-account.js";
import {
  browseFeatured,
  browseLibrary,
  libraryAction,
  libraryPicture,
  selectLibrary,
  processLibraryRequest,
  startLibrary,
} from "./adapters/library-delivery.js";
import {
  libraryAuthorCommand,
  libraryCommandBytes,
  libraryPath,
  librarySelection,
  libraryTarget,
  libraryBookmark,
  readLibraryFile,
  libraryIntent,
  libraryClientPath,
  libraryDownload,
  libraryDecision,
  libraryStart,
  libraryReceive,
} from "../../../../packages/contracts/club-library.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { authorizeAuthor } from "../delegation/index.js";
import { editLibrary } from "./adapters/library.js";

export async function handleClubLibrary(req: Request) {
  const fail = (status: number, error: string) =>
    Response.json({ error }, { status });
  const url = new URL(req.url);
  if (url.search) return fail(400, "invalid_command");
  const compact = url.pathname === libraryPath + "/catalogue";
  const featured = url.pathname === libraryPath + "/featured";
  const picture =
    /^\/image\/([a-z][a-z0-9-]{0,47})\/([\d.]{5,20})\/([a-z][a-z0-9-]{0,47})$/.exec(
      url.pathname.slice(libraryPath.length),
    );
  if (
    req.method === "GET" &&
    (url.pathname === libraryPath || compact || featured || picture)
  ) {
    const account = await catalogueAccount(req.headers);
    if (!account) return fail(401, "sign_in_required");
    if (featured) return browseFeatured(account);
    return picture
      ? libraryPicture(account, [picture[1]!, picture[2]!, picture[3]!])
      : browseLibrary(account, compact);
  }
  if (req.method !== "POST") return fail(405, "method");
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
    return fail(415, "json_required");
  if (memberClientPath(url.pathname) || url.pathname === memberPath + "/manage")
    return handleMember(req, url.pathname);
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
  if (libraryClientPath(url.pathname)) {
    if (
      ["cookie", "origin", "authorization", "sec-fetch-site"].some((key) =>
        req.headers.has(key),
      )
    )
      return fail(403, "forbidden");
    const body = await readJson(req);
    if (url.pathname === libraryPath + "/start") {
      const input = libraryStart.safeParse(body);
      return input.success
        ? startLibrary(input.data.selectionId, input.data.choice)
        : fail(400, "invalid_command");
    }
    const input = libraryReceive.safeParse(body);
    return input.success
      ? processLibraryRequest({ action: "receive", ...input.data })
      : fail(400, "invalid_command");
  }
  const resourceAction = (
    ["file", "files", "download", "bookmark", "catalogue"] as const
  ).find((action) => url.pathname === libraryPath + "/" + action);
  if (
    resourceAction ||
    url.pathname === libraryPath + "/select" ||
    url.pathname === libraryPath + "/request"
  ) {
    const account = await catalogueAccount(req.headers);
    if (!account) return fail(401, "sign_in_required");
    if (resourceAction) {
      if (req.headers.has("authorization")) return fail(403, "forbidden");
      const body = await readJson(req);
      if (resourceAction === "catalogue") {
        const input = z
          .strictObject({
            query: z
              .string()
              .max(160)
              .refine((value) => !value.includes("\0")),
          })
          .safeParse(body);
        return input.success
          ? browseLibrary(account, true, input.data.query)
          : fail(400, "invalid_command");
      }
      if (resourceAction === "file") {
        const input = readLibraryFile.safeParse(body);
        return input.success
          ? libraryAction(account, input.data.target, {
              path: input.data.path,
            })
          : fail(400, "invalid_command");
      }
      const target = {
        bookmark: libraryBookmark,
        download: libraryDownload,
        files: libraryTarget,
      }[resourceAction].safeParse(body);
      return target.success
        ? libraryAction(account, target.data, resourceAction)
        : fail(400, "invalid_command");
    }
    if (url.pathname === libraryPath + "/request") {
      const input = libraryDecision.safeParse(await readJson(req));
      return input.success
        ? processLibraryRequest({ ...input.data, account: account.accountId })
        : fail(400, "invalid_command");
    }
    const parsed = librarySelection
      .or(libraryIntent)
      .safeParse(await readJson(req));
    return parsed.success
      ? selectLibrary(account.accountId, parsed.data)
      : fail(400, "invalid_command");
  }
  return fail(404, "not_found");
}

async function handleMember(req: Request, path: string) {
  const invalid = () =>
    Response.json({ error: "invalid_command" }, { status: 400 });
  const denied = () => Response.json({ error: "forbidden" }, { status: 403 });
  if (!memberBearerPath(path) && req.headers.has("authorization"))
    return denied();
  if (path === memberPath + "/manage") {
    const account = await catalogueAccount(req.headers);
    if (!account)
      return Response.json({ error: "sign_in_required" }, { status: 401 });
    const op = memberManagement.safeParse(await readJson(req));
    return op.success
      ? memberOperation({ ...op.data, account: account.accountId })
      : invalid();
  }
  if (["origin", "cookie", "sec-fetch-site"].some((h) => req.headers.has(h)))
    return denied();
  const input = await readJson(req);
  if (path === memberPath + "/device") {
    const start = memberStart.safeParse(input);
    return start.success
      ? memberOperation({ action: "device", ...start.data })
      : invalid();
  }
  if (path === memberPath + "/token") {
    const exchange = memberToken.safeParse(input);
    return exchange.success
      ? memberOperation({ action: "token", ...exchange.data })
      : invalid();
  }
  const bearer = req.headers.get("authorization")?.match(/^Bearer (\S+)$/)?.[1];
  const parsed = memberCredential.shape.accessToken.safeParse(bearer);
  if (!parsed.success)
    return Response.json({ error: "invalid_token" }, { status: 401 });
  const token = parsed.data;
  if (path === memberPath + "/revoke")
    return z.strictObject({}).safeParse(input).success
      ? memberOperation({ action: "disconnect", token })
      : invalid();
  const command = memberRead.safeParse(input);
  return command.success
    ? memberOperation({ action: "read", token, command: command.data })
    : invalid();
}
