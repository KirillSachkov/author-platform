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
  ])
  .refine(
    (cmd) =>
      !("startsAt" in cmd) || Date.parse(cmd.startsAt) < Date.parse(cmd.endsAt),
  );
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

export type WorkshopPreferences = {
  emailBackup: boolean;
  notices: boolean;
  marketing: boolean;
};
export interface WorkshopItem {
  slug: string;
  title: string;
  version: number;
  startsAt: string;
  endsAt: string;
  closesAt: string;
  phase: ReturnType<typeof workshopPhase>;
  recorded: boolean;
  registration: (WorkshopPreferences & { choice: "live" | "replay" }) | null;
  registrations?: number;
}
export interface WorkshopView {
  identity: "guest" | "telegram" | "account";
  canEmailBackup?: boolean;
  items: WorkshopItem[];
  waiting: WorkshopPreferences | null;
  waitlistSize?: number;
}
