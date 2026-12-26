import { z } from "zod";
import { startNotice } from "../../packages/contracts/funnels.js";

const description = z.object({ description: z.string() });

/** Keep the text Telegram shows above the start button of an empty chat.
    Returns the Unix second after which a first start happened under it. */
export async function publishNotice(
  call: (method: string, body: string) => Promise<unknown>,
) {
  try {
    const shown = description.parse(await call("getMyDescription", "{}"));
    if (shown.description === startNotice.text) return 0;
    await call(
      "setMyDescription",
      JSON.stringify({ description: startNotice.text }),
    );
    return Math.floor(Date.now() / 1000);
  } catch {
    // Without the notice a start only requests the material.
    console.error("Telegram start notice unavailable");
    return;
  }
}
