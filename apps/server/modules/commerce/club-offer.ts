import type { z } from "zod";
import { clubId } from "../../../../packages/contracts/club-id.js";
import type { tariffCommand } from "../../../../packages/contracts/commerce.js";
import { clubCommunityParts } from "../community/index.js";

type Plan = Pick<
  z.infer<typeof tariffCommand>,
  "months" | "recurring" | "discount"
>;
/** What a sale of the club consists of, before `offerInput` checks it. */
export function clubOfferInput(
  { months, recurring, discount }: Plan,
  amount: number,
  names?: { title: string; membership: string },
) {
  return {
    title:
      names?.title ??
      (months === null
        ? "Бессрочное членство в клубе"
        : months === 1
          ? "Клуб на месяц"
          : `Клуб на ${months} ${months < 5 ? "месяца" : "месяцев"}`),
    amount,
    parts: [
      {
        kind: "club",
        id: clubId,
        title: names?.membership ?? "Членство в клубе",
        days: null,
        months,
        recurring,
        discount,
      },
      ...clubCommunityParts(),
    ],
  };
}
