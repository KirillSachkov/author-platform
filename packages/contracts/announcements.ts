import { messageApproval } from "./communications.js";
import { telegramText, telegramLink } from "./telegram-format.js";
import { z } from "zod";

export const announcementAudience = z.union([
  z.strictObject({ courseId: z.uuid().toLowerCase() }),
  z.strictObject({ club: z.literal(true) }),
]);
export type AnnouncementAudience = z.infer<typeof announcementAudience>;
const link = z
  .string()
  .max(2048)
  .refine((value) => {
    if (/^\/(?:courses|lessons|club)\/[a-z\d/-]+$/u.test(value)) return true;
    return telegramLink(value);
  });
const fields = {
  operationId: z.uuid().toLowerCase(),
  audience: announcementAudience,
  title: z.string().trim().min(1).max(200).refine(telegramText),
  text: z.string().trim().min(1).max(1500).refine(telegramText),
  link: link.optional(),
  publish: z.boolean().default(true),
};
// Announcements are single-use editions. Editing a reviewed form creates a new operation.
export const announcementApproval = messageApproval
  .omit({ eligible: true })
  .extend({
    destination: z.union([z.literal("club"), z.uuid()]),
    revision: z.literal(1),
    sendAt: z.null(),
    audience: z.int().nonnegative(),
  });
export const announcementPlan = z.strictObject({
  approval: announcementApproval,
  body: z.string().min(1).max(4096),
});
export const reviewAnnouncement = z.strictObject({
  ...fields,
  action: z.literal("reviewAnnouncement"),
  notify: z.literal(true),
});
export const announcementCommand = z
  .strictObject({
    ...fields,
    action: z.literal("announce"),
    notify: z.boolean().default(false),
    approval: announcementApproval.optional(),
    confirmed: z.literal(true).optional(),
  })
  .refine((v) =>
    v.notify
      ? Boolean(v.confirmed && v.approval)
      : v.publish && !v.confirmed && !v.approval,
  );
export const pinAnnouncement = z.strictObject({
  action: z.literal("pinAnnouncement"),
  id: z.uuid().toLowerCase(),
  pinned: z.boolean(),
});
export type AnnouncementCommand =
  z.infer<typeof announcementCommand> | z.infer<typeof reviewAnnouncement>;
export const announcement = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  text: z.string(),
  link: z
    .string()
    .nullable()
    .transform((value) => {
      if (!value || link.safeParse(value).success) return value || null;
      // Older HTTPS links could contain spaces. Keep their encoded form when safe.
      if (!URL.canParse(value)) return null;
      const url = new URL(value).href;
      return link.safeParse(url).success ? url : null;
    }),
  // Home shows what the author pinned.
  pinned: z.boolean(),
  publishedAt: z.iso.datetime(),
});
export const announcementFeed = z.strictObject({
  items: z.array(announcement),
});
