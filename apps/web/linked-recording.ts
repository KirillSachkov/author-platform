import { createHash } from "node:crypto";
import { z } from "zod";
import { escapeHtml as h } from "./html.js";
import { icon } from "./graphics.js";

import { readerPreview } from "./reader-preview.js";
export const recordingDirectory =
  readerPreview && process.env.STAND_RECORDING_DIR;
// Only the operator can configure destinations. Never accept embeds from Markdown.
const recording = z.object({
  material: z.uuid(),
  seconds: z.int().positive().optional(),
  publishedAt: z.iso.datetime().optional(),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  url: z.url({ protocol: /^https$/ }),
  chapters: z
    .array(z.object({ start: z.int().nonnegative(), title: z.string() }))
    .transform((chapters) => chapters.sort((a, b) => a.start - b.start)),
});
const links = z
  .record(z.uuid(), recording)
  .parse(JSON.parse(process.env.STAND_RECORDING_LINKS || "{}"));

// A card has no block text. Only advertise recordings indexed for this publication.
export const recordingFor = (id: string, publishedAt?: string | null) =>
  publishedAt
    ? Object.values(links).find(
        (link) => link.material === id && link.publishedAt === publishedAt,
      )
    : undefined;
export const hasRecordingLink = (id: string, publishedAt?: string | null) =>
  !!recordingFor(id, publishedAt);
export const recordingLesson = (block: string) => links[block]?.material;
export function matchesRecording(
  material: string,
  block: string,
  source: string,
) {
  const link = links[block];
  return (
    link?.material === material &&
    link.digest === createHash("sha256").update(source).digest("hex")
  );
}
export function linkedRecording(
  material: string,
  block: string,
  title: string,
  source: string,
  embed: boolean,
) {
  const link = links[block];
  if (!link || !matchesRecording(material, block, source)) return;
  const url = new URL(link.url);
  url.hash = "";
  const target = 'target="_blank" rel="noopener noreferrer"';
  const chapters = link.chapters
    .map(({ start, title }) => {
      const time =
        Math.floor(start / 60) + ":" + String(start % 60).padStart(2, "0");
      if (embed && recordingDirectory)
        return `<button type="button" data-seek="${start}"><time>${time}</time><span>${h(title)}</span></button>`;
      return `<a ${target} href="${h(url.href)}#t=${start}"><time>${time}</time>${h(title)}</a>`;
    })
    .join("");
  if (embed && recordingDirectory) {
    const path = "/recordings/" + block;
    return `<section class="linked-recording" id="видеозапись"><video controls playsinline preload="none" aria-label="${h(title)}" poster="${path}.jpg" src="${path}.mp4"></video><p hidden data-video-error>Не удалось загрузить запись. <a ${target} href="${h(url.href)}">Открыть исходный урок ↗</a></p>${chapters ? `<nav aria-label="Таймкоды">${chapters}</nav>` : ""}</section>`;
  }
  return `<section class="linked-recording" id="видеозапись"><a class="recording-link" ${target} href="${h(url.href)}">${icon("play", 28)}<span><small>Смотреть на ${h(url.hostname)} ↗</small>${h(title)}</span></a>${chapters ? `<nav aria-label="Таймкоды">${chapters}</nav>` : ""}</section>`;
}
