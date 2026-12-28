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

/** A name is not worth a delayed answer: a failure leaves it to the next review. */
export async function rememberSender(update: unknown) {
  const sender = senderOf(update);
  if (!sender) return;
  try {
    await report(sender.id, sender.name);
  } catch {
    console.error("Telegram name not saved");
  }
}

/** Asks Telegram for the names of people who came before names were kept. Returns their number. */
export async function reviewNames(
  getChat: (id: string) => Promise<unknown>,
  pause: () => Promise<unknown> = () => delay(1000),
) {
  const { contacts } = unnamedContacts.parse(
    await (await internal(unnamedPath, {})).json(),
  );
  for (const id of contacts) {
    // null: Telegram has no such chat for this bot. A failed call ends the review instead.
    const chat = await getChat(id);
    await report(id, chat === null ? null : (readSender(chat)?.name ?? null));
    await pause();
  }
  return contacts.length;
}
