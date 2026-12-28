import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import {
  blockPath,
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
const chatChange = z.object({
  my_chat_member: z.object({
    chat: z.object({ type: z.literal("private"), id: z.number() }),
    new_chat_member: z.object({ status: z.string() }),
  }),
});
/** Who wrote to the bot, with the name Telegram shows. */
export function senderOf(update: unknown) {
  const parsed = privateUpdate.safeParse(update).data;
  return readSender(parsed?.message?.from ?? parsed?.callback_query?.from);
}
/** Whether a person closed this chat for the bot or opened it again. */
export function blockOf(update: unknown) {
  const change = chatChange.safeParse(update).data?.my_chat_member;
  return change
    ? {
        id: String(change.chat.id),
        blocked: change.new_chat_member.status === "kicked",
      }
    : null;
}
/** Whether Telegram refused a message because the person closed the chat. Another refusal, such as a
 *  chat the person has never started, is not a block. */
export const isBlock = (
  method: string,
  reply: { error_code?: number | undefined; description?: string | undefined },
) =>
  method.startsWith("send") &&
  reply.error_code === 403 &&
  /blocked by the user|user is deactivated/.test(reply.description ?? "");
export const reportBlock = (id: string, blocked: boolean) =>
  internal(blockPath, { id, blocked });

const report = (id: string, name: TelegramName | null) =>
  internal(profilePath, { id, name });

/** Keeps the name of the person who wrote. Whoever writes has not blocked the bot, even when
 *  Telegram did not tell about the return. A name is not worth a delayed answer: a failed one
 *  is left for the next review. */
export async function rememberSender(update: unknown) {
  const sender = senderOf(update);
  if (!sender) return;
  await reportBlock(sender.id, false);
  await report(sender.id, sender.name);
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
