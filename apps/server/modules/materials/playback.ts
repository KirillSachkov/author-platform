import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import { providerAddress } from "../../../../packages/contracts/video-result.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { publicRecording } from "./adapters/video-database.js";
import { createTicket, readTicket } from "./adapters/video-tickets.js";
import { sessionTickets, playbackAvailable } from "./protection.js";

const lifetime = 300;
type PublicRecording = NonNullable<Awaited<ReturnType<typeof publicRecording>>>;
function signature(
  row: PublicRecording,
  expires: number,
  nonce: string,
  key: string,
) {
  // Reconstruct edition identifiers from the published recording on each license request.
  return createHmac("sha256", key)
    .update(
      JSON.stringify([
        "public-playback-v1",
        row.project,
        row.external,
        row.material,
        row.block,
        row.id,
        row.generation,
        expires,
        nonce,
      ]),
    )
    .digest("base64url");
}

export async function issuePlayback(
  material: string,
  block: string,
  generation: number,
  viewer?: Parameters<typeof createTicket>[0],
) {
  if (viewer) {
    const t = sessionTickets()
      ? await createTicket(viewer, material, block, generation)
      : null;
    if (!t)
      return Response.json(
        { error: "viewer_session_unverified" },
        { status: 409 },
      );
    const { token, ...data } = t;
    const url = new URL(data.embed);
    url.searchParams.set("drmauthtoken", token);
    return Response.json(
      viewer.draft
        ? { embed: url.href }
        : { ...data, drm: { auth: { token } } },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const row = await publicRecording({ material, block, generation });
  if (!row?.embed || !row.external)
    return Response.json({ error: "recording_unavailable" }, { status: 409 });
  if (!playbackAvailable(row, true))
    return Response.json({ error: "protection_required" }, { status: 409 });
  const url = new URL(providerAddress(row.embed, "embed"));
  url.search = "";
  let drm;
  if (row.encrypted || row.project === process.env.KINESCOPE_STRICT_PROJECT) {
    const key = process.env.KINESCOPE_PLAYBACK_SECRET;
    if (!key)
      return Response.json({ error: "protection_required" }, { status: 503 });
    const expires = Math.floor(Date.now() / 1000) + lifetime;
    const nonce = randomBytes(16).toString("base64url");
    drm = {
      auth: {
        token: [expires, nonce, signature(row, expires, nonce, key)].join("."),
      },
    };
  }
  return Response.json(
    {
      embed: url.href,
      recording: row.id,
      drm,
      annotations: row.published_annotations ?? undefined,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function authorizePlayback(
  req: Request,
  allowed?: (
    ticket: NonNullable<Awaited<ReturnType<typeof readTicket>>>,
  ) => Promise<boolean>,
) {
  const credentials = process.env.KINESCOPE_CALLBACK_CREDENTIALS;
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const digest = (value: string) => createHash("sha256").update(value).digest();
  if (
    !credentials ||
    !timingSafeEqual(
      digest(req.headers.get("authorization") ?? ""),
      digest("Basic " + Buffer.from(credentials).toString("base64")),
    )
  )
    return new Response(null, { status: 401 });
  const input = z
    .object({
      type: z.literal("vod"),
      id: z.uuid(),
      token: z.string().max(128),
    })
    .safeParse(await readJson(req));
  const key = process.env.KINESCOPE_PLAYBACK_SECRET;
  const deny = () => new Response(null, { status: 403 });
  if (!input.success || !key) return deny();
  if (input.data.token.startsWith("v2.")) {
    if (!allowed || !sessionTickets()) return deny();
    const ticket = await readTicket(input.data.token, input.data.id);
    return ticket && (await allowed(ticket))
      ? Response.json({ authorized: true })
      : deny();
  }
  const parts = /^(\d{10})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(
    input.data.token,
  );
  if (!parts) return deny();
  const [, deadline, nonce, mac] = parts;
  const expires = Number(deadline);
  const now = Math.floor(Date.now() / 1000);
  if (!nonce || !mac || expires <= now || expires > now + lifetime)
    return deny();
  const row = await publicRecording({ external: input.data.id });
  if (
    !row ||
    !playbackAvailable(row, true) ||
    !timingSafeEqual(
      Buffer.from(mac),
      Buffer.from(signature(row, expires, nonce, key)),
    )
  )
    return deny();
  return Response.json({ authorized: true });
}
