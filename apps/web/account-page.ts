import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import type { OrderView } from "../../packages/contracts/commerce.js";
import {
  accountView,
  type AccountView,
} from "../../packages/contracts/identity.js";
import { telegramProfileResult } from "../../packages/contracts/telegram.js";
import { authorLinks } from "./author-links.js";
import { buyerSupportLink, buyerSupportRow } from "./buyer-support.js";
import {
  backBar,
  cabinetOrNull,
  cabinetPage,
  hasSite,
  homeBar,
  outsideSite,
  longDate,
  pagePolicy,
  profileAvatar,
  profileMenu,
  sectionHead,
} from "./cabinet-shell.js";
import { row } from "./course-cards.js";
import { commerceDestination, learningDestination } from "./entry-route.js";
import { icon } from "./graphics.js";
import { readLives } from "./live-page.js";
import { escapeHtml as h } from "./html.js";
import {
  coursesIn,
  partKind,
  partRoute,
  partTerm,
  readOrders,
} from "./orders.js";
import { marks, statusScreen, statusText } from "./status.js";

const link = (id: string, label: string, attributes = "") =>
  `<button type="button" class="link"${id ? ` id="${id}"` : ""}${attributes ? " " + attributes : ""}>${label}</button>`;
const accent = (id: string, label: string, attributes = "", cls = "btn-acc") =>
  `<button type="button" class="btn ${cls}"${id ? ` id="${id}"` : ""}${attributes ? " " + attributes : ""}>${label}</button>`;
const emailInput = (id: string) =>
  `<input id="${id}" class="inp" name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="none" spellcheck="false" maxlength="254" placeholder="name@example.com" aria-describedby="${id}-error">`;
const codeField = (id: string) =>
  `<label class="field"><span class="flab">Код из письма</span><input id="${id}" class="inp codeinp" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="······" aria-describedby="${id}-error"></label>`;
const fieldError = (id: string) =>
  `<span class="ferr" id="${id}-error" role="alert" hidden></span>`;
const sideBar = (name: string, label: string) =>
  `<div class="cbar" data-bar="${name}" hidden><button type="button" class="back-link" data-leave>${icon("arrow", 18)}<span>${label}</span></button></div>`;

const controlledTelegram = () =>
  process.env.PLATFORM_CONTROLLED_TELEGRAM === "1"
    ? " data-controlled-telegram"
    : "";
// Shown only where no real bot is connected. Checks read the start command from it.
const standNote = (id: string) =>
  statusText(
    "Это тестовый стенд без настоящего бота. На сайте здесь откроется Telegram.",
    `id="${id}" hidden`,
  );
// Waiting for the bot and its answers look the same when signing in and linking.
function telegramScreens(entry: boolean, localTelegram = false) {
  const leave = entry ? "Войти по почте" : "Отменить";
  return [
    statusScreen({
      id: "telegram-step",
      ring: "spin",
      mark: marks.telegram,
      title: "Ждём Telegram",
      text:
        statusText("Подтверди запрос в чате с ботом") +
        standNote("telegram-controlled"),
      actions: `<a id="telegram-bot" class="btn btn-acc" target="_blank" rel="noopener noreferrer" hidden>Открыть Telegram</a>${link("telegram-cancel", leave, "data-cancel-telegram")}`,
    }),
    statusScreen({
      id: "telegram-expired",
      ring: "mutr",
      mark: marks.clock,
      title: "Запрос устарел",
      actions:
        accent("", "Начать заново", "data-again") +
        link("", leave, "data-leave"),
    }),
    statusScreen({
      id: "telegram-rejected",
      ring: "bad",
      mark: marks.telegram,
      title: entry ? "Вход отклонён" : "Запрос отклонён",
      actions:
        accent("", "Попробовать ещё раз", "data-again") +
        link("", leave, "data-leave"),
    }),
    statusScreen({
      id: "limited",
      ring: "mutr",
      mark: marks.lock,
      title: "Слишком много попыток",
      text: statusText("Попробуй чуть позже"),
      actions:
        entry && !localTelegram
          ? accent(
              "",
              marks.telegramSmall + "Войти через Telegram",
              "data-telegram-login",
              "btn-line",
            ) + link("", leave, "data-leave")
          : accent("", "Вернуться", "data-leave", "btn-line"),
    }),
    statusScreen({
      id: "offline",
      ring: "mutr",
      mark: marks.offline,
      title: "Нет связи",
      actions: accent("retry", "Повторить", "", "btn-line"),
    }),
  ].join("");
}

export interface EntryBack {
  label: string;
  route: string;
}
interface Entry {
  title: string;
  // What stands between the heading and the ways to sign in, and after them.
  intro?: string;
  details?: string;
  unavailable?: boolean;
}
// Every step of signing in. They fill the page of sign-in or a part of another page,
// which opens again for the person who has signed in.
export function entryScreens(entry: Entry) {
  const { title, intro = "", details = "", unavailable = false } = entry;
  const localDelivery = process.env.PLATFORM_LOCAL_DELIVERY === "1";
  const localTelegram = process.env.PLATFORM_LOCAL_TELEGRAM === "1";
  const mailHint = localDelivery
    ? '<p class="fine">Код придёт в тестовую почту стенда (Mailpit).</p>'
    : "";
  const telegramButton = (id: string) =>
    `<button class="btn tgbtn" id="${id}" type="button" data-telegram-login disabled>${icon("tg", 18)}<span data-login-label="Войти через Telegram">Загружаем вход…</span></button>`;
  // The documents live on the main domain, before and after the move.
  const terms = `<p class="fine">Продолжая, ты принимаешь <a href="https://sachkov.dev/legal/terms">условия</a> и <a href="https://sachkov.dev/legal/privacy">политику данных</a>.</p>`;
  const choice = localTelegram
    ? ""
    : `<section id="entry-step" data-view="email"${unavailable ? " hidden" : ""}><div class="authw"><h1 class="h1" tabindex="-1">${title}</h1>${intro}${telegramButton("telegram-login")}<div class="or">или</div>${link("email-login", "Получить код по почте")}${terms}${details}<noscript><p class="fine">Для входа включи JavaScript в браузере.</p></noscript></div></section>`;
  const alternate = localTelegram
    ? '<p class="fine">Вход через Telegram будет доступен после подключения бота стенда.</p>'
    : '<div class="or">или</div>' + telegramButton("telegram-alternate");
  const email = `<section id="email-step" data-view="email"${unavailable || choice ? " hidden" : ""}><form class="authw" id="email-form" method="post" novalidate><h1 class="h1" tabindex="-1">${choice ? "Вход" : title}</h1>${choice ? "" : intro}<label class="field"><span class="flab">Почта</span>${emailInput("email")}</label>${fieldError("email")}${mailHint}<button class="btn btn-acc" type="submit">Получить код</button>${alternate}${terms}${choice ? "" : details}<noscript><p class="fine">Для входа включи JavaScript в браузере.</p></noscript></form></section>`;
  const code = `<section id="code-step" data-view="code" hidden><form class="authw" id="code-form" method="post" novalidate><h1 class="h1" tabindex="-1">Введи код</h1><p class="psub" id="recipient" style="margin: -4px 0 4px; max-width: none"></p>${codeField("code")}${fieldError("code")}${link("resend", "Отправить ещё раз")}${link("edit-email", "Изменить почту")}</form></section>`;
  const states = [
    statusScreen({
      id: "code-expired",
      ring: "mutr",
      mark: marks.clock,
      title: "Код устарел",
      actions:
        accent("", "Прислать новый", "data-resend") +
        link("", "Изменить почту", "data-leave"),
    }),
    statusScreen({
      id: "telegram-conflict",
      ring: "mutr",
      mark: marks.telegram,
      title: "Начни вход заново",
      text: statusText(
        "В этой вкладке сменился кабинет или способ входа. Проверь, кто уже вошёл.",
      ),
      actions: accent("", "Проверить кабинет", "data-reload"),
    }),
    statusScreen({
      id: "unavailable",
      ring: "mutr",
      mark: marks.offline,
      title: "Не удалось загрузить страницу",
      actions: accent("", "Попробовать снова", "data-reload", "btn-line"),
      hidden: !unavailable,
    }),
  ].join("");
  return `<div class="entry-steps" data-steps${controlledTelegram()}>${choice}${email}${code}</div>${states}${telegramScreens(true, localTelegram)}`;
}
export const entryScripts = ["/account.js"];
function entryPage(back: EntryBack | null = null, unavailable = false) {
  return cabinetPage({
    title: "Вход",
    cabinet: null,
    screen: "solo",
    bars:
      (back
        ? `<div data-bar="email"${unavailable ? " hidden" : ""}>${backBar(back.label, back.route)}</div>`
        : "") + sideBar("code", "Вход"),
    body: entryScreens({ title: "Вход", unavailable }),
    scripts: entryScripts,
  });
}

interface Profile {
  account: AccountView;
  cabinet: Cabinet;
  orders: OrderView[] | null;
  telegram: z.infer<typeof telegramProfileResult> | undefined;
  choices: Record<string, boolean | null>;
  reminded: boolean;
  // False while the rights of the reader cannot be read.
  known: boolean;
}
// Renewal, tariffs and payments of a limited subscription.
function subscriptionRow(cabinet: Cabinet) {
  const { expires, previous, lifetime } = cabinet.club;
  const date = expires ?? previous;
  // A lifetime member keeps the term paid for earlier. It ends on its own day.
  const lasts = expires ?? (date && new Date(date).getTime() > Date.now());
  return date && (lasts || !lifetime)
    ? row({
        title: "Подписка",
        sub: (lasts ? "До " : "Закончилась ") + longDate(date, "ifDifferent"),
        route: "/club",
      })
    : "";
}
function access({ orders, cabinet, known }: Profile) {
  const club = subscriptionRow(cabinet);
  const seen = new Set<string>();
  const rows = (orders ?? [])
    .filter((o) => o.issued)
    .flatMap((o) => {
      // A course or the club leads to its own chats; a separate community stands alone.
      const courses = coursesIn(o);
      return courses.length || o.parts.some((part) => part.kind === "club")
        ? courses
        : o.parts;
    })
    .filter((part) => !seen.has(part.id) && seen.add(part.id))
    .map((part) =>
      row({
        title: h(part.title),
        sub:
          part.kind === "course"
            ? partTerm(part)
            : partKind(part) + " · " + partTerm(part).toLowerCase(),
        route: partRoute(part),
      }),
    );
  // A course can be given without a purchase. Those of the club stand under the subscription.
  for (const course of cabinet.courses)
    if (!course.club && !seen.has(course.id))
      rows.push(
        row({
          title: h(course.title),
          sub: "Курс",
          route: `/courses/${course.id}?published=1`,
        }),
      );
  if (club) rows.unshift(club);
  const list =
    (cabinet.club.lifetime
      ? '<p class="fine">Клуб открыт бессрочно.</p>'
      : "") + (rows.length ? `<div class="rows">${rows.join("")}</div>` : "");
  return !orders || !known
    ? list +
        '<p class="empty">Доступ загрузился не полностью. Обнови страницу.</p>'
    : list || '<p class="empty">Здесь появятся твоя подписка и курсы.</p>';
}
const preferences = [
  {
    key: "news",
    route: "news-preference",
    title: "Новости и новые материалы",
    help: "Объявления и обновления курсов",
  },
  {
    key: "announcements",
    route: "live/preferences/announcements",
    title: "Анонсы и начало эфиров",
    help: "Расписание и старт доступных эфиров",
  },
  // New reminders are not offered. The switch stays while one is still to come.
  {
    key: "reminders",
    route: "live/preferences/reminders",
    title: "Напоминания об эфирах",
    help: "За час до выбранных эфиров",
  },
];
function profilePage(profile: Profile, tab: string | null) {
  const active = tab === "notifications" ? tab : "profile";
  const { account, cabinet } = profile;
  const telegram = profile.telegram?.telegramId;
  const linked = typeof telegram === "string";
  const author =
    account.role === "author" ? `${sectionHead("Автору")}${authorLinks()}` : "";
  const support = buyerSupportRow();
  const email = `<div class="row"><span class="rt"><span class="rtitle">Почта</span><span class="rsub" id="account-email">${h(account.email ?? "Не подключена")}</span></span>${account.email ? '<button type="button" class="btn sm btn-sec" id="change-email" aria-label="Изменить почту">Изменить</button>' : linked ? '<button type="button" class="btn sm btn-pri" id="change-email" data-add-email aria-label="Добавить почту">Добавить</button>' : ""}</div>`;
  const telegramRow = `<div class="row" data-telegram="${linked ? "linked" : telegram === null ? "none" : "unknown"}"><span class="rt"><span class="rtitle">Telegram</span><span class="rsub" id="telegram-state">${linked ? "Подключён" : telegram === null ? "Не подключён" : "Не удалось проверить"}</span></span>${
    linked && !account.email
      ? ""
      : linked
        ? '<button type="button" class="btn sm btn-sec" id="unlink-telegram" aria-label="Отвязать Telegram">Отвязать</button>'
        : telegram === null
          ? '<button type="button" class="btn sm btn-pri" id="telegram-link" aria-label="Подключить Telegram">Подключить</button>'
          : '<button type="button" class="btn sm btn-sec" data-reload aria-label="Проверить привязку Telegram ещё раз">Проверить</button>'
  }</div>`;
  const switches = preferences
    .filter((p) => p.key !== "reminders" || profile.reminded)
    .map((p) => {
      const choice = profile.choices[p.key] ?? null;
      return `<div class="row"><span class="rt"><span class="rtitle" id="${p.key}-name">${p.title}</span><span class="rsub" id="${p.key}-help">${p.help}</span><span class="ferr" id="${p.key}-feedback" role="alert"${choice === null ? "" : " hidden"}>Не удалось проверить настройку. Обнови страницу.</span></span><button type="button" class="sw${choice ? " on" : ""}" role="switch" aria-checked="${choice ?? false}" id="${p.key}-preference" data-preference="${p.route}" aria-labelledby="${p.key}-name" aria-describedby="${p.key}-help"${choice === null ? " disabled" : ""}><span></span></button></div>`;
    })
    .join("");
  const themes = [
    ["system", "Как в системе"],
    ["light", "Светлая"],
    ["dark", "Тёмная"],
  ]
    .map(
      ([key, label]) =>
        `<button type="button" class="segb" data-theme-choice="${key}" aria-pressed="false">${label}</button>`,
    )
    .join("");
  const terms = cabinet.transfer
    ?.map(
      (t) =>
        `<div class="row"><span class="rt"><span class="rtitle">${h(t.title)}</span><span class="rsub">${t.active ? "" : "Доступ завершён · "}${t.expires ? "До " + longDate(t.expires, true) : "Бессрочно"}</span></span></div>`,
    )
    .join("");
  const transfer = terms
    ? sectionHead("Условия переноса") + '<div class="rows">' + terms + "</div>"
    : "";
  const notifications = `<div class="rows"><button type="button" class="row" data-open-sheet="notifications"><span class="rt"><span class="rtitle">Настроить уведомления</span></span>${icon("chevron", 18, { cls: "mutc" })}</button>${row({ title: "Все объявления", route: "/courses/announcements" })}</div>`;
  let title = active === "notifications" ? "Уведомления" : "Кабинет";
  // A failed lookup cannot tell a mail session from a Telegram session.
  const loginName = profile.telegram ? profile.telegram.loginName : null;
  const identity =
    (loginName === undefined ? account.email?.split("@")[0] : loginName) ||
    "Пользователь";
  let heading = `<h1 class="page-context" tabindex="-1">${title}</h1>${active === "profile" ? `<div class="phead">${profileAvatar(cabinet, identity)}<strong>${h(identity)}</strong></div>` : ""}`;
  let content = notifications;
  if (active === "profile") {
    content = `<div class="pgrid"><div>${transfer}${sectionHead("Мой доступ")}${access(profile)}${sectionHead("Аккаунт")}<div class="rows">${email}${telegramRow}</div>${author}</div><div>${sectionHead("Оформление")}<div class="seg" role="group" aria-label="Оформление">${themes}</div>${support ? sectionHead("Помощь") + `<div class="rows">${support}</div>` : ""}<button type="button" class="danger" id="sign-out">Выйти</button></div></div>`;
  }
  // A paid community needs Telegram even without the site, and nothing else of the cabinet.
  const outside = profile.known && !hasSite(cabinet);
  if (outside) {
    title = "Вход и Telegram";
    heading = `<h1 class="h1" tabindex="-1" style="margin-bottom: 16px">${title}</h1>`;
    content = `<div class="rows">${email}${telegramRow}</div>`;
  }
  const body = `<section id="signed-in" data-view="profile">${heading}${content}</section>`;
  const contact = `<section id="contact-step" data-view="contact" hidden><form class="authw" id="contact-form" method="post" novalidate><h1 class="h1" id="contact-title" tabindex="-1">Новая почта</h1><p id="contact-detail" class="psub" style="margin: -4px 0 4px; max-width: none" hidden></p><label class="field" id="contact-address"><span class="flab">Почта</span>${emailInput("contact-email")}</label>${linked && account.email ? `<label class="field" id="contact-method-field"><span class="flab">Подтвердить через</span><select id="contact-method" class="inp"><option value="email">Текущую почту</option><option value="telegram">Telegram</option></select></label>` : ""}<div id="contact-code-field" hidden>${codeField("contact-code")}</div>${fieldError("contact")}<button id="contact-submit" class="btn btn-acc" type="submit">Продолжить</button>${linked ? link("replace-telegram", "Подключить другой Telegram") : ""}${link("contact-status", "Проверить состояние запроса", "hidden")}${link("contact-cancel", "Отменить", "data-leave")}</form></section>`;
  const waiting = statusScreen({
    id: "contact-wait",
    ring: "spin",
    mark: marks.telegram,
    title: "Ждём Telegram",
    text:
      statusText("", 'id="contact-wait-detail"') +
      standNote("contact-controlled") +
      '<span class="ferr" id="contact-wait-error" role="alert" style="text-align: center" hidden></span>',
    actions: `<a id="contact-bot" class="btn btn-acc" target="_blank" rel="noopener noreferrer" hidden>Открыть Telegram</a>${accent("contact-approved", "Я подтвердил в Telegram", "", "btn-line")}${link("contact-wait-status", "Проверить состояние запроса", "hidden")}${link("", "Отменить", "data-leave")}`,
  });
  const review = `<section id="contact-review" data-view="contact" hidden>
    <div class="authw">
      <h1 class="h1" tabindex="-1">Один кабинет вместо двух</h1>
      <p class="psub" style="overflow-wrap:anywhere">Оба способа входа останутся у тебя. Почта <b id="merge-email"></b> и Telegram ID <b id="merge-telegram"></b> будут открывать один кабинет.</p>
      <div class="rows" id="merge-counts"></div>
      <p class="fine">Сохраним покупки, историю платежей и прогресс. Деньги не спишутся. Объединение нельзя отменить. На всех устройствах придётся войти заново.</p>
      ${fieldError("merge")}
      ${accent("merge-confirm", "Объединить кабинеты")}
      ${accent("merge-cancel", "Оставить отдельно", "data-leave", "btn-line")}
      ${link("merge-status", "Проверить состояние", "hidden")}
    </div>
  </section>`;
  const merged = statusScreen({
    id: "contact-merged",
    ring: "okr",
    mark: marks.done,
    title: "Кабинеты объединены",
    text: statusText(
      "Все прежние сеансы завершены. Выбери Telegram или код из письма для нового входа.",
    ),
    actions: '<a class="btn btn-acc" href="/account">Войти заново</a>',
  });
  const conflict = statusScreen({
    id: "telegram-conflict",
    ring: "mutr",
    mark: marks.telegram,
    title: "Этот Telegram занят",
    text: statusText(
      "Если оба кабинета твои, подтверди почту и Telegram. Ты увидишь, что сохранится, и сможешь отказаться.",
    ),
    actions:
      (account.role === "buyer" && account.email && telegram === null
        ? accent("merge-start", "Проверить оба кабинета")
        : "") +
      accent("", "Вернуться в кабинет", "data-leave", "btn-line") +
      buyerSupportLink(),
  });
  return cabinetPage({
    title,
    menu: profileMenu(active),
    cabinet,
    section: "home",
    profile: true,
    ...(profile.known ? {} : { site: true }),
    bars: `<div data-bar="profile">${outside ? homeBar(cabinet) : ""}</div>${sideBar("contact", outside ? "Назад" : "Кабинет")}`,
    body: `<div class="page cpage" data-steps${controlledTelegram()}>${body}${contact}${review}</div>${waiting}${merged}${conflict}${telegramScreens(false)}`,
    sheets: `<button type="button" class="scrim" data-scrim="notifications" data-close-sheet aria-label="Закрыть уведомления" hidden></button><div class="sheet" id="notifications" role="dialog" aria-modal="true" aria-label="Уведомления в Telegram" hidden><div class="grab"></div><div class="shd"><span class="h2">Уведомления в Telegram</span></div><div class="shbody"><div class="rows">${switches}</div></div><div class="foot"><button type="button" class="btn btn-pri" data-close-sheet>Готово</button></div></div>`,
    scripts: ["/account.js"],
  });
}

const bareCabinet = (account: AccountView): Cabinet => ({
  email: account.email,
  author: account.role === "author",
  club: { expires: null, previous: null },
  mine: 0,
  lives: false,
  navigator: false,
  courses: [],
});
// The guest entry of the site root.
export function accountPage() {
  return entryPage();
}
async function readAccount(
  cookie: string | undefined,
  path: string,
  headers: Record<string, string> = {},
) {
  return fetch(new URL("/api/v1/" + path, process.env.API_URL), {
    headers: { cookie: cookie ?? "", ...headers },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
}
async function readTelegram(cookie: string) {
  const reply = await readAccount(cookie, "auth/telegram/link", {
    "X-Profile-Name": "1",
  });
  if (!reply.ok) throw new Error("Telegram linkage unavailable");
  return telegramProfileResult.parse(await reply.json());
}
const preference = z.object({ enabled: z.boolean() });
async function readPreference(cookie: string, route: string) {
  const reply = await readAccount(cookie, "courses/" + route);
  return preference.parse(await reply.json()).enabled;
}
function entryBack(returnTo: string | undefined): EntryBack | null {
  if (!returnTo) return null;
  if (returnTo?.startsWith("/orders")) return { label: "Главная", route: "/" };
  if (returnTo?.startsWith("/offers"))
    return { label: "Предложение", route: returnTo };
  return returnTo
    ? { label: "Вернуться", route: returnTo }
    : { label: "Курсы", route: "/courses" };
}
const wantedPlace = (url: URL) => {
  const wanted = url.searchParams.get("returnTo");
  return learningDestination(wanted) ?? commerceDestination(wanted);
};
// People type or bookmark the usual sign-in address.
export function redirectLogin(req: IncomingMessage, res: ServerResponse) {
  const place = wantedPlace(new URL(req.url ?? "/login", "http://localhost"));
  res
    .writeHead(303, {
      Location:
        "/account" + (place ? "?returnTo=" + encodeURIComponent(place) : ""),
      "Cache-Control": "no-store",
    })
    .end();
}
export async function serveAccount(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/account", "http://localhost");
  const { cookie } = req.headers;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Security-Policy", pagePolicy);
  const destination = wantedPlace(url);
  const reply = await readAccount(cookie, "account").catch(() => null);
  if (reply?.status === 401) {
    res.end(entryPage(entryBack(destination)));
    return;
  }
  const account = reply?.ok
    ? accountView.safeParse(await reply.json().catch(() => null))
    : null;
  if (!account?.success) {
    res.end(entryPage(null, true));
    return;
  }
  // The purchases stand on a page of their own. Messages sent before still lead here.
  if (url.searchParams.get("tab") === "purchases") {
    res.writeHead(303, { Location: "/orders" }).end();
    return;
  }
  if (url.searchParams.has("returnTo")) {
    res.writeHead(303, { Location: destination ?? "/" }).end();
    return;
  }
  const [cabinet, orders, telegram, lives, ...choices] = await Promise.all([
    cabinetOrNull(cookie),
    readOrders(cookie ?? "").catch(() => null),
    readTelegram(cookie ?? "").catch(() => undefined),
    readLives(cookie ?? "").catch(() => null),
    ...preferences.map((p) =>
      readPreference(cookie ?? "", p.route).catch(() => null),
    ),
  ]);
  const elsewhere =
    url.searchParams.get("connect") !== "telegram" &&
    outsideSite(cabinet, url.pathname);
  if (elsewhere) {
    res.writeHead(303, { Location: elsewhere }).end();
    return;
  }
  res.end(
    profilePage(
      {
        account: account.data,
        cabinet:
          cabinet && !cabinet.unavailable ? cabinet : bareCabinet(account.data),
        known: Boolean(cabinet && !cabinet.unavailable),
        orders,
        telegram,
        choices: Object.fromEntries(
          preferences.map((p, i) => [p.key, choices[i] ?? null]),
        ),
        // Without the schedule the switch stays: a reminder may still come.
        reminded:
          lives?.some(
            (e) => e.remind && !e.started && Date.parse(e.at) > Date.now(),
          ) ?? true,
      },
      url.searchParams.get("tab"),
    ),
  );
}
