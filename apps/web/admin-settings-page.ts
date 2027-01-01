import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import {
  profilesPath,
  profilesView,
} from "../../packages/contracts/author-connections.js";
import {
  adminHead,
  adminRow,
  adminShell,
  adminTitle,
  rowLink,
  sendAdmin,
  sendClosed,
  type AdminRow,
} from "./admin-shell.js";
import { readAuthor } from "./admin-page.js";
import { readOffers } from "./admin-sales-page.js";
import {
  authorClub,
  authorLive,
  authorNews,
  contentRoute,
} from "./author-routes.js";
import { readAuthorAccess } from "./auth-proxy.js";
import { escapeHtml as h } from "./html.js";
import { noticeSettings } from "./student-panel.js";

export const settingsRoute = "/author/settings";
const connected = '<span class="badge ok">Подключено</span>';
const open = rowLink("Открыть");
const group = (title: string, rows: AdminRow[], id = "") =>
  rows.length
    ? `<section${id ? ` id="${id}"` : ""}>${adminTitle(title)}<div class="rows">${rows.map(adminRow).join("")}</div></section>`
    : "";

async function delegated(cookie: string) {
  const reply = await fetch(new URL(profilesPath, process.env.API_URL), {
    headers: { cookie },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!reply.ok) return false;
  const data = profilesView.parse(await reply.json());
  return data.localConnected || data.profiles.length > 0;
}

export async function serveSettings(req: IncomingMessage, res: ServerResponse) {
  const access = await readAuthorAccess(req.headers.cookie);
  if (access !== 200) {
    sendClosed(res, access);
    return;
  }
  const cookie = req.headers.cookie ?? "";
  const [author, offers, clients] = await Promise.all([
    readAuthor(cookie).catch(() => null),
    readOffers(cookie).catch(() => null),
    delegated(cookie).catch(() => false),
  ]);
  const terms = z
    .url({ protocol: /^https$/ })
    .safeParse(process.env.BUYER_OFFER_TERMS_URL);
  const payments = offers?.methods ?? [];
  const themes = [
    ["system", "Как в системе"],
    ["light", "Светлая"],
    ["dark", "Тёмная"],
  ] as const;
  sendAdmin(
    res,
    200,
    adminShell({
      title: "Система",
      active: "settings",
      narrow: true,
      scripts: ["/support.js"],
      body: `${adminHead("Система", '<a class="link" href="/">Открыть сайт</a>')}
${group("Состояние", [
  {
    icon: "chart",
    title: "Диагностика",
    sub: "Сервисы, резервные копии и оповещения",
    route: "/author/diagnostics",
    aside: open,
  },
  {
    icon: "chart",
    title: "История событий",
    sub: "Оплаты, выдачи, доставки и посещения",
    route: "/author/events",
    aside: open,
  },
  {
    icon: "path",
    title: "От источника до покупки",
    sub: "Источники, заказы и повторные оплаты",
    route: "/author/events/report",
    aside: open,
  },
])}
${group("Оплата", [
  {
    icon: "card",
    title: "Платёжный сервис",
    sub: payments.length
      ? payments
          .map((m) =>
            m === "prodamus"
              ? "Иностранные карты · Prodamus"
              : m === "tbank"
                ? "Карты · Т-Банк"
                : "Тестовая оплата",
          )
          .join(", ")
      : offers
        ? "Способы оплаты не подключены"
        : "Не удалось проверить",
    ...(payments.length ? { aside: connected } : {}),
  },
  ...(terms.success
    ? [
        {
          icon: "text",
          title: "Оферта",
          sub: h(new URL(terms.data).host),
          route: terms.data,
          aside: open,
        },
      ]
    : []),
])}
${noticeSettings}
${group("Доступ", [
  {
    icon: "users",
    title: author
      ? `<span style="overflow-wrap:anywhere">${h(author.email)}</span>`
      : "Автор",
    sub: "Владелец",
    route: "/account",
    aside: rowLink("Аккаунт"),
  },
  {
    icon: "users",
    title: "Агентские клиенты",
    sub: "Рабочая среда с правами автора",
    route: "/author/clients",
    aside: clients ? connected : rowLink("Подключить"),
  },
])}
${group("Редакторы", [
  {
    icon: "grid",
    title: "Материалы и курсы",
    sub: "Обычно их меняет агент",
    route: contentRoute,
    aside: open,
  },
  {
    icon: "crown",
    title: "Состав клуба",
    sub: "Что открыто участникам",
    route: authorClub,
    aside: open,
  },
  {
    icon: "live",
    title: "Эфиры",
    sub: "Расписание, начало и записи",
    route: authorLive,
    aside: open,
  },
  {
    icon: "list",
    title: "Библиотека клуба",
    sub: "Комплекты, компоненты и версии",
    route: "/author/club-library",
    aside: open,
  },
  {
    icon: "list",
    title: "Инструменты",
    sub: "Отдельные карточки раздела и их виды",
    route: "/author/resources",
    aside: open,
  },
  {
    icon: "bell",
    title: "Объявления",
    sub: "На главной и в Telegram",
    route: authorNews,
    aside: open,
  },
  {
    icon: "path",
    title: "Цепочки бота",
    sub: "Шаги воронок, посты и рассылки",
    route: "/author/funnels",
    aside: open,
  },
])}
<section>${adminTitle("Оформление")}<div class="seg" role="group" aria-label="Оформление">${themes.map(([key, label]) => `<button type="button" class="segb" data-theme-choice="${key}" aria-pressed="false">${label}</button>`).join("")}</div></section>`,
    }),
  );
}
