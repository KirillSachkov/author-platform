import type { Cabinet } from "../../packages/contracts/cabinet.js";
import { buyerSupportLink } from "./buyer-support.js";
import { cabinetPage, wordmark } from "./cabinet-shell.js";
import { communityLinks, failed, renewal } from "./home-page.js";
import type { HomeData } from "./home-data.js";
import { type BotFile, fileCard, receivedCard } from "./knowledge-page.js";

// The only page of a signed-in reader without a subscription or a course: what the bot
// has given, what was bought apart from the site, and the way to the subscription.
export function readerPage(
  data: Pick<
    HomeData,
    "cards" | "community" | "payment" | "clubOrder" | "purchased"
  > & {
    cabinet: Cabinet;
    files: BotFile[] | null;
  },
) {
  const { cabinet, cards, files } = data;
  const items = [
    ...(files ?? []).map(fileCard),
    ...(cards ?? [])
      .filter((card) => card.received.length)
      .map((card) => receivedCard(card, { bookmark: false })),
  ];
  const errors = cards && files ? "" : failed("Не удалось загрузить материалы");
  const list = items.length
    ? `<div class="kc-grid">${items.join("")}</div>`
    : errors
      ? ""
      : '<p class="empty">Здесь появятся материалы из бота.</p>';
  // A club purchase already begun comes first, and the club is not offered beside it.
  const club = data.clubOrder
    ? ""
    : renewal(cabinet) ||
      '<a class="lapse" href="/club"><b>Курсы, эфиры и все материалы – по подписке</b><span class="btn sm btn-acc">О подписке</span></a>';
  return cabinetPage({
    title: "Твои материалы",
    cabinet,
    screen: "solo",
    body: `<div class="lwrap"><div class="lpad alone reader-home" data-reader-home><div class="reader-top">${wordmark}<button type="button" class="link" data-sign-out>Выйти</button></div>${data.payment ?? ""}<h1 class="h1">Твои материалы</h1>${list}${errors}${club}${communityLinks(data.community)}${data.purchased ? '<a class="link" href="/orders">Мои покупки</a>' : ""}<p class="fine">Не видишь прежний доступ? Выйди и войди так же, как раньше: через Telegram или по почте. ${buyerSupportLink()}</p></div></div>`,
    scripts: ["/reader.js"],
  });
}
