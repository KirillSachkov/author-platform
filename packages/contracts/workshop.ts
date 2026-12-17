import { z } from "zod";

export const workshopPath = "/api/v1/workshop";
const slug = z.string().regex(/^[a-z0-9_-]{1,40}$/);
const token = z.string().min(1).max(256).optional();
const link = z.url({ protocol: /^https$/, normalize: true }).pipe(
  z.string().refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password;
  }),
);
const timing = {
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
};
const preferences = {
  notices: z.boolean().default(true),
  emailBackup: z.boolean().default(false),
  marketing: z.boolean().default(false),
};
const choice = z.enum(["live", "replay"]);
const revision = { slug, version: z.int().positive() };
const authorWorkshopOptions = [
  z.strictObject({
    action: z.literal("schedule"),
    slug,
    title: z.string().trim().min(1).max(140),
    ...timing,
    windowHours: z.int().min(1).max(8760).default(72),
    liveUrl: link,
    offerId: z.uuid(),
  }),
  z.strictObject({ action: z.literal("reschedule"), ...revision, ...timing }),
  z.strictObject({
    action: z.literal("record"),
    ...revision,
    replayUrl: link,
  }),
] as const;
function chronological(
  cmd: { startsAt: string; endsAt: string } | { action: string },
) {
  return (
    !("startsAt" in cmd) || Date.parse(cmd.startsAt) < Date.parse(cmd.endsAt)
  );
}
export const authorWorkshop = z
  .discriminatedUnion("action", [
    z.strictObject({ action: z.literal("list") }),
    ...authorWorkshopOptions,
  ])
  .refine(chronological);
export const workshopCommand = z
  .discriminatedUnion("action", [
    z.strictObject({ action: z.literal("list"), token }),
    z.strictObject({ action: z.literal("wait"), token, ...preferences }),
    z.strictObject({ action: z.literal("leave"), token }),
    z.strictObject({
      action: z.literal("register"),
      token,
      slug,
      choice,
      ...preferences,
    }),
    z.strictObject({
      action: z.literal("open"),
      token,
      slug,
      target: z.enum(["live", "replay", "offer"]),
    }),
    ...authorWorkshopOptions,
  ])
  .refine(chronological);
export type WorkshopCommand = z.infer<typeof workshopCommand>;
export function workshopPhase(
  start: number,
  end: number,
  hours: number,
  now: number,
) {
  if (now < start) return "upcoming";
  if (now < end) return "live";
  return now < end + hours * 3600000 ? "offer" : "closed";
}

const recordedPreferences = z.strictObject({
  emailBackup: z.boolean(),
  notices: z.boolean(),
  marketing: z.boolean(),
});
export type WorkshopPreferences = z.infer<typeof recordedPreferences>;
const workshopItem = z.strictObject({
  ...revision,
  title: z.string(),
  ...timing,
  closesAt: z.iso.datetime(),
  phase: z.enum(["upcoming", "live", "offer", "closed"]),
  recorded: z.boolean(),
  registration: recordedPreferences.extend({ choice }).nullable(),
  registrations: z.int().nonnegative().optional(),
});
export type WorkshopItem = z.infer<typeof workshopItem>;
export const workshopView = z.strictObject({
  identity: z.enum(["guest", "telegram", "account"]),
  canEmailBackup: z.boolean().optional(),
  items: z.array(workshopItem),
  waiting: recordedPreferences.nullable(),
  waitlistSize: z.int().nonnegative().optional(),
});
export type WorkshopView = z.infer<typeof workshopView>;
