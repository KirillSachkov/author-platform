import { z } from "zod";
import { contactId, funnelBotPath } from "./funnels.js";

// Telegram limits a name to 64 characters and a username to 32. A longer value is cut,
// not refused: a name never stands in the way of an update.
const shown = (limit: number) =>
  z
    .string()
    .transform((value) =>
      [...value.replace(/\p{Cc}/gu, "").trim()].slice(0, limit).join(""),
    )
    .transform((value) => value || null)
    .nullable();
export const telegramName = z.object({
  firstName: shown(64),
  lastName: shown(64),
  username: shown(32),
});
export type TelegramName = z.infer<typeof telegramName>;

const sender = z.object({
  id: z.number().int().positive(),
  first_name: z.string().optional(),
  last_name: z.string().optional(),
  username: z.string().optional(),
});
/** The same person as Telegram names them in an update, a chat and a mini app. */
export function readSender(raw: unknown) {
  const parsed = sender.safeParse(raw).data;
  return parsed
    ? {
        id: String(parsed.id),
        name: telegramName.parse({
          firstName: parsed.first_name ?? null,
          lastName: parsed.last_name ?? null,
          username: parsed.username ?? null,
        }),
      }
    : null;
}

export const profilePath = funnelBotPath + "profile";
export const unnamedPath = funnelBotPath + "unnamed";
export const blockPath = funnelBotPath + "block";
/** A person blocked the bot or opened it again. */
export const blockReport = z.strictObject({
  id: contactId,
  blocked: z.boolean(),
});
/** `name` is null when Telegram does not know this chat of the bot. */
export const profileReport = z.strictObject({
  id: contactId,
  name: telegramName.nullable(),
});
export const unnamedContacts = z.strictObject({ contacts: z.array(contactId) });

export const appOpenPath = "/api/v1/apps/open";
/** The signed launch data of a Telegram mini app and the path of its page. */
export const appOpen = z.strictObject({
  app: z.string().regex(/^\/[\w./-]{0,199}$/),
  initData: z.string().min(1).max(4096),
});
export const appOpenBytes = 6000;
