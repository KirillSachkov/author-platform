import { uploadLabel } from "./kinescope.js";
import { z } from "zod";

export const embedPrivacy = z.object({
  privacy_type: z.enum(["anywhere", "nowhere", "custom"]),
  privacy_domains: z.array(z.string()).nullable(),
});
export type EmbedPrivacy = z.infer<typeof embedPrivacy>;
export type OwnedVideo = { id: string; project: string; external: string };
const hidden: EmbedPrivacy = { privacy_type: "nowhere", privacy_domains: [] };

function request(row: OwnedVideo, signal: AbortSignal, update?: EmbedPrivacy) {
  const token = process.env.KINESCOPE_API_TOKEN;
  if (!token || row.project !== process.env.KINESCOPE_PROJECT_ID)
    throw new Error("provider_unavailable");
  return fetch("https://api.kinescope.io/v1/videos/" + row.external, {
    method: update ? "PATCH" : "GET",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    ...(update
      ? {
          body: JSON.stringify({
            ...update,
            privacy_domains: update.privacy_domains ?? [],
          }),
        }
      : {}),
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
}

export async function requestedDeletionMissing(
  row: OwnedVideo,
  signal: AbortSignal,
) {
  const reply = await request(row, signal);
  if (reply.status === 404) return true;
  if (!reply.ok) throw new Error("privacy_unconfirmed");
  return false;
}

async function api(
  row: OwnedVideo,
  signal: AbortSignal,
  update?: EmbedPrivacy,
) {
  const reply = await request(row, signal, update);
  if (!reply.ok) throw new Error("privacy_unconfirmed");
  if (update) return;
  return embedPrivacy
    .extend({
      id: z.literal(row.external),
      project_id: z.literal(row.project),
      title: z.literal(uploadLabel(row)),
    })
    .parse(z.object({ data: z.unknown() }).parse(await reply.json()).data);
}
export async function readPrivacy(row: OwnedVideo, signal: AbortSignal) {
  return embedPrivacy.parse(await api(row, signal));
}
function same(a: EmbedPrivacy, b: EmbedPrivacy) {
  return (
    a.privacy_type === b.privacy_type &&
    (a.privacy_type !== "custom" ||
      JSON.stringify([...(a.privacy_domains ?? [])].sort()) ===
        JSON.stringify([...(b.privacy_domains ?? [])].sort()))
  );
}
export async function confirmPrivacy(
  row: OwnedVideo,
  before: EmbedPrivacy,
  opening: boolean,
  signal: AbortSignal,
) {
  const current = await readPrivacy(row, signal);
  const target = opening ? before : hidden;
  if (same(current, target)) return;
  // An independent change to the provider's settings belongs to the owner.
  if (!same(current, opening ? hidden : before))
    throw new Error("privacy_changed");
  await api(row, signal, target);
  if (!same(await readPrivacy(row, signal), target))
    throw new Error("privacy_unconfirmed");
}
