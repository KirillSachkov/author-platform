import { moment } from "./video-time.js";
import { createHash } from "node:crypto";
import { z } from "zod";
import type { PublicationFact } from "../../packages/contracts/learning.js";
import { escapeHtml as h } from "./html.js";
import { icon } from "./graphics.js";

export const recordingDirectory = process.env.STAND_RECORDING_DIR;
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

// A card has no block text. A link indexed for one publication counts only there,
// a link without a date belongs to the material itself.
export const recordingFor = (id: string, publishedAt?: string | null) =>
  publishedAt
    ? Object.values(links).find(
        (link) =>
          link.material === id &&
          (!link.publishedAt || link.publishedAt === publishedAt),
      )
    : undefined;
export const hasRecordingLink = (id: string, publishedAt?: string | null) =>
  !!recordingFor(id, publishedAt);
// A programme lists lessons without the date of their publication.
export const recordedLesson = (id: string) =>
  Object.values(links).some(
    (link) => link.material === id && !link.publishedAt,
  );
// What a reader gets first: a text lesson with a linked recording is a video.
export const materialKind = (
  id: string,
  fact?: Pick<PublicationFact, "kind" | "publishedAt">,
) =>
  fact?.kind !== "file" && hasRecordingLink(id, fact?.publishedAt)
    ? "video"
    : (fact?.kind ?? "text");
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
// The recording a material carries, whichever publication it was indexed for.
export const recordingIn = <
  Block extends { id: string; body: { kind: string; text: string } },
>(material: {
  id: string;
  blocks: Block[];
}) =>
  material.blocks.find(
    ({ id, body }) =>
      body.kind === "text" && matchesRecording(material.id, id, body.text),
  );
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
  const local = embed && recordingDirectory;
  const chapters = link.chapters
    .map(({ start, title }) => {
      const time = moment(start);
      if (local)
        return `<button type="button" data-seek="${start}"><time>${time}</time><span>${h(title)}</span></button>`;
      return `<a ${target} href="${h(url.href)}#t=${start}"><time>${time}</time><span>${h(title)}</span></a>`;
    })
    .join("");
  const timeline = chapters
    ? `<nav aria-label="Таймкоды">${chapters}</nav>`
    : "";
  if (local) {
    const path = "/recordings/" + block;
    return `<section class="linked-recording" id="видеозапись"><video controls playsinline preload="none" aria-label="${h(title)}" poster="${path}.jpg" src="${path}.mp4"></video><p hidden data-video-error>Не удалось загрузить запись. <a ${target} href="${h(url.href)}">Открыть исходный урок ↗</a></p>${timeline}</section>`;
  }
  return `<section class="linked-recording" id="видеозапись"><a class="recording-link" ${target} href="${h(url.href)}">${icon("play", 28)}<span><small>Смотреть на ${h(url.hostname)} ↗</small>${h(title)}</span></a>${timeline}</section>`;
}
