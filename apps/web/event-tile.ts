// A session as a card. The coming one is a poster with its date, a finished one is
// a recording with a cover and a length.
import type { KnowledgeCard } from "../../packages/contracts/learning.js";
import type { LiveItem } from "../../packages/contracts/live.js";
import { clock, longDate, shortDate } from "./cabinet-shell.js";
import { cardArt, fallbackCover } from "./catalogue-cover.js";
import { artwork, icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { recordingFor } from "./linked-recording.js";
import {
  liveRoute,
  piece,
  recordingId,
  recordingRoute,
  upcoming,
  whenSession,
} from "./live-parts.js";

// The coming session wears the same cover as a material, only with its date.
export function posterTile(event: LiveItem, source = "") {
  const route = `${liveRoute}/${event.id}${source}`;
  const time = `${piece(event.at, { hour: "2-digit", minute: "2-digit" })} МСК`;
  return `<article class="ne soon"><a class="ne-art" href="${route}" tabindex="-1" aria-hidden="true"><span class="ne-date"><b>${longDate(event.at)}</b><span>${piece(event.at, { weekday: "long" })}, ${time}</span></span>${artwork("anDart-live")}</a><div class="ne-body"><span class="ne-kind">${icon("radio", 15)}Эфир · ${whenSession(event)}</span><a class="ne-title" href="${route}">${h(event.title)}</a></div></article>`;
}
export interface Recorded {
  id: string;
  title: string;
  at: string;
  card?: KnowledgeCard | undefined;
}
export function recordingTile(r: Recorded, from = "") {
  const seconds =
    recordingFor(r.id, r.card?.fact?.publishedAt)?.seconds ??
    r.card?.fact?.seconds;
  const art = r.card?.route
    ? cardArt({ ...r.card, live: true }, true)
    : fallbackCover(r.title, r.id, "live");
  return `<article class="ne"><a class="ne-art" href="${h(recordingRoute(r.id, from))}" tabindex="-1" aria-hidden="true">${art}</a><div class="ne-body"><span class="ne-kind">${icon("radio", 15)}Запись${seconds ? " · " + clock(seconds) : ""}${r.at ? " · " + shortDate(r.at) : ""}</span><a class="ne-title" href="${h(recordingRoute(r.id, from))}">${h(r.title)}</a></div></article>`;
}
export const byStart = (items: LiveItem[]) =>
  items.filter(upcoming).sort((a, b) => a.at.localeCompare(b.at));
// A session leads the page until it ends: its length is unknown, so it gets four hours.
export const nearest = (items: LiveItem[], now = Date.now()) =>
  byStart(items).find((e) => Date.parse(e.at) > now - 4 * 3_600_000);
// Recordings of the schedule, then those published without a session.
export function recordedOf(
  items: LiveItem[],
  cards: Map<string, KnowledgeCard>,
): Recorded[] {
  const found = new Map<string, Recorded>();
  for (const e of items) {
    const id = recordingId(e);
    const card = id ? cards.get(id) : undefined;
    if (id)
      found.set(id, { id, title: card?.title ?? e.title, at: e.at, card });
  }
  const linked = new Set(items.flatMap((e) => e.materials));
  for (const card of cards.values())
    if (card.live && card.route && !linked.has(card.id))
      found.set(card.id, {
        id: card.id,
        title: card.title,
        at: card.fact?.publishedAt ?? "",
        card,
      });
  return [...found.values()].sort((a, b) => b.at.localeCompare(a.at));
}
export const tiles = (items: string[]) =>
  `<div class="ne-grid">${items.join("")}</div>`;
