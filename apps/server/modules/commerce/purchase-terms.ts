import { createHash } from "node:crypto";
import {
  purchaseTerms,
  type Part,
} from "../../../../packages/contracts/commerce.js";

const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");
export interface Sale {
  title: string;
  amount: number;
  currency: "RUB";
  parts: Part[];
}
export function quotePurchase(
  offer: string,
  sale: Sale,
  edition: number | null,
  settings: unknown,
) {
  const terms = purchaseTerms.safeParse(settings);
  if (
    !edition ||
    !terms.success ||
    terms.data.baseAmount < sale.amount ||
    terms.data.materialsAmount + terms.data.supportAmount !== sale.amount
  )
    return;
  const snapshot = { ...terms.data, edition, digest: digest(terms.data.text) };
  // Name each field: DB rows and catalogue projections may order their keys differently.
  const parts = sale.parts.map((p) => [p.kind, p.id, p.title, p.days]);
  const token = digest(
    JSON.stringify([
      offer,
      sale.title,
      sale.amount,
      sale.currency,
      parts,
      snapshot,
    ]),
  );
  return { ...snapshot, token };
}
