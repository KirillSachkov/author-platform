import { membershipDate } from "../../../../packages/contracts/club-agreement.js";
import { telegramLink } from "../../../../packages/contracts/telegram-format.js";

export interface ClubTermView {
  lifetime: boolean;
  expires: Date | null;
}
export interface ClubChat {
  title: string;
  kind: "channel" | "group";
  invite?: string | undefined;
}
const termText = ({ lifetime, expires }: ClubTermView) =>
  lifetime
    ? "Доступ бессрочный."
    : expires
      ? `Доступ до ${membershipDate(expires.toISOString())}.`
      : "";
const origin = () =>
  process.env.BANK_PUBLIC_ORIGIN ?? process.env.COMMERCE_ORIGIN;

// The message carries only what is still to be done: a chat already joined is not offered again.
export function clubWelcome(input: {
  renewed: boolean;
  term: ClubTermView;
  chats: ClubChat[];
  // Telegram answered about every chat.
  complete: boolean;
  introduction?:
    { text?: string | undefined; video?: string | undefined } | undefined;
}) {
  const { renewed, term, introduction } = input;
  const invited = input.chats.filter((chat) => chat.invite);
  const buttons = invited.slice(0, 7).map((chat) => ({
    label:
      invited.length === 1
        ? "Вступить в сообщество"
        : ("Вступить: " + chat.title).slice(0, 60),
    url: chat.invite!,
  }));
  const site = origin();
  const home = site ? new URL("/", site).href : undefined;
  const secure = home && telegramLink(home);
  if (secure) buttons.push({ label: "Открыть платформу", url: home });
  const text = [
    `${renewed ? "Клуб оплачен." : "Ты в клубе."} ${termText(term)}`,
    ...(renewed
      ? []
      : [
          // The rest of the message must still fit into one Telegram message.
          introduction?.text?.slice(0, 3000).replace(/[\uD800-\uDBFF]$/, ""),
          introduction?.video && "Приветствие: " + introduction.video,
        ]),
    invited.length
      ? "Нажми «Вступить» и отправь заявку. Я проверю доступ и сразу её одобрю. Приглашение личное, другим не подойдёт."
      : "",
    input.complete
      ? ""
      : `Вступить в ${invited.length ? "остальные чаты" : "сообщество"} можно на главной странице платформы.`,
    home && !secure ? "Платформа: " + home : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  return { text, buttons };
}

export function clubLetter(
  order: string,
  renewed: boolean,
  term: ClubTermView,
) {
  const site = origin();
  const link = (path: string) => new URL(path, site).href;
  return {
    subject: renewed ? "Клуб оплачен" : "Ты в клубе",
    text: [
      `Оплата прошла. ${termText(term)}`,
      renewed
        ? "Открыть платформу: " + link("/")
        : "С чего начать и как вступить в сообщество: " +
          link("/orders/" + order),
      ...(term.lifetime ? [] : ["Срок и автопродление: " + link("/club")]),
    ].join("\n\n"),
  };
}
