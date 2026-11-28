import { z } from "zod";
import type { Attempt } from "./video-database.js";
const api = "https://api.kinescope.io";
const uploader = "https://uploader.kinescope.io";
function address(raw: string, upload: boolean) {
  const url = new URL(raw);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !(upload
      ? /^[a-z0-9-]*uploader[a-z0-9-]*\.kinescope\.io$/.test(url.hostname)
      : url.hostname === "kinescope.io" ||
        url.hostname.endsWith(".kinescope.io"))
  )
    throw new Error("invalid_provider_address");
  return url.href;
}
function request(url: string, body?: object) {
  const token = process.env.KINESCOPE_API_TOKEN;
  if (!token) throw new Error("provider_unavailable");
  return fetch(url, {
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
}
export const uploadLabel = (row: Attempt) => "ap-upload-" + row.id;
export async function initialize(row: Attempt) {
  const reply = await request(uploader + "/v2/init", {
    parent_id: row.project,
    type: "video",
    filename: row.filename,
    filesize: row.bytes,
    title: uploadLabel(row),
  });
  if ([401, 403].includes(reply.status)) return null;
  if (!reply.ok) throw new Error("unknown_init");
  const { data } = z
    .object({ data: z.object({ id: z.uuid(), endpoint: z.url() }) })
    .parse(await reply.json());
  return { external: data.id, endpoint: address(data.endpoint, true) };
}
async function recover(row: Attempt) {
  const query = new URLSearchParams({
    project_id: row.project,
    q: uploadLabel(row),
    page: "1",
    per_page: "2",
  });
  const reply = await request(api + "/v1/videos?" + query.toString());
  if (!reply.ok) throw new Error("lookup_failed");
  const listing = z
    .object({
      data: z.array(
        z.object({ id: z.uuid(), title: z.string(), project_id: z.uuid() }),
      ),
      meta: z.object({ pagination: z.object({ total: z.number() }) }),
    })
    .parse(await reply.json());
  const [match] = listing.data;
  return listing.data.length === 1 &&
    listing.meta.pagination.total === 1 &&
    match?.title === uploadLabel(row) &&
    match.project_id === row.project
    ? match.id
    : null;
}
export async function transferExpired(endpoint: string) {
  const reply = await fetch(address(endpoint, true), {
    method: "HEAD",
    headers: { "Tus-Resumable": "1.0.0" },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  return reply.status === 404 || reply.status === 410;
}
export async function inspect(row: Attempt) {
  const id = row.external ?? (await recover(row));
  if (!id) return null;
  const reply = await request(api + "/v1/videos/" + id);
  if (!reply.ok) throw new Error("lookup_failed");
  const { data } = z
    .object({
      data: z.object({
        id: z.uuid(),
        project_id: z.uuid(),
        status: z.string(),
        encrypted: z.boolean().optional(),
        embed_link: z.string().nullish(),
        title: z.string(),
      }),
    })
    .parse(await reply.json());
  if (
    data.id !== id ||
    data.project_id !== row.project ||
    (!row.external && data.title !== uploadLabel(row))
  )
    throw new Error("recording_mismatch");
  const embed = data.embed_link ? address(data.embed_link, false) : null;
  const state =
    data.status === "done" && embed
      ? "ready"
      : ["uploading", "pending", "suspended"].includes(data.status)
        ? "uploading"
        : ["pre-processing", "processing", "done"].includes(data.status)
          ? "processing"
          : "failed";
  return {
    external: id,
    state,
    embed,
    encrypted: data.encrypted === true,
  } as const;
}

export async function removeOwned(row: Attempt) {
  const token = process.env.KINESCOPE_DELETE_TOKEN;
  if (
    row.project !== process.env.KINESCOPE_PROJECT_ID ||
    !token ||
    !row.external
  )
    return false;
  const url = api + "/v1/videos/" + row.external;
  const read = await request(url);
  if (read.status === 404) return true;
  if (!read.ok) return false;
  const verified = z
    .object({
      data: z.object({
        id: z.literal(row.external),
        project_id: z.literal(row.project),
        title: z.literal(uploadLabel(row)),
      }),
    })
    .safeParse(await read.json());
  if (!verified.success) return false;
  const reply = await fetch(url, {
    method: "DELETE",
    headers: { Authorization: "Bearer " + token },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!reply.ok) return false;
  return z
    .object({ data: z.object({ success: z.literal(true) }) })
    .safeParse(await reply.json()).success;
}
