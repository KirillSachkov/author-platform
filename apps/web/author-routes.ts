import { z } from "zod";

// The addresses of the author's cabinet, apart from the pages a reader opens.
export const contentRoute = "/author/materials";
export const authorLive = "/author/live";
export const authorGuides = "/author/guides";
export const authorClub = "/author/club";
export const authorNews = "/author/announcements/new";
export const authorCourse = (id: string) => "/author/courses/" + id;
export const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";

// Where an author's old address of an editor lives now.
export function movedEditor(url: URL): string | null {
  const wanted = (mode: string) => url.searchParams.get(mode) === "1";
  const preview = wanted("preview") ? "?preview=1" : "";
  if (url.pathname === "/courses/announcements/new")
    return authorNews + url.search;
  if (url.pathname === "/club") {
    const id = url.searchParams.get("edit");
    if (!id) return null;
    return z.uuid().safeParse(id).success
      ? `${authorGuides}/${id}`
      : authorGuides;
  }
  if (!preview && !wanted("edit")) return null;
  const lesson = new RegExp(`^/lessons/(${uuid})$`).exec(url.pathname);
  if (lesson) return `${contentRoute}/${lesson[1]}${preview}`;
  return new RegExp(`^/courses/${uuid}(?:/lessons/${uuid})?$`).test(
    url.pathname,
  )
    ? "/author" + url.pathname + preview
    : null;
}
