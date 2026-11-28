import { playbackAvailable } from "./protection.js";
import { providerAddress } from "../../../../packages/contracts/video-result.js";
import { createHmac, timingSafeEqual, createHash } from "node:crypto";
import { z } from "zod";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { editionRecording } from "./adapters/video-database.js";

const claims = z.object({
  material: z.uuid(),
  block: z.uuid(),
  course: z.uuid().nullable(),
  generation: z.int().optional(),
  preview: z.boolean(),
  account: z.string().nullable(),
  session: z.string().nullable(),
  delegation: z.string().nullable(),
  recording: z.uuid(),
  external: z.uuid(),
  exp: z.int(),
});
export type PlaybackContext = Omit<
  z.infer<typeof claims>,
  "recording" | "external" | "exp"
>;
const sign = (payload: string, key: string) =>
  createHmac("sha256", key).update(payload).digest("base64url");
const equal = (a: string, b: string) =>
  timingSafeEqual(
    createHash("sha256").update(a).digest(),
    createHash("sha256").update(b).digest(),
  );
export async function issuePlayback(
  context: PlaybackContext,
  open: boolean,
  generation?: number,
) {
  const row = await editionRecording(
    context.material,
    context.block,
    context.preview,
    generation,
  );
  if (
    !row?.embed ||
    !row.external ||
    row.project !== process.env.KINESCOPE_PROJECT_ID
  )
    return Response.json({ error: "recording_unavailable" }, { status: 409 });
  if (!playbackAvailable(row, open && !context.preview))
    return Response.json({ error: "protection_required" }, { status: 409 });
  const url = new URL(providerAddress(row.embed, "embed"));
  if (row.encrypted || row.project === process.env.KINESCOPE_STRICT_PROJECT) {
    const key = process.env.KINESCOPE_PLAYBACK_SECRET;
    if (!key)
      return Response.json({ error: "protection_required" }, { status: 503 });
    const payload = Buffer.from(
      JSON.stringify({
        ...context,
        generation,
        recording: row.id,
        external: row.external,
        exp: Math.floor(Date.now() / 1000) + 300,
      }),
    ).toString("base64url");
    url.searchParams.set("drmauthtoken", payload + "." + sign(payload, key));
  }
  return Response.json({ embed: url.href, recording: row.id });
}
export async function authorizePlayback(
  req: Request,
  allowed: (ctx: PlaybackContext) => Promise<boolean>,
) {
  const credentials = process.env.KINESCOPE_CALLBACK_CREDENTIALS;
  if (req.method !== "POST") return new Response(null, { status: 405 });
  if (
    !credentials ||
    !equal(
      req.headers.get("authorization") ?? "",
      "Basic " + Buffer.from(credentials).toString("base64"),
    )
  )
    return new Response(null, { status: 401 });
  const input = z
    .object({
      type: z.literal("vod"),
      id: z.uuid(),
      token: z.string().max(4096),
    })
    .safeParse(await readJson(req));
  const key = process.env.KINESCOPE_PLAYBACK_SECRET;
  if (!input.success || !key) return new Response(null, { status: 403 });
  const [payload, sig, ...extra] = input.data.token.split(".");
  if (!payload || !sig || extra.length || !equal(sig, sign(payload, key)))
    return new Response(null, { status: 403 });
  const ctx = claims.parse(
    JSON.parse(Buffer.from(payload, "base64url").toString()),
  );
  if (
    ctx.exp <= Date.now() / 1000 ||
    ctx.external !== input.data.id ||
    !(await allowed(ctx))
  )
    return new Response(null, { status: 403 });
  const row = await editionRecording(
    ctx.material,
    ctx.block,
    ctx.preview,
    ctx.generation,
  );
  if (
    !row ||
    row.id !== ctx.recording ||
    row.external !== ctx.external ||
    row.project !== process.env.KINESCOPE_PROJECT_ID ||
    !playbackAvailable(row, false)
  )
    return new Response(null, { status: 403 });
  return Response.json({ authorized: true });
}
