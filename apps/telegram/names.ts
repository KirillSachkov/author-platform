import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import {
  profilePath,
  readSender,
  unnamedContacts,
  unnamedPath,
  type TelegramName,
} from "../../packages/contracts/telegram-profile.js";
import { internal } from "./delivery.js";

const privateUpdate = z.object({
  message: z
    .object({
      chat: z.object({ type: z.literal("private") }),
      from: z.unknown(),
    })
    .optional(),
  callback_query: z.object({ from: z.unknown() }).optional(),
});
/** Who wrote to the bot, with the name Telegram shows. */
export function senderOf(update: unknown) {
  const parsed = privateUpdate.safeParse(update).data;
  return readSender(parsed?.message?.from ?? parsed?.callback_query?.from);
}
const report = (id: string, name: TelegramName | null) =>
  internal(profilePath, { id, name });

/** A name is not worth a delayed answer: a failed one is left for the next review. */
export async function rememberSender(update: unknown) {
  const sender = senderOf(update);
  if (sender) await report(sender.id, sender.name);
}

const patience = 3;
/** Asks Telegram for the names of people who came before names were kept. Returns the number of
 *  the answered. One failed chat is left for the next review, several in a row end this one. */
export async function reviewNames(
  getChat: (id: string) => Promise<unknown>,
  pause: () => Promise<unknown> = () => delay(1000),
) {
  const { contacts } = unnamedContacts.parse(
    await (await internal(unnamedPath, {})).json(),
  );
  let answered = 0;
  let failed = 0;
  for (const id of contacts) {
    try {
      // null: Telegram has no such chat for this bot.
      const chat = await getChat(id);
      await report(id, chat === null ? null : (readSender(chat)?.name ?? null));
      answered++;
      failed = 0;
    } catch (error) {
      if (++failed === patience) throw error;
    }
    await pause();
  }
  return answered;
}
