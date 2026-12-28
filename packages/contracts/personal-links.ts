import { z } from "zod";
import {
  linkState,
  offerInput,
  purchaseTerms,
  regularPart,
  tariffCommand,
} from "./commerce.js";
import { contactId } from "./funnels.js";
import { normalizedEmail } from "./identity.js";

const { id, months, recurring, discount, amount } = tariffCommand.shape;
const instant = z.iso.datetime({ offset: true });
const clubProduct = z.strictObject({
  kind: z.literal("club"),
  months: months.describe("Срок в месяцах, null – бессрочно"),
  recurring: recurring.describe("Автопродление. Для бессрочного участия false"),
  discount: discount.describe(
    "amount действует на первые periods платежей, затем regularAmount. Без поля – на все",
  ),
});
const { url, label, summary, ...amounts } = purchaseTerms.omit({
  text: true,
}).shape;
/** The latest edition of an ordinary offer gives the text. The amounts are always the author's:
 *  the platform never divides a price. */
const termsOfOffer = z.strictObject({
  offer: z
    .uuid()
    .toLowerCase()
    .describe(
      "Обычное предложение, чей текст взять: id из offers или courseSales, где есть и остановленные",
    ),
  ...amounts,
});
const coursesProduct = z.strictObject({
  kind: z.literal("courses"),
  /** Without it the courses name the sale. */
  title: offerInput.shape.title.optional(),
  parts: z
    .array(
      regularPart.extend({
        id: z
          .uuid()
          .toLowerCase()
          .describe(
            "Курс – id из programme.published. Группа – id части community из offers или personalLinks. Нет там – спроси автора",
          ),
        days: regularPart.shape.days
          .optional()
          .describe(
            "Доступ в днях, null – навсегда. Обязателен, если курсов несколько",
          ),
      }),
    )
    .max(50)
    .refine((parts) => parts.some((p) => p.kind === "course")),
  /** Optional only for the refusal to name what is missing. */
  terms: z
    .union([purchaseTerms, termsOfOffer])
    .optional()
    .describe(
      "Условия покупки: целиком или offer с суммами. baseAmount – цена до скидки. materialsAmount и supportAmount вместе равны amount, их называет автор: сам цену не дели",
    ),
});
export type CoursesProduct = z.infer<typeof coursesProduct>;
export const linkProduct = z.discriminatedUnion("kind", [
  clubProduct,
  coursesProduct,
]);
const shownTerms = z.strictObject({ url, label, summary, ...amounts });
/** What a created link sells. The full text of the terms is on the page of the link. */
const soldProduct = z.discriminatedUnion("kind", [
  clubProduct,
  z.strictObject({
    kind: z.literal("courses"),
    parts: z.array(regularPart).min(1),
    terms: shownTerms,
  }),
]);

/** The confirmed email of a cabinet, or Telegram by its number or @name. */
const recipient = z.union([
  z.strictObject({ email: normalizedEmail }),
  z.strictObject({
    telegram: contactId.or(z.string().regex(/^@[A-Za-z]\w{3,31}$/)),
  }),
]);

export const personalLinkCommand = z.strictObject({
  id: id.describe("Номер команды. Повтор с ним вернёт ту же ссылку"),
  product: linkProduct,
  amount: amount.describe("Цена в копейках"),
  limit: z
    .int()
    .positive()
    .max(2147483647)
    .nullable()
    .default(1)
    .describe("Сколько человек могут купить, null – без ограничения"),
  expiresAt: instant.optional().describe("Когда ссылка закроется"),
  recipient: recipient
    .optional()
    .describe(
      "Кто один может купить: подтверждённая почта кабинета или Telegram – номер либо @имя из тех, кого знает бот. Без поля – любой, у кого есть адрес",
    ),
  note: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .optional()
    .describe("Заметка, её видит только автор"),
});
export type PersonalLinkCommand = z.infer<typeof personalLinkCommand>;
export const disableLink = z.strictObject({ link: z.uuid().toLowerCase() });

export const personalLink = z.strictObject({
  id: z.uuid(),
  request: z.uuid(),
  url: z.url(),
  title: z.string(),
  product: soldProduct,
  amount,
  currency: z.literal("RUB"),
  note: z.string().nullable(),
  recipient: z
    .union([
      z.strictObject({ email: z.email() }),
      /** The name is the one the author has entered. */
      z.strictObject({
        telegram: contactId,
        username: z.string().nullable(),
      }),
    ])
    .nullable(),
  limit: z.int().positive().nullable(),
  expiresAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  disabledAt: z.iso.datetime().nullable(),
  /** busy: every free place waits for the outcome of a payment. */
  state: linkState,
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

/** What a link for a course is made of: the groups of the installation and the ordinary offers
 *  whose terms can be taken, those with a stopped sale included. For the author alone. */
export const linkSources = z.strictObject({
  groups: z.array(z.strictObject({ id: z.uuid(), title: z.string() })),
  offers: z.array(
    z.strictObject({
      id: z.uuid(),
      title: z.string(),
      amount,
      parts: z.array(regularPart).min(1),
      /** The latest edition, without its full text. */
      terms: shownTerms,
    }),
  ),
});
export type LinkSources = z.infer<typeof linkSources>;

export const personalLinksPath = "/api/v1/commerce/personal-links";
