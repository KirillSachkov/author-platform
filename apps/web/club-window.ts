import type { z } from "zod";
import type { communityView } from "../../packages/contracts/community.js";
import { connectTelegramRoute } from "../../packages/contracts/telegram.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

type Community = z.infer<typeof communityView>;
// Stands on the pages where the browser may ask for the window.
export const clubWindowMark = "<template data-club-window></template>";
export const clubWindowPath = "/api/v1/community/club/window";

/** The step a member still has before the community. Null: there is none. Undefined: Telegram is silent. */
export function clubWindow({ linked, rows }: Community) {
  const outside = rows.find((row) => row.state === "outside");
  if (linked && !outside)
    return rows.some((row) => row.state === "unavailable") ? undefined : null;
  if (!rows.length) return null;
  const why = "Там вопросы, разборы и анонсы.";
  const [text, action] = outside
    ? [
        "Отправь заявку – бот сразу её одобрит.",
        `<button class="btn btn-acc" type="button" data-window-join="${h(outside.id)}">Вступить</button>`,
      ]
    : [
        "Подключи Telegram – бот пришлёт приглашение и сразу одобрит заявку.",
        `<a class="btn tgbtn" href="${connectTelegramRoute}">${icon("tg", 18)}Подключить Telegram</a>`,
      ];
  return `<dialog class="club-window" tabindex="-1" aria-labelledby="club-window-title" aria-describedby="club-window-text"><span class="club-window-mark">${icon("chat", 24)}</span><h2 id="club-window-title">Вступи в сообщество клуба</h2><p id="club-window-text">${why} ${text}</p>${action}<button class="btn btn-line" type="button" data-window-later>Позже</button><p class="ferr" role="status"></p></dialog>`;
}
