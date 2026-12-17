import { z } from "zod";
import { transferEntry } from "../../packages/contracts/transfer-entry.js";
import { telegramId } from "../../packages/contracts/telegram.js";
import { oldBotRedirect } from "./update.js";

export function redirectDestination(input: unknown) {
  const route = z
    .object({
      bot_id: z.coerce.string().pipe(telegramId),
      bot_username: z.string(),
      destination_id: z.coerce.string().pipe(telegramId),
      destination_username: z.string(),
    })
    .parse(input);
  if (
    route.bot_id === route.destination_id ||
    route.bot_username.toLowerCase() ===
      route.destination_username.toLowerCase()
  )
    throw new Error("Redirect loop");
  transferEntry(route.destination_username);
  return route.destination_username;
}

const updates = z.array(
  z
    .object({
      update_id: z.int().nonnegative(),
      callback_query: z.object({ id: z.string() }).passthrough().optional(),
    })
    .passthrough(),
);

export async function pollRedirects(
  call: (method: string, body: string) => Promise<unknown>,
  username: string,
  offset: number | undefined,
) {
  const batch = updates.parse(
    await call(
      "getUpdates",
      JSON.stringify({
        offset,
        timeout: 20,
        allowed_updates: ["message", "callback_query"],
      }),
    ),
  );
  for (const update of batch) {
    const reply = oldBotRedirect(update, username);
    if (reply) {
      try {
        await call("sendMessage", JSON.stringify(reply));
        if (update.callback_query)
          await call(
            "answerCallbackQuery",
            JSON.stringify({ callback_query_id: update.callback_query.id }),
          );
      } catch {
        // A missing response does not imply non-delivery. A new command is safe.
        console.error("Previous bot redirect outcome unknown");
      }
    }
    offset = update.update_id + 1;
  }
  return offset;
}
