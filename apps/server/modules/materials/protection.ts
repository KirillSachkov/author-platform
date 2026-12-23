import { createHash } from "node:crypto";
import { z } from "zod";

const verified = z.object({
  project: z.uuid(),
  videos: z.array(z.uuid()),
  callback: z.url({ protocol: /^https$/ }),
  configuration: z.string().regex(/^[a-f0-9]{64}$/),
  verifiedAt: z.iso.datetime(),
  validUntil: z.iso.datetime(),
  evidence: z.string().regex(/^[a-f0-9]{64}$/),
});
type Recording = {
  project: string;
  encrypted: boolean;
  external: string | null;
};
// Experimental provider profile. A bearer ticket proves the source session,
// not physical possession of that browser at the time of licence delivery.
const ticketList = z.array(z.uuid());
function ticketVideos() {
  const values = process.env.KINESCOPE_SESSION_TICKET_VIDEOS;
  if (!values) return [];
  const result = ticketList.safeParse(values.split(","));
  return result.success ? result.data : [];
}
// The provider returns a bearer token. A callback rechecks the original
// session and entitlement, without claiming to identify the physical browser.
function standardProject() {
  const project = process.env.KINESCOPE_PROJECT_ID;
  const callback = z
    .url({ protocol: /^https$/ })
    .safeParse(process.env.KINESCOPE_CALLBACK_URL);
  if (
    !project ||
    !z.uuid().safeParse(project).success ||
    process.env.KINESCOPE_DRM_MODE !== "standard" ||
    process.env.KINESCOPE_STRICT_PROJECT !== project ||
    !callback.success ||
    !/^[^:\s]+:\S+$/.test(process.env.KINESCOPE_CALLBACK_CREDENTIALS ?? "") ||
    (process.env.KINESCOPE_PLAYBACK_SECRET?.trim().length ?? 0) < 32
  )
    return null;
  const url = new URL(callback.data);
  return url.pathname === "/integrations/kinescope/v1/authorize" &&
    !url.search &&
    !url.hash &&
    !url.username &&
    !url.password
    ? project
    : null;
}

export function sessionTickets() {
  if (process.env.KINESCOPE_DRM_MODE) return standardProject() !== null;
  return ticketVideos().length > 0;
}
export function playbackAvailable(recording: Recording, open: boolean) {
  if (process.env.KINESCOPE_DRM_MODE)
    return (
      recording.project === standardProject() &&
      recording.encrypted &&
      z.uuid().safeParse(recording.external).success
    );
  if (
    (!open &&
      (!recording.encrypted ||
        !recording.external ||
        !ticketVideos().includes(recording.external))) ||
    recording.project !== process.env.KINESCOPE_PROJECT_ID
  )
    return false;
  if (
    !recording.encrypted &&
    recording.project !== process.env.KINESCOPE_STRICT_PROJECT
  )
    return true;
  const secret = process.env.KINESCOPE_PLAYBACK_SECRET,
    credentials = process.env.KINESCOPE_CALLBACK_CREDENTIALS,
    callback = process.env.KINESCOPE_CALLBACK_URL;
  if (
    !secret ||
    !credentials ||
    !callback ||
    !recording.external ||
    process.env.KINESCOPE_STRICT_PROJECT !== recording.project
  )
    return false;
  try {
    const record = verified.parse(
      JSON.parse(process.env.KINESCOPE_DRM_ATTESTATION ?? "null"),
    );
    const configuration = createHash("sha256")
      .update(JSON.stringify([record.project, callback, credentials, secret]))
      .digest("hex");
    const now = Date.now(),
      start = Date.parse(record.verifiedAt),
      end = Date.parse(record.validUntil);
    return (
      record.project === recording.project &&
      record.callback === callback &&
      record.configuration === configuration &&
      record.videos.includes(recording.external) &&
      start <= now &&
      now < end &&
      end - start <= 86400000
    );
  } catch {
    return false;
  }
}
