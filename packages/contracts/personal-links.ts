import { z } from "zod";
import { linkStatus, tariffCommand } from "./commerce.js";

const { id, months, recurring, discount, amount } = tariffCommand.shape;
const instant = z.iso.datetime({ offset: true });
const clubProduct = z.strictObject({
  kind: z.literal("club"),
  months,
  recurring,
  discount,
});
export const linkProduct = z.discriminatedUnion("kind", [clubProduct]);

export const personalLinkCommand = z.strictObject({
  /** The number of the command. A repeat with it returns the same link. */
  id,
  product: linkProduct,
  amount,
  /** How many people may buy. null sells without a limit. */
  limit: z.int().positive().max(2147483647).nullable().default(1),
  expiresAt: instant.optional(),
  /** For the author alone. */
  note: z.string().trim().min(1).max(1000).optional(),
});
export type PersonalLinkCommand = z.infer<typeof personalLinkCommand>;
export const disableLink = z.strictObject({ link: z.uuid().toLowerCase() });

export const personalLink = z.strictObject({
  id: z.uuid(),
  request: z.uuid(),
  url: z.url(),
  title: z.string(),
  product: linkProduct,
  amount,
  currency: z.literal("RUB"),
  note: z.string().nullable(),
  limit: z.int().positive().nullable(),
  expiresAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  disabledAt: z.iso.datetime().nullable(),
  /** busy: every free place waits for the outcome of a payment. */
  state: linkStatus.shape.state,
  purchases: z.int().nonnegative(),
  buyers: z.array(
    z.strictObject({
      account: z.string(),
      order: z.uuid(),
      email: z.string().nullable(),
      telegram: z.string().nullable(),
      paidAt: z.iso.datetime(),
      refunded: z.boolean(),
    }),
  ),
});
export type PersonalLink = z.infer<typeof personalLink>;
export const personalLinks = z.strictObject({ links: z.array(personalLink) });

export const personalLinksPath = "/api/v1/commerce/personal-links";
