import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { botCommands, startNotice } from "../../packages/contracts/funnels.js";

const description = z.object({ description: z.string() });

const menu = botCommands.map(({ command, description }) => ({
  command,
  description,
}));

/** Keep the commands Telegram offers next to the message field. */
export async function publishCommands(
  call: (method: string, body: string) => Promise<unknown>,
) {
  try {
    const shown = await call("getMyCommands", "{}");
    if (isDeepStrictEqual(shown, menu)) return;
    await call("setMyCommands", JSON.stringify({ commands: menu }));
  } catch {
    // The commands work without the menu.
    console.error("Telegram command menu unavailable");
  }
}

/** Keep the text Telegram shows above the start button of an empty chat.
    Returns the Unix second since which this process knows it is shown. Older
    starts waiting in the queue stay plain requests, also after a restart. */
export async function publishNotice(
  call: (method: string, body: string) => Promise<unknown>,
  since?: number,
) {
  try {
    const shown = description.parse(await call("getMyDescription", "{}"));
    if (shown.description === startNotice.text && since !== undefined)
      return since;
    if (shown.description !== startNotice.text) {
      since = undefined;
      await call(
        "setMyDescription",
        JSON.stringify({ description: startNotice.text }),
      );
    }
    return Math.floor(Date.now() / 1000);
  } catch {
    // Without the notice a start only requests the material.
    console.error("Telegram start notice unavailable");
    return since;
  }
}
