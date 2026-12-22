import type { LiveItem } from "../../packages/contracts/live.js";
import { plural } from "./cabinet-shell.js";

export const liveRoute = "/courses/live";
export const zone = { timeZone: "Europe/Moscow" } as const;
export function piece(at: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("ru", { ...zone, ...options })
    .format(new Date(at))
    .replace(/\.$/, "");
}
export function shortTime(at: string) {
  return `${piece(at, { weekday: "short" })} ${piece(at, { day: "numeric", month: "long" })}, ${piece(at, { hour: "2-digit", minute: "2-digit" })}`;
}
export const recordingId = (event: LiveItem) => event.materials[0];
export const upcoming = (event: LiveItem) => !recordingId(event);
// A session leads the pages until it ends: its length is unknown, so it gets four hours.
export const nextSession = (items: LiveItem[], now = Date.now()) =>
  items
    .filter((e) => upcoming(e) && Date.parse(e.at) > now - 4 * 3_600_000)
    .sort((a, b) => a.at.localeCompare(b.at))[0];
export function recordingRoute(id: string, from = "") {
  return (
    "/lessons/" +
    id +
    (from ? "?" + new URLSearchParams({ from }).toString() : "")
  );
}
const dayKey = (at: string | number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow" }).format(
    new Date(at),
  );
export const whenSession = (event: LiveItem) =>
  event.started || Date.parse(event.at) < Date.now()
    ? "уже начался"
    : inDays(event.at);
export function inDays(at: string) {
  const days = Math.round(
    (Date.parse(dayKey(at)) - Date.parse(dayKey(Date.now()))) / 86_400_000,
  );
  if (days <= 0) return "сегодня";
  if (days === 1) return "завтра";
  return "через " + plural(days, ["день", "дня", "дней"]);
}
