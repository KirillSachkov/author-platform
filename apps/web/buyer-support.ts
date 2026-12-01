import { z } from "zod";
import { row } from "./course-cards.js";
import { escapeHtml } from "./html.js";

const supportUrl = z.url({ protocol: /^https$/ });

function supportAddress() {
  const parsed = supportUrl.safeParse(process.env.BUYER_SUPPORT_URL);
  return parsed.success ? parsed.data : "";
}
export function buyerSupportLink(cls = "link", label = "Написать в поддержку") {
  const address = supportAddress();
  return address
    ? `<a class="${cls}" href="${escapeHtml(address)}">${label}</a>`
    : "";
}
export function buyerSupportRow() {
  const address = supportAddress();
  return address
    ? row({ title: "Написать в поддержку", route: address, external: true })
    : "";
}
