import { authorNews } from "./author-routes.js";
import { z } from "zod";
import {
  announcementFeed,
  type announcement,
} from "../../packages/contracts/announcements.js";
import { artwork } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

export const newsRoute = "/courses/announcements";
type Announcement = z.infer<typeof announcement>;
// The card takes its colour and drawing from what it opens.
export function newsKind(item: Pick<Announcement, "link">) {
  const path = item.link?.startsWith("/") ? item.link : "";
  if (path.startsWith("/courses/live"))
    return { cls: "anLive", art: "live", kicker: "Эфир" };
  if (path.startsWith("/club/"))
    return { cls: "anCol", art: "col", kicker: "Новая подборка" };
  if (path.includes("/lessons/"))
    return { cls: "anLes", art: "les", kicker: "Новый урок" };
  if (path.startsWith("/courses/"))
    return { cls: "anCol", art: "col", kicker: "Курс" };
  return { cls: "anTask", art: "task", kicker: "Объявление" };
}
// Opening a programme before its first lesson is browser-local, like reading a pin.
// Keep separate limits so visits to courses never evict announcements.
type Seen = "seen_news" | "seen_courses";
export function openedNews(cookie: string, key: Seen = "seen_news") {
  const values = cookie
    .split(/;\s*/)
    .find((c) => c.startsWith(key + "="))
    ?.slice(key.length + 1);
  return new Set(
    values?.split(".").filter((value) => /^[a-f0-9-]{36}$/.test(value)),
  );
}
export function openedNewsCookie(
  cookie: string,
  id: string,
  key: Seen = "seen_news",
) {
  const ids = openedNews(cookie, key);
  ids.delete(id);
  return `${key}=${[...ids.add(id)].slice(-30).join(".")}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly`;
}
export function newsCard(item: Announcement) {
  const { cls, art, kicker } = newsKind(item);
  return `<div class="anDc ${cls}"><a class="anhit" aria-label="${h(item.title)}" href="${newsRoute}/${item.id}?from=list"></a><span class="anDart" aria-hidden="true">${artwork("anDart-" + art)}</span><span class="mono ank">${kicker}</span><span class="anDt">${h(item.title)}</span></div>`;
}
export function newsList(data: unknown) {
  return announcementFeed.parse(data).items;
}
export async function readNews(cookie: string) {
  const response = await fetch(
    new URL("/api/v1" + newsRoute, process.env.API_URL),
    { headers: { Cookie: cookie }, signal: AbortSignal.timeout(5000) },
  );
  if (!response.ok) throw new Error("Announcements unavailable");
  return newsList(await response.json());
}

export function composeLink(
  course: string,
  title: string,
  path: string,
  label = "Закрепить на главной",
) {
  return `<a class="link" href="${authorNews}?${h(new URLSearchParams({ course, title, link: path }).toString())}">${label}</a>`;
}
