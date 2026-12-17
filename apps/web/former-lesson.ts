import type { ServerResponse } from "node:http";
import {
  formerLesson,
  formerLessonPath,
  formerSlug,
} from "../../packages/contracts/transfer-entry.js";

// Resolve a path, never a URL supplied by the visitor. The destination
// rechecks the viewer's session and current rights in the usual lesson API.
export async function redirectFormerLesson(path: string, res: ServerResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  const slug = formerSlug.safeParse(path.split("?")[0]);
  if (!slug.success) return res.writeHead(404).end();
  const response = await fetch(
    new URL(formerLessonPath + slug.data, process.env.API_URL),
    { redirect: "error", signal: AbortSignal.timeout(5000) },
  );
  if (!response.ok)
    return res.writeHead(response.status === 404 ? 404 : 503).end();
  const { material } = formerLesson.parse(await response.json());
  return res.writeHead(302, { Location: "/lessons/" + material }).end();
}
