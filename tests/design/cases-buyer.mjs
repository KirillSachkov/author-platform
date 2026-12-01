import { appScreen } from "./cases.mjs";

const phones = [320, 360, 390, 430];
const everywhere = [...phones, 768, 844, 1024, 1280, 1440, 1920];
const main = [320, 360, 390, 768, 1280, 1440, 1920];
// The product explains every notification setting and has three of them.
const row = (title, help) =>
  `<div class="row"><span class="rt"><span class="rtitle">${title}</span><span class="rsub">${help}</span></span><button class="sw {{ pf.mailCls }}"><span></span></button></div>`;
const settings = [
  row("Новости и новые материалы", "Бот присылает объявления автора и обновления содержания твоих курсов и клуба. Объявления на главной, коды входа и сообщения о покупках доступны при любом выборе."),
  row("Анонсы и начало эфиров", "Бот пришлёт анонс или сообщение о фактическом начале, когда автор выберет отправку для доступного тебе эфира."),
  row("Напоминания о выбранных эфирах", "За час до эфира бот напомнит только о встречах, где ты нажал «Напомнить». Общие анонсы можно выключить отдельно."),
].join("");
const rowAt = (title) => {
  const label = title === "Новые материалы" ? ["pf.mailCls", "pf.mail", "Письма о новых материалах", "pf.flipMail"] : ["pf.tgnCls", "pf.tgn", "Напоминания в Telegram", "pf.flipTgn"];
  return `<div class="row"><span class="rt"><span class="rtitle">${title}</span></span><button class="sw {{ ${label[0]} }}" role="switch" aria-checked="{{ ${label[1]} }}" aria-label="${label[2]}" onClick="{{ ${label[3]} }}"><span></span></button></div>`;
};
// No support address is configured here, and the list of orders has its own page.
const help = '<div class="sechead"><h2 class="h2">Помощь</h2></div>\n              <div class="rows"><button class="row" onClick="{{ pf.soon }}"><span class="rt"><span class="rtitle">Написать в поддержку</span></span><svg class="i mutc" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"></path></svg></button></div>';
const arrow = '<svg class="i" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"></path></svg>';
const until = new Date();
until.setUTCMonth(until.getUTCMonth() + 6);
const clubUntil = new Intl.DateTimeFormat("ru", { timeZone: "Europe/Moscow", day: "numeric", month: "long" }).format(until);
const account = (role) => [
  [">А<sc-if", `>${role[0].toUpperCase()}<sc-if`],
  ["student@example.com", `${role}@example.test`],
  [rowAt("Новые материалы"), settings],
  [rowAt("Напоминания"), ""],
  [help, ""],
  ...(role === "new" ? [] : [['<h2 class="h2">Мои покупки</h2>', `<h2 class="h2">Мои покупки</h2><button class="link">Заказы${arrow}</button>`]]),
  ["До 12 декабря", "До " + clubUntil],
];
const unlinked = { tg: "none" };
export function cases(f) {
  const screen = (name, role, viewer, route, design, more = {}) => ({
    name, role, route, board: "App", prepare: appScreen, widths: main, text: role ? account(role) : [],
    data: { screen: { viewer, ...design } }, ...more,
  });
  const profile = (name, role, viewer) =>
    screen(name, role, viewer, "/account", { tab: "home", stack: [{ s: "profile" }], state: unlinked }, { widths: everywhere });
  return [
    screen("signin", null, "guest", "/account", { tab: "courses", stack: [{ s: "signin" }] }, { widths: everywhere }),
    screen("signin-error", null, "guest", "/account", { tab: "courses", stack: [{ s: "signin" }], state: { email: "student@", emailErr: "Проверь адрес: в нём нет «@» или домена." } }, {
      act: async (page) => { await page.fill("#email", "student@"); await page.click("#email-form .btn-acc"); await page.evaluate(() => document.activeElement.blur()); },
    }),
    screen("code", null, "guest", "/account", { tab: "courses", stack: [{ s: "signin" }, { s: "code" }], state: { email: "guest@example.test" } }, {
      text: [["Отправить ещё раз · 0:42", "Отправить ещё раз · 1:00"]],
      act: async (page) => {
        await page.clock.install();
        await page.route("**/auth/request-code", (r) => r.fulfill({ json: { ok: true } }));
        await page.reload();
        await page.fill("#email", "guest@example.test"); await page.click("#email-form .btn-acc"); await page.waitForSelector("#code-step:not([hidden])");
        await page.evaluate(() => document.activeElement.blur());
      },
    }),
    screen("code-error", null, "guest", "/account", { tab: "courses", stack: [{ s: "signin" }, { s: "code" }], state: { email: "guest@example.test", code: "000000", codeErr: "Код не подошёл. Проверь письмо или запроси новый." } }, {
      text: [["Отправить ещё раз · 0:42", "Отправить ещё раз · 1:00"]],
      act: async (page) => {
        await page.clock.install();
        await page.route("**/auth/request-code", (r) => r.fulfill({ json: { ok: true } }));
        await page.route("**/auth/sign-in", (r) => r.fulfill({ status: 401, json: { error: "invalid_code" } }));
        await page.reload();
        await page.fill("#email", "guest@example.test"); await page.click("#email-form .btn-acc"); await page.waitForSelector("#code-step:not([hidden])");
        await page.fill("#code", "000000"); await page.clock.runFor(300); await page.waitForSelector("#code-error:not([hidden])");
        await page.evaluate(() => document.activeElement.blur());
      },
    }),
    profile("profile-member", "member", "member"),
    profile("profile-bought", "bought", "bought"),
    profile("profile-new", "new", "new"),
  ];
}
