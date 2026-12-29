import { z } from "zod";
import { telegramId } from "./telegram.js";
import { transferSnapshot } from "./transfer.js";

// Private offline exchange. It fixes who belonged to the groups on the day of
// the move. Later membership of the same chat never makes anybody eligible.
const people = z
  .array(telegramId)
  .refine((ids) => new Set(ids).size === ids.length);
const chat = z.string().regex(/^-[1-9]\d{0,15}$/);
const refusal = z.strictObject({
  telegram: telegramId,
  reason: z.enum(["refund", "revoked", "blocked", "service"]),
});
export const transferRoster = z.strictObject({
  schema: z.literal(1),
  revision: z.int32().positive(),
  cutover: z.iso.datetime({ precision: 3 }),
  groups: z
    .array(
      z.strictObject({
        kind: z.enum(["community", "course"]),
        chat,
        members: people.min(1),
      }),
    )
    .refine((rows) => new Set(rows.map((r) => r.chat)).size === rows.length)
    .refine((rows) => rows.some((r) => r.kind === "community")),
  // Required even when empty: an absent list must not turn a monthly payer
  // into a lifetime member.
  monthly: people,
  refused: z
    .array(refusal)
    .refine(
      (rows) => new Set(rows.map((r) => r.telegram)).size === rows.length,
    ),
});
export type TransferRoster = z.infer<typeof transferRoster>;
export const rosterCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("status") }),
  // Precedes the day of the move. The full set of groups whose joins the bot
  // remembers. After a gap in its work the count starts again.
  z.strictObject({
    action: z.literal("watch"),
    chats: z
      .array(chat)
      .min(1)
      .refine((ids) => new Set(ids).size === ids.length),
    restart: z.boolean().default(false),
  }),
  z.strictObject({
    action: z.literal("preview"),
    roster: transferRoster,
    // The applied snapshot names refunds, revocations and blocked cabinets.
    snapshot: transferSnapshot,
  }),
  z.strictObject({
    action: z.literal("apply"),
    roster: transferRoster,
    snapshot: transferSnapshot,
    confirmation: z.hash("sha256"),
  }),
]);
export type RosterCommand = z.infer<typeof rosterCommand>;

// "granted" is this very request. "open" repeats an earlier grant.
export const rosterPlace = z.enum(["granted", "open"]).nullable();
export type RosterPlace = z.infer<typeof rosterPlace>;
// What a cabinet without the lifetime club has to know before it pays for the club.
// "place": the list already gives this person the club for free. "ask": the cabinet has no
// Telegram, or Telegram did not answer, so nobody has compared it with the list.
export const freeClub = z.object({
  state: z.enum(["place", "ask"]),
  linked: z.boolean(),
  bot: z.url({ protocol: /^https$/ }),
});
export type FreeClub = z.infer<typeof freeClub>;
export const rosterWelcome =
  "Доступ к клубу открыт навсегда. Открой платформу и войди через Telegram – материалы уже там. Если ты в группе, вступать заново не нужно.";
