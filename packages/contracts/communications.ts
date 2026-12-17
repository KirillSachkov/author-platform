import { z } from "zod";
import {
  formatTelegram,
  telegramLink,
  telegramText,
} from "./telegram-format.js";
import { telegramId } from "./telegram.js";

export const mediaBytes = 10 * 1024 * 1024;
export const funnelBodyBytes = Math.ceil(mediaBytes / 3) * 4 + 1024;
export const channelId = z.string().regex(/^-100[1-9]\d{0,12}$/);
export const mediaName = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[^/\\\p{Cc}\p{Cf}"]+$/u)
  .refine((v) => v !== "." && v !== ".." && telegramText(v));
const sha = z.string().regex(/^[0-9a-f]{64}$/);
export const mediaKind = z.enum(["photo", "video", "document"]);
export const messageAsset = z
  .strictObject({
    id: z.uuid(),
    name: mediaName,
    bytes: z.int().positive().max(mediaBytes),
    sha256: sha,
    kind: mediaKind,
    mime: z.enum([
      "image/jpeg",
      "image/png",
      "video/mp4",
      "application/pdf",
      "text/plain",
      "application/octet-stream",
    ]),
  })
  .refine((a) =>
    a.kind === "photo"
      ? a.mime.startsWith("image/")
      : a.kind === "video"
        ? a.mime === "video/mp4"
        : true,
  );
export type MessageAsset = z.infer<typeof messageAsset>;
export const buttonLabel = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[^\p{Cc}]+$/u)
  .refine(telegramText);
export const messageExtras = {
  format: z.literal("rich").optional(),
  buttons: z
    .array(
      z.strictObject({
        label: buttonLabel,
        url: z.string().max(2048).refine(telegramLink),
      }),
    )
    .min(1)
    .max(8)
    .optional(),
  media: z.array(messageAsset).min(1).max(10).optional(),
};
const parts = z.strictObject({
  text: z.string().trim().min(1).max(3500),
  ...messageExtras,
});
export type MessageBody = z.infer<typeof parts>;

// Telegram does not accept a keyboard on an album. Preserve the exact
// message or reject it before saving, including actions supplied by a step.
export function validMessage(
  body: MessageBody & {
    choices?: unknown;
    offerId?: unknown;
    offer?: unknown;
    previewOffer?: unknown;
    document?: unknown;
    student?: unknown;
  },
) {
  const rendered = body.format ? formatTelegram(body.text)?.text : body.text;
  if (rendered === undefined || !telegramText(rendered)) return false;
  if (
    body.document !== undefined &&
    (body.media || body.buttons || body.format)
  )
    return false;
  const assets = body.media;
  if (!assets) return true;
  if (
    rendered.length > 1024 ||
    assets.reduce((n, a) => n + a.bytes, 0) > 25 * 1024 * 1024
  )
    return false;
  if (assets.length === 1) return true;
  if (
    body.student ||
    body.choices ||
    body.offerId ||
    body.offer ||
    body.previewOffer ||
    body.buttons
  )
    return false;
  return (
    new Set(assets.map((a) => a.id)).size === assets.length &&
    assets.every(
      (a) => (a.kind === "document") === (assets[0]!.kind === "document"),
    )
  );
}
export const messageBody = parts.refine(validMessage);
export const recipients = z.union([
  z.literal("all"),
  z.array(telegramId).min(1).max(100),
]);
export const messageTarget = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("broadcast"),
    recipients,
    offerId: z.uuid().optional(),
  }),
  z.strictObject({ kind: z.literal("channel") }),
]);
export const messageDraft = z.strictObject({
  title: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^\p{Cc}]+$/u)
    .refine(telegramText),
  target: messageTarget,
  sendAt: z.iso.datetime().nullable(),
  body: messageBody,
});
export type MessageDraft = z.infer<typeof messageDraft>;
export const saveRevision = z.int().min(0).max(2147483646);
export const revision = z.int().positive().max(2147483647);
const version = { id: z.uuid(), expectedRevision: revision };
export const messageApproval = z.strictObject({
  token: z.uuid(),
  id: z.uuid(),
  revision,
  digest: sha,
  destination: z.union([channelId, z.literal("broadcast")]),
  audience: z.int().positive(),
  audienceDigest: sha,
  eligible: z.array(telegramId).min(1).max(100).optional(),
  sendAt: z.iso.datetime().nullable(),
});
export type MessageApproval = z.infer<typeof messageApproval>;
export const messageCommands = [
  z.strictObject({
    action: z.literal("uploadMedia"),
    name: mediaName,
    kind: mediaKind,
    data: z
      .string()
      .min(4)
      .max(Math.ceil(mediaBytes / 3) * 4)
      .base64(),
  }),
  z.strictObject({ action: z.literal("messages") }),
  z.strictObject({
    action: z.literal("compose"),
    id: z.uuid(),
    expectedRevision: saveRevision,
    draft: messageDraft,
  }),
  z.strictObject({
    action: z.literal("message"),
    id: z.uuid(),
    revision: revision.optional(),
  }),
  z.strictObject({
    action: z.literal("trial"),
    ...version,
    operationId: z.uuid(),
    target: z.enum(["owner", "preview"]),
  }),
  z.strictObject({ action: z.literal("review"), ...version }),
  z.strictObject({
    action: z.literal("confirm"),
    ...version,
    approval: messageApproval,
    confirmed: z.literal(true),
    operationId: z.uuid(),
  }),
  z.strictObject({ action: z.literal("cancelMessage"), ...version }),
] as const;
export type MessageCommand = z.infer<(typeof messageCommands)[number]>;
