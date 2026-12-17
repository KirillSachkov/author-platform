import { z } from "zod";
import { normalizedEmail } from "./identity.js";

// A fiscal destination never authenticates the payer. Normalize a formatted
// international number before handing the cashier its +digits representation.
const receiptPhone = z
  .string()
  .trim()
  .max(40)
  .regex(/^\+[0-9 ()-]+$/)
  .transform((value) => value.replace(/[ ()-]/g, ""))
  .pipe(z.string().regex(/^\+[1-9]\d{7,14}$/));

export const receiptContact = z.union([normalizedEmail, receiptPhone]);
