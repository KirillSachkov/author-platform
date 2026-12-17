import { sellingOffer } from "./offer-sale.js";
import type { Part } from "../../../../../packages/contracts/commerce.js";

export type GrantOffer = {
  id: string;
  title: string;
  parts: Part[];
  selling: boolean;
};

export const grantOfferFields = `id,title,parts,${sellingOffer} AS selling`;

export function grantSummary({ parts, selling }: GrantOffer) {
  const contents = parts
    .map((p) =>
      p.kind === "club"
        ? p.title +
          (p.months === null ? " · бессрочно" : " · " + p.months + " мес.")
        : p.title,
    )
    .join(", ");
  return selling ? contents : "Продажи остановлены · " + contents;
}
