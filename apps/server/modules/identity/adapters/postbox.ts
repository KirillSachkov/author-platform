import { z } from "zod";

// A stand writes to one confirmed address. The working site has to name "any"
// itself, so a forgotten setting can never send letters to real people.
export const postboxRecipient = z.union([z.email(), z.literal("any")]);

export const receives = (
  recipient: z.infer<typeof postboxRecipient>,
  email: string,
) => recipient === "any" || recipient.toLowerCase() === email.toLowerCase();
