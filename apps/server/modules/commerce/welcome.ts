import { membershipDate } from "../../../../packages/contracts/club-agreement.js";
import { communityStart } from "../../../../packages/contracts/community.js";
import {
  connectTelegramRoute,
  telegramBotUrl,
} from "../../../../packages/contracts/telegram.js";
import { maxButtons } from "../../../../packages/contracts/communications.js";
import {
  botMessage,
  rich,
} from "../../../../packages/contracts/telegram-format.js";
import type { Letter } from "../identity/index.js";

export interface ClubTermView {
  lifetime: boolean;
  expires: Date | null;
}
export interface ClubChat {
  id: string;
  title: string;
  /** A personal invitation for a person outside the chat. */
  invite?: string | undefined;
  /** The chat itself for its member. */
  open?: string | undefined;
  /** An application is with the bot already. */
  requested?: boolean | undefined;
}
export interface ClubChats {
  chats: ClubChat[];
  // Telegram answered about every chat.
  complete: boolean;
}
const termText = ({ lifetime, expires }: ClubTermView) =>
  lifetime
    ? "Доступ бессрочный."
    : expires
      ? `Доступ до ${membershipDate(expires.toISOString())}.`
      : "";
const site = (path: string) =>
  new URL(path, process.env.BANK_PUBLIC_ORIGIN ?? process.env.COMMERCE_ORIGIN)
    .href;
const platform = () => ({ label: "Открыть платформу", url: site("/") });
export const maxReminders = 7;
const howToJoin = [
  rich`Нажми кнопку ниже и отправь заявку. Я проверю доступ и сразу её одобрю.`,
  rich`Приглашение личное, другим не подойдёт. Действует 7 дней.`,
];

// The buttons that every message about the community shares.
function message(
  title: string,
  paragraphs: Parameters<typeof botMessage>[1],
  { chats }: ClubChats,
  extra: { label: string; url: string }[] = [],
) {
  const several = chats.length > 1;
  const joining = chats.flatMap(({ title, invite, open }) =>
    invite
      ? {
          label: several
            ? ("Вступить: " + title).slice(0, 60)
            : "Вступить в сообщество",
          url: invite,
        }
      : open
        ? {
            label: several
              ? ("Открыть: " + title).slice(0, 60)
              : "Открыть сообщество",
            url: open,
          }
        : [],
  );
  const common = [...extra, platform()];
  return botMessage(title, paragraphs, [
    ...joining.slice(0, maxButtons - common.length),
    ...common,
  ]);
}
const invited = ({ chats }: ClubChats) => chats.some((chat) => chat.invite);

export function clubWelcome(
  input: ClubChats & {
    renewed: boolean;
    term: ClubTermView;
    introduction?:
      { text?: string | undefined; video?: string | undefined } | undefined;
  },
) {
  const { renewed, term, introduction } = input;
  const paid = rich`${termText(term)}`;
  if (renewed) return message("Клуб оплачен", [paid], input);
  // The rest of the message must still fit into one Telegram message.
  const words = introduction?.text
    ?.slice(0, 3000)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trim();
  const video = introduction?.video;
  // The invitations and the platform come first when the buttons run out.
  const crowded = input.chats.length > maxButtons - 2;
  return message(
    "Добро пожаловать в клуб!",
    [
      paid,
      words && rich`<blockquote>${words}</blockquote>`,
      video && crowded && rich`Приветствие: ${video}`,
      ...(invited(input) ? howToJoin : []),
      !input.complete &&
        rich`Вступить в ${invited(input) ? "остальные чаты" : "сообщество"} можно на главной странице платформы.`,
    ],
    input,
    video && !crowded ? [{ label: "Посмотреть приветствие", url: video }] : [],
  );
}

/** The answer to the link of a letter. */
export function communityAnswer(input: ClubChats | "unlinked" | "no-club") {
  const connect = {
    label: "Подключить Telegram",
    url: site(connectTelegramRoute),
  };
  // Signing in through Telegram would make another cabinet, without the purchase.
  if (input === "unlinked")
    return botMessage(
      "Этот Telegram ещё не подключён к кабинету",
      [
        rich`Войди на сайт по почте, на которую пришло письмо, и подключи Telegram. После этого я пришлю приглашение в сообщество.`,
      ],
      [connect],
    );
  // The club has ended, or it was bought in another cabinet of this person.
  if (input === "no-club")
    return botMessage(
      "У кабинета с этим Telegram сейчас нет доступа в сообщество клуба",
      [
        rich`Если покупал по почте, войди на сайт по ней и подключи Telegram.`,
        rich`Срок и продление – на странице клуба.`,
      ],
      [connect, { label: "Открыть страницу клуба", url: site("/club") }],
    );
  if (invited(input))
    return message("Приглашение в сообщество клуба", howToJoin, input);
  if (input.complete && input.chats.some((chat) => chat.open))
    return message("Ты уже в сообществе клуба", [], input);
  if (input.chats.some((chat) => chat.requested))
    return message(
      "Заявка уже у меня",
      [rich`Проверяю доступ и сразу её одобрю.`],
      input,
    );
  return message(
    "Пока не получилось подготовить приглашение",
    [
      rich`Попробуй ещё раз через минуту или вступи на главной странице платформы.`,
    ],
    input,
  );
}

export function communityReminder(input: ClubChats) {
  return message(
    "Не забудь вступить в сообщество клуба",
    [rich`Там вопросы, разборы и анонсы.`, ...howToJoin],
    input,
  );
}

const joinByLetter = (main = false): Letter["parts"] => [
  "Чтобы вступить в сообщество клуба:",
  {
    steps: [
      {
        text: "Войди по почте, на которую пришло это письмо, и подключи Telegram.",
        link: { label: "Подключить Telegram", url: site(connectTelegramRoute) },
        main,
      },
      {
        text: "Бот пришлёт личное приглашение и сразу одобрит заявку.",
        link: { label: "Открыть бота", url: telegramBotUrl(communityStart) },
      },
    ],
  },
];

export function clubLetter(input: {
  order: string;
  renewed: boolean;
  term: ClubTermView;
  // The club has a community, and the bot knows how to write to this buyer.
  community: boolean;
  linked: boolean;
}): Letter {
  const { order, renewed, term, community, linked } = input;
  const joining: Letter["parts"] =
    renewed || !community
      ? []
      : linked
        ? [
            "Приглашение в сообщество клуба бот присылает в Telegram.",
            {
              links: [
                { label: "Открыть бота", url: telegramBotUrl(communityStart) },
              ],
            },
          ]
        : joinByLetter();
  return {
    subject: renewed ? "Клуб оплачен" : "Добро пожаловать в клуб",
    parts: [
      [
        "Оплата прошла",
        renewed ? ". " : ", все материалы уже открыты. ",
        termText(term),
      ]
        .join("")
        .trim(),
      { button: platform() },
      ...joining,
      {
        links: [
          ...(term.lifetime
            ? []
            : [{ label: "Срок и автопродление", url: site("/club") }]),
          { label: "Заказ", url: site("/orders/" + order) },
        ],
      },
    ],
  };
}

/** With Telegram linked the letter goes only when the bot has been refused. */
export function reminderLetter(linked: boolean): Letter {
  return {
    subject: "Не забудь вступить в сообщество клуба",
    parts: [
      "Клуб открыт, а в сообществе тебя ещё нет. Там вопросы, разборы и анонсы.",
      ...(linked
        ? [
            "Бот не смог написать тебе в Telegram. Открой его и нажми «Запустить», приглашение придёт сразу.",
            {
              button: {
                label: "Открыть бота",
                url: telegramBotUrl(communityStart),
              },
            },
          ]
        : joinByLetter(true)),
      { links: [platform()] },
      {
        note: `Это письмо приходит раз в день, пока ты не вступишь, но не больше ${maxReminders} раз.`,
      },
    ],
  };
}
