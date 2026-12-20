import type { KnowledgeCard } from "../../packages/contracts/learning.js";
import { escapeHtml as h } from "./html.js";
const palette = [
  "#ffdcc2",
  "#ddd9fc",
  "#cde4ff",
  "#ffebaf",
  "#d2ebe4",
  "#f5d9df",
];
const icons = {
  video:
    '<rect x="198" y="52" width="100" height="76" rx="9" fill="#fffef9"/><path d="M239 74L264 90 239 106Z" fill="#202934"/>',
  file: '<path d="M197 62H233L244 74H297V127H197Z" fill="#fffef9"/><path d="M245 85V113M233 101L245 113 257 101"/>',
  text: '<rect x="209" y="40" width="75" height="100" rx="7" fill="#fffef9"/><path d="M224 67H269M224 82H269M224 97H257M224 112H245"/>',
  live: '<rect x="230" y="41" width="36" height="65" rx="18" fill="#fffef9"/><path d="M219 89a29 29 0 0 0 58 0M248 118V136M233 136H263"/>',
};
export function fallbackCover(
  title: string,
  id: string,
  kind: keyof typeof icons,
) {
  const seed = Array.from(id).reduce(
    (s, c) => (31 * s + c.codePointAt(0)!) >>> 0,
    0,
  );
  const words = title.trim().split(/\s+/);
  const lines: string[] = [];
  for (const word of words) {
    const line = lines.at(-1);
    if (line && Array.from(line + " " + word).length <= 11)
      lines[lines.length - 1] = line + " " + word;
    else lines.push(word);
  }
  const caption = lines.slice(0, 2).map((line, i) => {
    const chars = Array.from(line);
    return chars.length > 11 || (i === 1 && lines.length > 2)
      ? chars.slice(0, 10).join("") + "…"
      : line;
  });
  return `<svg aria-hidden="true" viewBox="0 0 320 180"><rect width="320" height="180" fill="${palette[seed % palette.length]}"/><g stroke="#202934" stroke-width="3" stroke-linejoin="round" stroke-linecap="round">${icons[kind]}</g>${caption.map((s, i) => `<text fill="#202934" x="16" y="${caption.length === 1 ? 101 : 86 + i * 29}" font-size="${Array.from(s).length > 8 ? 19 : 24}" font-family="Arial,sans-serif" font-weight="700" ${Array.from(s).length > 6 ? 'textLength="161" lengthAdjust="spacingAndGlyphs"' : ""}>${h(s)}</text>`).join("")}</svg>`;
}
export function cardArt(card: KnowledgeCard, accessible: boolean) {
  return accessible && card.fact?.image
    ? `<img loading="lazy" alt="" src="/api/v1/lessons/${card.id}/assets/${card.fact.image}">`
    : fallbackCover(
        card.title,
        card.id,
        card.live ? "live" : (card.fact?.kind ?? "text"),
      );
}
