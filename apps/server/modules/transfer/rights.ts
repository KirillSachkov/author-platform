import {
  sourceRights,
  type Entitlement,
} from "../../../../packages/contracts/transfer.js";
import type { Buyer, Exception } from "./directory.js";

// Match a purchase to its own settled payment, independently of other
// grounds the same buyer may have for the same course.
export function reconcileRights(input: unknown, buyers: Buyer[]) {
  const { cutover, original, rights, payments, subscriptions } =
    sourceRights.parse(input);
  const eligible = new Set(buyers.map((b) => b.source));
  const invoices = new Map(payments.map((p) => [p.id, p]));
  const matched = new Set<string>();
  const members = new Set<string>();
  const active: Entitlement[] = [];
  const pending = new Set(subscriptions);
  const review: Exception[] = subscriptions.map((source) => ({
    source,
    reason: "source-subscription",
  }));
  for (const item of rights) {
    const { account, startsAt, expiresAt, revokedAt, payment } = item;
    const valid =
      startsAt <= cutover &&
      (!expiresAt || cutover < expiresAt) &&
      (!revokedAt || cutover < revokedAt);
    if (!eligible.has(account)) {
      review.push({ source: item.id, reason: "orphan-right" });
      continue;
    }
    if (payment) {
      const charge = invoices.get(payment);
      if (charge?.account === account) matched.add(payment);
      if (charge?.account !== account || (valid && charge.state !== "paid")) {
        review.push({ source: item.id, reason: "payment-mismatch" });
        continue;
      }
    }
    if (!valid || pending.has(account)) continue;
    active.push(item);
    if (item.kind === "course" && item.target === original)
      members.add(account);
  }
  for (const invoice of payments) {
    if (!matched.has(invoice.id) && invoice.state === "paid")
      review.push({ source: invoice.id, reason: "missing-right" });
  }
  return { members: [...members], active, review };
}
