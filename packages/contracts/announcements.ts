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
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password;
    } catch {
      return false;
    }
  });
export const announcementCommand = z
  .strictObject({
    action: z.literal("announce"),
    operationId: z.uuid().toLowerCase(),
    audience: announcementAudience,
    title: z.string().trim().min(1).max(200),
    text: z.string().trim().min(1).max(1500),
    link: link.optional(),
    publish: z.boolean().default(true),
    notify: z.boolean().default(false),
  })
  .refine((v) => v.publish || v.notify);
export type AnnouncementCommand = z.infer<typeof announcementCommand>;
export const announcement = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  text: z.string(),
  link: link.nullable(),
  publishedAt: z.iso.datetime(),
});
export const announcementFeed = z.strictObject({
  items: z.array(announcement),
});
