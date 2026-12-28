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
export const maxButtons = 8;
const maxMedia = 10;
const maxAlbumBytes = 25 * 1024 * 1024;
export function attachmentIssue(
  items: Pick<MessageAsset, "kind" | "bytes">[],
  controls = false,
) {
  if (
    items.length > maxMedia ||
    items.reduce((sum, a) => sum + a.bytes, 0) > maxAlbumBytes
  )
    return "size";
  if (items.length > 1) {
    if (controls) return "keyboard";
    if (
      items.some(
        (a) => (a.kind === "document") !== (items[0]!.kind === "document"),
      )
    )
      return "kind";
  }
  return;
}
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
    .max(maxButtons)
    .optional(),
  media: z.array(messageAsset).min(1).max(maxMedia).optional(),
};
export const messageText = z
  .string()
  .trim()
  .min(1)
  .max(3500)
  .refine(telegramText);
const parts = z.strictObject({
  text: messageText,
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
    waitlist?: unknown;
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
  const controls = Boolean(
    body.student ||
    body.waitlist ||
    body.choices ||
    body.offerId ||
    body.offer ||
    body.previewOffer ||
    body.buttons,
  );
  return (
    rendered.length <= 1024 &&
    !attachmentIssue(assets, controls) &&
    new Set(assets.map((a) => a.id)).size === assets.length
  );
}
export const messageBody = parts.refine(validMessage);
export const recipients = z.union([
  z.literal("all"),
  z.array(telegramId).min(1).max(100),
]);
export const sourceTag = z.string().regex(/^[a-z0-9_-]{1,29}$/);
export const messageTarget = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("broadcast"),
    recipients,
    source: sourceTag.optional(),
    publicationId: z.uuid().optional(),
    topic: z.string().trim().min(1).max(200).optional(),
    excludeClub: z.boolean().optional(),
    /** Those in the waitlist of the club who have not sent /stop. */
    waitlist: z.literal(true).optional(),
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
  eligible: z.array(telegramId).min(1).optional(),
  sendAt: z.iso.datetime().nullable(),
});
export type MessageApproval = z.infer<typeof messageApproval>;
const summary = { revision, title: messageDraft.shape.title };
const messageState = {
  id: z.uuid(),
  revision,
  operation: z.uuid().nullable(),
  cancelled: z.boolean(),
};
export const messageEdition = z.strictObject({
  ...messageState,
  draft: messageDraft,
  history: z.array(z.strictObject({ ...summary, savedAt: z.iso.datetime() })),
});
export const messageList = z.array(
  z.strictObject({
    ...messageState,
    ...summary,
    sendAt: messageDraft.shape.sendAt,
    target: z.enum(["channel", "broadcast"]),
  }),
);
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
