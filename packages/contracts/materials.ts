import { componentRef } from "./club-library.js";
import { z } from "zod";

import { annotations } from "./video-annotations.js";

export const materialPath = "/api/v1/materials";
export const materialLimit = 3 * 1024 * 1024;
// The widths a page may ask a lesson picture for. Each one is stored once made, so the
// list is closed.
export const imageWidths = [480, 800, 1200, 1600] as const;
export type ImageWidth = (typeof imageWidths)[number];
export function imageWidth(value: string): ImageWidth | undefined {
  return imageWidths.find((width) => String(width) === value);
}
const id = z.uuid();
const text = z.string().trim().min(1).max(16000);
export const clubComponent = componentRef.extend({
  kind: z.literal("clubComponent"),
  text,
});
export const blockBody = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("text"),
    text,
    style: z.enum([
      "paragraph",
      "heading",
      "quote",
      "formatted",
      "markdown",
      "step",
    ]),
  }),
  z.strictObject({
    kind: z.literal("diagram"),
    text: z.string().max(16000).regex(/\S/u),
  }),
  z.strictObject({ kind: z.literal("video"), text }),
  z.strictObject({ kind: z.literal("interactive"), text, answer: text }),
  z.strictObject({ kind: z.literal("file"), text, assetId: id }),
  z.strictObject({
    kind: z.literal("image"),
    text,
    assetId: id,
    portraitAssetId: id.optional(),
    cover: z.literal(true).optional(),
  }),
  z.strictObject({
    kind: z.literal("resource"),
    resourceId: id.toLowerCase(),
    text,
  }),
  clubComponent,
  z.strictObject({ kind: z.literal("reference"), text, target: id }),
]);
const fileCommand = {
  materialId: id,
  blockId: id,
  filename: text.max(255),
  bytes: z.int().positive(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
};
export const materialCommand = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("video_annotations"),
    materialId: id,
    blockId: id,
  }),
  annotations.extend({
    action: z.literal("video_annotations_save"),
    materialId: id,
    blockId: id,
    recordingId: id,
    version: z.int().positive(),
  }),
  z.strictObject({ action: z.literal("video_start"), ...fileCommand }),
  z.strictObject({
    action: z.literal("video_replace"),
    previous: id,
    ...fileCommand,
  }),
  z.strictObject({
    action: z.literal("video_resolve"),
    materialId: id,
    blockId: id,
    version: z.int().positive(),
    recordingId: id,
  }),
  z.strictObject({
    action: z.literal("video_detach"),
    version: z.int().positive(),
    materialId: id,
    blockId: id,
    previous: id,
  }),
  z.strictObject({
    action: z.literal("video_delete"),
    materialId: id,
    recordingId: id,
  }),
  z.strictObject({
    action: z.literal("video_preview"),
    materialId: id,
    blockId: id,
  }),
  z.strictObject({
    action: z.literal("video_status"),
    materialId: id,
    blockId: id,
  }),
  z.strictObject({
    action: z.literal("rename"),
    materialId: id,
    version: z.int().positive(),
    title: text.max(200),
  }),
  z.strictObject({ action: z.literal("create"), title: text.max(200) }),
  z.strictObject({ action: z.literal("search"), query: z.string().max(200) }),
  z.strictObject({ action: z.literal("read"), materialId: id }),
  z.strictObject({
    action: z.literal("removeResource"),
    materialId: id,
    blockId: id,
    version: z.int().positive(),
  }),
  z.strictObject({
    action: z.literal("append"),
    afterVideoId: id.optional(),
    materialId: id,
    body: blockBody,
  }),
  z.strictObject({
    action: z.literal("move"),
    materialId: id,
    blockId: id,
    beforeBlockId: id
      .nullable()
      .describe(
        "ID блока, перед которым поставить блок, или null для конца урока",
      ),
  }),
  z.strictObject({
    action: z.literal("edit"),
    materialId: id,
    blockId: id,
    version: z.int().positive(),
    body: blockBody,
  }),
  z.strictObject({
    action: z.literal("upload"),
    materialId: id,
    mime: z.enum([
      "image/png",
      "image/jpeg",
      "image/webp",
      "image/svg+xml",
      "application/octet-stream",
    ]),
    data: z.base64().min(4).max(2800000),
  }),
]);
export const block = z.strictObject({
  id,
  version: z.int().positive(),
  body: blockBody,
  alternatives: z.array(blockBody),
});
export const draft = z.strictObject({
  id,
  title: text,
  blocks: z.array(block),
});
export type Draft = z.infer<typeof draft>;
export type MaterialCommand = z.infer<typeof materialCommand>;
export type BlockBody = z.infer<typeof blockBody>;
export interface Usage {
  title: string;
  route: string;
}
