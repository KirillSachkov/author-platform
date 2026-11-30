import { z } from "zod";
import { escapeHtml } from "./html.js";

const supportUrl = z.url({ protocol: /^https$/ });

export function buyerSupportLink() {
  const parsed = supportUrl.safeParse(process.env.BUYER_SUPPORT_URL);
  return parsed.success
    ? `<a href="${escapeHtml(parsed.data)}">Написать в поддержку</a>`
    : "";
}
