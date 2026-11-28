import { providerAddress } from "../../../../../packages/contracts/video-result.js";
import { z } from "zod";
import type { Attempt } from "./video-database.js";
const api = "https://api.kinescope.io";
const uploader = "https://uploader.kinescope.io";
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
  return {
    external: data.id,
    endpoint: providerAddress(data.endpoint, "upload"),
  };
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
  const reply = await fetch(providerAddress(endpoint, "upload"), {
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
  const embed = data.embed_link
    ? providerAddress(data.embed_link, "embed")
    : null;
  let state: "ready" | "uploading" | "processing" | "failed";
  switch (data.status) {
    case "done":
      state = embed ? "ready" : "processing";
      break;
    case "pending":
    case "uploading":
    case "suspended":
      state = "uploading";
      break;
    case "pre-processing":
    case "processing":
      state = "processing";
      break;
    case "error":
    case "aborted":
      state = "failed";
      break;
    default:
      throw new Error("unknown_provider_status");
  }
  return { external: id, state, embed } as const;
}
