import { z } from "zod";

const storableText = (text: string) =>
  !text.includes("\0") && !/[\uD800-\uDFFF]/u.test(text);
export const annotationSaved = z.strictObject({
  materialVersion: z.int().positive(),
});

function cueTime(value: string) {
  if (!/^(?:\d{2,}:)?[0-5]\d:[0-5]\d\.\d{3}$/.test(value)) return NaN;
  return value
    .split(":")
    .reduce((seconds, part) => seconds * 60 + Number(part), 0);
}

// A caption file contains timed cues, optionally with identifiers and cue settings.
function validVtt(source: string) {
  const [header, ...blocks] = source
    .trimEnd()
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split(/\n(?:[ \t]*\n)+/);
  if (!/^WEBVTT(?:[ \t][^\n]*)?$/.test(header ?? "")) return false;
  let cues = 0;
  let previous = 0;
  for (const block of blocks) {
    if (!block.trim()) continue;
    if (/^NOTE(?:\s|$)/.test(block)) continue;
    if (
      !cues &&
      /^(?:STYLE|REGION)[ \t]*\n/.test(block) &&
      !block.includes("-->")
    )
      continue;
    const lines = block.split("\n");
    if (!lines[0]?.includes("-->")) lines.shift();
    const timing = /^(\S+)[ \t]+-->[ \t]+(\S+)(?:[ \t].*)?$/.exec(
      lines.shift() ?? "",
    );
    const start = cueTime(timing?.[1] ?? ""),
      end = cueTime(timing?.[2] ?? "");
    if (!(start >= previous && end > start) || !lines.join("").trim())
      return false;
    previous = start;
    cues++;
  }
  return cues > 0;
}
export const annotations = z.strictObject({
  chapters: z
    .array(
      z.strictObject({
        position: z.int().min(0).max(31536000),
        title: z.string().trim().min(1).max(200).refine(storableText),
      }),
    )
    .max(250)
    .refine((rows) =>
      rows.every((row, i) => !i || row.position > rows[i - 1]!.position),
    ),
  tracks: z
    .array(
      z.strictObject({
        language: z
          .string()
          .regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/)
          .max(35),
        vtt: z
          .string()
          .max(120000)
          .refine((value) => storableText(value) && validVtt(value)),
      }),
    )
    .max(4)
    .refine(
      (rows) =>
        new Set(rows.map((row) => row.language.toLowerCase())).size ===
        rows.length,
    ),
});
export const annotationDraft = annotations.extend({
  recordingId: z.uuid(),
  version: z.int().positive(),
  duration: z.int().positive().nullable(),
  fingerprint: z.hash("sha256"),
});
