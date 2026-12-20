import { createHash } from "node:crypto";
import { z } from "zod";
import { escapeHtml as h } from "./html.js";
import { icon } from "./graphics.js";

// Imported recordings remain on their original access-controlled lesson page.
// Only the operator can configure destinations. Never accept embeds from Markdown.
const recording = z.object({
  material: z.uuid(),
  digest: z.string().length(64),
  url: z.url({ protocol: /^https$/ }),
  chapters: z.array(
    z.object({ start: z.int().nonnegative(), title: z.string() }),
  ),
});
const links = z
  .record(z.uuid(), recording)
  .parse(JSON.parse(process.env.STAND_RECORDING_LINKS || "{}"));

const linkedMaterials = new Set(
  Object.values(links).map((link) => link.material),
);
export const hasRecordingLink = (id: string) => linkedMaterials.has(id);

export function linkedRecording(
  material: string,
  block: string,
  title: string,
  source: string,
) {
  const link = links[block];
  if (
    !link ||
    link.material !== material ||
    link.digest !== createHash("sha256").update(source).digest("hex")
  )
    return;
  const url = new URL(link.url);
  url.hash = "";
  const target = 'target="_blank" rel="noopener noreferrer"';
  const chapters = link.chapters
    .map(({ start, title }) => {
      const time =
        Math.floor(start / 60) + ":" + String(start % 60).padStart(2, "0");
      return `<a ${target} href="${h(url.href)}#t=${start}"><time>${time}</time>${h(title)}</a>`;
    })
    .join("");
  return `<section class="linked-recording" id="видеозапись"><a class="recording-link" ${target} href="${h(url.href)}">${icon("play", 28)}<span><small>Смотреть на ${h(url.hostname)} ↗</small>${h(title)}</span></a>${chapters ? `<nav aria-label="Таймкоды">${chapters}</nav>` : ""}</section>`;
}
