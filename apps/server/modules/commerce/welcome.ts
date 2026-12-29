import { membershipDate } from "../../../../packages/contracts/club-agreement.js";
import { communityStart } from "../../../../packages/contracts/community.js";
import {
  connectTelegramRoute,
  telegramBotUrl,
} from "../../../../packages/contracts/telegram.js";
import { telegramLink } from "../../../../packages/contracts/telegram-format.js";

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
export const maxReminders = 7;
const howToJoin =
  "Нажми кнопку ниже и отправь заявку. Я проверю доступ и сразу её одобрю. Приглашение личное, другим не подойдёт. Действует 7 дней.";

// The buttons and the closing lines that every message about the community shares.
function message(paragraphs: (string | undefined)[], { chats }: ClubChats) {
  const several = chats.length > 1;
  const buttons = chats.flatMap(({ title, invite, open }) =>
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
  buttons.splice(7);
  const home = site("/");
  // Telegram refuses a button with a local address.
  const secure = telegramLink(home);
  if (secure) buttons.push({ label: "Открыть платформу", url: home });
  return {
    text: [...paragraphs, secure ? "" : "Платформа: " + home]
      .filter(Boolean)
      .join("\n\n"),
    buttons,
  };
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
  if (renewed) return message([`Клуб оплачен. ${termText(term)}`], input);
  return message(
    [
      `Добро пожаловать в клуб! ${termText(term)}`,
      // The rest of the message must still fit into one Telegram message.
      introduction?.text?.slice(0, 3000).replace(/[\uD800-\uDBFF]$/, ""),
      introduction?.video && "Приветствие: " + introduction.video,
      invited(input) ? howToJoin : "",
      input.complete
        ? ""
        : `Вступить в ${invited(input) ? "остальные чаты" : "сообщество"} можно на главной странице платформы.`,
    ],
    input,
  );
}

// Telegram refuses a button with a local address.
function steps(text: string, links: { label: string; url: string }[]) {
  const secure = links.every(({ url }) => telegramLink(url));
  return {
    text: [text, ...(secure ? [] : links.map(({ url }) => url))].join("\n\n"),
    buttons: secure ? links : [],
  };
}
/** The answer to the link of a letter. */
export function communityAnswer(input: ClubChats | "unlinked" | "no-club") {
  const connect = {
    label: "Подключить Telegram",
    url: site(connectTelegramRoute),
  };
  // Signing in through Telegram would make another cabinet, without the purchase.
  if (input === "unlinked")
    return steps(
      "Этот Telegram ещё не подключён к кабинету. Войди на сайт по почте, на которую пришло письмо, и подключи Telegram: после этого я пришлю приглашение в сообщество.",
      [connect],
    );
  // The club has ended, or it was bought in another cabinet of this person.
  if (input === "no-club")
    return steps(
      "У кабинета с этим Telegram сейчас нет доступа в сообщество клуба. Если покупал по почте, войди на сайт по ней и подключи Telegram. Срок и продление – на странице клуба.",
      [connect, { label: "Открыть страницу клуба", url: site("/club") }],
    );
  return message(
    [
      invited(input)
        ? "Приглашение в сообщество клуба. " + howToJoin
        : input.complete && input.chats.some((chat) => chat.open)
          ? "Ты уже в сообществе клуба."
          : input.chats.some((chat) => chat.requested)
            ? "Заявка уже у меня: проверяю доступ и сразу её одобрю."
            : "Пока не получилось подготовить приглашение. Попробуй ещё раз через минуту или вступи на главной странице платформы.",
    ],
    input,
  );
}

export function communityReminder(input: ClubChats) {
  return message(
    [
      "Не забудь вступить в сообщество клуба: там вопросы, разборы и анонсы.",
      howToJoin,
    ],
    input,
  );
}

const joinByLetter = () =>
  [
    "Вступи в сообщество клуба:",
    "1. Войди по почте, на которую пришло это письмо, и подключи Telegram: " +
      site(connectTelegramRoute),
    "2. Бот пришлёт личное приглашение и сразу одобрит заявку. Открыть бота: " +
      telegramBotUrl(communityStart),
  ].join("\n");

export function clubLetter(input: {
  order: string;
  renewed: boolean;
  term: ClubTermView;
  // The club has a community, and the bot knows how to write to this buyer.
  community: boolean;
  linked: boolean;
}) {
  const { order, renewed, term, community, linked } = input;
  return {
    subject: renewed ? "Клуб оплачен" : "Добро пожаловать в клуб",
    text: [
      renewed
        ? `Оплата прошла. ${termText(term)}`
        : `Добро пожаловать в клуб! Оплата прошла, все материалы уже открыты. ${termText(term)}`,
      "Открыть платформу: " + site("/"),
      renewed || !community
        ? ""
        : linked
          ? "Приглашение в сообщество клуба бот присылает в Telegram: " +
            telegramBotUrl(communityStart)
          : joinByLetter(),
      ...(term.lifetime ? [] : ["Срок и автопродление: " + site("/club")]),
      "Заказ: " + site("/orders/" + order),
    ]
      .filter(Boolean)
      .join("\n\n"),
  };
}

/** With Telegram linked the letter goes only when the bot has been refused. */
export function reminderLetter(linked: boolean) {
  return {
    subject: "Не забудь вступить в сообщество клуба",
    text: [
      "Клуб открыт, а в сообществе тебя ещё нет. Там вопросы, разборы и анонсы.",
      linked
        ? "Бот не смог написать тебе в Telegram. Открой его и нажми «Запустить», приглашение придёт сразу: " +
          telegramBotUrl(communityStart)
        : joinByLetter(),
      "Открыть платформу: " + site("/"),
      `Это письмо приходит раз в день, пока ты не вступишь, но не больше ${maxReminders} раз.`,
    ].join("\n\n"),
  };
}
