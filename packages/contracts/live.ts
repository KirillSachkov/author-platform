import { z } from "zod";
import { announcementAudience } from "./announcements.js";

const id = z.uuid().toLowerCase();
const at = z.iso.datetime({ offset: true });
const link = z
  .url({ protocol: /^https$/ })
  .max(2048)
  .refine((v) => {
    const u = URL.parse(v);
    return Boolean(u && !u.username && !u.password);
  });
const revision = { id, version: z.int().positive() };
const schedule = { title: z.string().trim().min(1).max(200), at, link };
export const liveCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("list") }),
  z.strictObject({
    action: z.literal("schedule"),
    id,
    audience: announcementAudience,
    ...schedule,
  }),
  z.strictObject({ action: z.literal("reschedule"), ...revision, ...schedule }),
  z.strictObject({
    action: z.literal("announce"),
    ...revision,
    notify: z.boolean(),
  }),
  z.strictObject({
    action: z.literal("start"),
    ...revision,
    notify: z.boolean(),
  }),
  z.strictObject({
    action: z.literal("record"),
    ...revision,
    materials: z
      .array(id)
      .min(1)
      .max(24)
      .refine((v) => new Set(v).size === v.length),
  }),
]);
export type LiveCommand = z.infer<typeof liveCommand>;
export const liveItem = z.strictObject({
  id,
  courseId: id.nullable(),
  title: z.string(),
  at,
  link,
  version: z.int(),
  announced: z.boolean(),
  started: z.boolean(),
  materials: z.array(id),
  remind: z.boolean(),
});
export const liveFeed = z.strictObject({ items: z.array(liveItem) });
export type LiveItem = z.infer<typeof liveItem>;
export const livePreference = z.enum(["announcements", "reminders"]);
