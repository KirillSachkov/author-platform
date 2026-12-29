import type { z } from "zod";
import {
  type ClubMonths,
  isDiscount,
  termsMismatch,
} from "../../packages/contracts/commerce.js";
import type { personalLinkCommand } from "../../packages/contracts/personal-links.js";

type Command = z.input<typeof personalLinkCommand>;
type Part = Extract<Command["product"], { kind: "courses" }>["parts"][number];
class Mistake extends Error {}
const mismatches = {
  shares: "Сопровождение не может стоить больше всей покупки.",
  base: "Цена до скидки не может быть ниже цены по ссылке.",
};

/** The chosen values of a field: a file cannot be among them. */
export const chosen = (fields: FormData, name: string) =>
  fields.getAll(name).filter((value) => typeof value === "string");

/** The number the bot knows, or @name. A pasted link to the person names them too. */
function telegram(typed: string) {
  const name = typed.replace(/^(?:https?:\/\/)?t\.me\//i, "");
  return /^(?:@|\d)/.test(name) ? name : "@" + name;
}

/** The command for the filled form, or what to correct in it. Hidden fields are disabled and
 *  so absent here. The number comes from outside: a repeat of the same form keeps it. */
export function linkCommand(
  id: string,
  fields: FormData,
): Command | { error: string } {
  const text = (name: string) => chosen(fields, name)[0]?.trim() ?? "";
  const money = (name: string) => Math.round(Number(text(name)) * 100);
  const amount = money("price");

  function club(): Command["product"] {
    const months = text("months");
    const product = {
      kind: "club" as const,
      months: months === "lifetime" ? null : (Number(months) as ClubMonths),
      recurring: text("payment") === "auto",
    };
    if (!product.recurring || text("span") !== "first") return product;
    const discount = {
      regularAmount: money("regular"),
      periods: Number(text("periods")),
    };
    if (!isDiscount(amount, discount))
      throw new Mistake("Обычная цена должна быть выше цены по ссылке.");
    return { ...product, discount };
  }
  function courses(): Command["product"] {
    const parts = chosen(fields, "part").map((value): Part => {
      const [kind, part] = value.split(":") as [Part["kind"], string];
      return {
        kind,
        id: part,
        title: text("title-" + part),
        days:
          text("access-" + part) === "days"
            ? Number(text("days-" + part))
            : null,
      };
    });
    if (!parts.some((p) => p.kind === "course"))
      throw new Mistake("Выбери хотя бы один курс.");
    const supportAmount = money("support");
    const amounts = {
      baseAmount: money("base") || amount,
      // The rest of the price.
      materialsAmount: amount - supportAmount,
      supportAmount,
    };
    const mismatch = termsMismatch(amount, amounts);
    if (mismatch) throw new Mistake(mismatches[mismatch]);
    const title = text("title");
    return {
      kind: "courses",
      ...(title ? { title } : {}),
      parts,
      terms:
        text("source") === "own"
          ? {
              url: text("url"),
              label: text("label"),
              summary: text("summary"),
              text: text("text"),
              ...amounts,
            }
          : { offer: text("source"), ...amounts },
    };
  }
  try {
    const limit = text("limit");
    const recipient = text("recipient");
    const note = text("note");
    return {
      id,
      product: text("product") === "club" ? club() : courses(),
      amount,
      limit:
        limit === "any"
          ? null
          : limit === "several"
            ? Number(text("count"))
            : 1,
      ...(recipient === "email" ? { recipient: { email: text("email") } } : {}),
      ...(recipient === "telegram"
        ? { recipient: { telegram: telegram(text("telegram")) } }
        : {}),
      ...(text("expiry") === "until"
        ? { expiresAt: new Date(text("until")).toISOString() }
        : {}),
      ...(note ? { note } : {}),
    };
  } catch (error) {
    if (error instanceof Mistake) return { error: error.message };
    throw error;
  }
}
