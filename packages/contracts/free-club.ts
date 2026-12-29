import { z } from "zod";

// What a cabinet without the lifetime club has to know before it pays for the club.
// "place": the list already gives this person the club for free. "ask": the cabinet has no
// Telegram, or Telegram did not answer, so nobody has compared it with the list.
export const freeClub = z.object({
  state: z.enum(["place", "ask"]),
  linked: z.boolean(),
  // A renewal or an unfinished payment of this cabinet holds the place back.
  waits: z.boolean(),
  bot: z.url({ protocol: /^https$/ }),
});
export type FreeClub = z.infer<typeof freeClub>;
