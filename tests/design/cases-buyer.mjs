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
// The Auth board draws each message on a phone and gives a tablet and a computer
// their own frames; the same message is placed into the frame of the window.
function authScreen({ width, theme, data }) {
  if (!window.saved) window.saved = document.getElementById("root").cloneNode(true);
  const root = document.getElementById("root");
  root.replaceChildren(...window.saved.cloneNode(true).childNodes);
  const named = (name, kind) =>
    [...root.querySelectorAll(".cap")].find((c) => c.querySelector("b").textContent === name && c.parentElement.querySelector(kind)).parentElement;
  const content = named(data.frame, ".d390").querySelector(".apad");
  let app;
  if (width < 700) {
    app = content.closest(".app");
    app.querySelectorAll(".island,.safe").forEach((n) => n.remove());
    app.classList.remove("s54");
  } else if (width < 1200) {
    app = named("Ждём Telegram", ".d768").querySelector(".app");
    app.querySelector(".apad").replaceChildren(...content.childNodes);
  } else {
    app = named("Карточка по центру", ".d1280").querySelector(".app");
    app.querySelector(".dcard").replaceChildren(...content.childNodes);
  }
  if (theme === "dark") app.classList.add("dark");
  const pad = app.querySelector(".apad,.dcard");
  for (const [from, to] of data.texts ?? [])
    for (const n of pad.querySelectorAll("h1,p,.btn,.link")) {
      const last = [...n.childNodes].findLast((c) => c.nodeType === 3);
      if (last?.textContent === from) last.textContent = to;
    }
  (data.add ?? []).forEach(([after, html]) => pad.querySelector(after).insertAdjacentHTML("afterend", html));
  (data.drop ?? []).forEach((css) => pad.querySelector(css)?.remove());
  const board = root.querySelector(".brd");
  board.replaceChildren(app);
  board.style.cssText = "padding:0;width:100vw;height:100vh;position:relative";
  app.style.cssText = "background:var(--bg);color:var(--fg)";
  document.body.style.margin = "0";
  return { height: 0 };
}
const unlinked = { tg: "none" };
export function cases(f) {
  const screen = (name, role, viewer, route, design, more = {}) => ({
    name, role, route, board: "App", prepare: appScreen, widths: main, text: role ? account(role) : [],
    data: { screen: { viewer, ...design } }, ...more,
  });
  const priceOf = (n) => new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", minimumFractionDigits: 0 }).format(n);
  const { offers, orders } = f;
  // The prototype's placeholders take the real prices, terms and titles.
  const payText = [
    ['<b>{{ o.label }}</b><span>[цена]</span>', '<b>{{ o.label }}</b><span>{{ o.price }}</span>'],
    ['<span class="ppr">[цена]</span>', '<span class="ppr">{{ py.price }}</span>'],
    ["Оплатить · [цена]", "Оплатить · " + priceOf(4900)],
    ["12 уроков · навсегда", "Курс · навсегда"],
    ["o.period === 'y' ? 'Год' : 'Месяц'", "'6 месяцев'"],
    ["[['m', 'Месяц'], ['y', 'Год']].map((x) => ({", `[['m', '6 месяцев', '${priceOf(6000)}'], ['y', 'Год', '${priceOf(9900)}']].map((x) => ({ price: x[2],`],
    ["const r = { isFirst: !club,", `const r = { price: club ? '${priceOf(6000)}' : '${priceOf(4900)}', isFirst: !club,`],
  ];
  const clubTerms = [
    ['<button class="v4 {{ py.busyCls }}"', '<p class="fine">После подтверждения предоплаты ежемесячные списания прекратятся. Уже отправленный платёж будет учтён по результату банка.</p><button class="v4 {{ py.busyCls }}"'],
    ['<p class="fine">Оплачивая', `<p class="fine">При оплате сегодня клуб будет доступен до ${clubUntil} ${until.getUTCFullYear()}.</p><p class="fine">Оплачивая`],
    ["Оплатить · " + priceOf(4900), "Оплатить · " + priceOf(6000)],
  ];
  const pay = (name, role, id, st, route, back, more = {}) => {
    const { state, text, ...rest } = more;
    return screen(name, role, role === null ? "guest" : "new", route, {
      tab: "home", stack: [{ s: "pay", id }],
      state: { pay: { id, st, period: "m", email: role ? role + "@example.test" : "", err: "", code: "", ...(state ?? {}) } },
      run: `comp.entryTitle=()=>${JSON.stringify(back)};` + (more.run ?? ""),
    }, { text: [...payText, ...(text ?? [])], widths: everywhere, ...rest });
  };
  const back = "Мои покупки";
  const order = (name, id, st, more) => pay(name, "new", id.startsWith("club") ? "club" : "first", st, `/orders/${orders[id]}?return=payment`, back, more);
  // The order opens what this buyer has; its receipt and number stay below the design.
  const okTiles = (list) => `const w=comp.payView.bind(comp);comp.payView=(o)=>w(Object.assign({},o,{tiles:${JSON.stringify(list)}.map((x)=>({label:x[0],[x[1]]:true,cls:x[2]||''}))}));`;
  const okNotes = (number) => [['<button class="link" onClick="{{ py.home }}">На Главную</button>', `<button class="link">На Главную</button><p class="fine">Чек формируется</p>${number ? `<p class="fine">${number}</p>` : ""}`]];
  const begin = { attemptId: "11111111-1111-4111-8111-111111111111", browserSecret: "A".repeat(43), botUrl: "https://t.me/example_test_bot?start=synthetic", confirmationCode: "d7e8f900" };
  const telegram = (state) => async (page) => {
    await page.route("**/telegram/begin", (r) => r.fulfill({ json: begin }));
    await page.route("**/telegram/status", (r) => r.fulfill({ json: { state, telegramId: state === "approved" ? "1234567890" : null } }));
    await page.fill("#email", "guest@example.test");
    await page.click("#telegram-login");
    await page.waitForSelector({ pending: "#telegram-step", approved: "#telegram-approved", expired: "#telegram-expired", cancelled: "#telegram-rejected", conflict: "#telegram-conflict" }[state] + ":not([hidden])");
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.activeElement.blur());
  };
  const limited = (status) => async (page) => {
    await page.route("**/auth/request-code", (r) => (status ? r.fulfill({ status, json: { error: "x" } }) : r.abort()));
    await page.fill("#email", "guest@example.test");
    await page.click("#email-form .btn-acc");
    await page.waitForSelector(status ? "#limited:not([hidden])" : "#offline:not([hidden])");
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.activeElement.blur());
  };
  const psub = (html) => `<p class="psub" style="text-align: center; align-self: center">${html}</p>`;
  const link = (text) => `<span class="link">${text}</span>`;
  const auth = (name, frame, act, data = {}) => ({ name, role: null, route: "/account", board: "Auth", prepare: authScreen, widths: everywhere, text: [], data: { frame, ...data }, act });
  const messages = [
    auth("auth-wait", "Подтверждение", telegram("pending"), { add: [[".h1", psub("Сверь номер запроса <b>d7e8f900</b> в чате с ботом и подтверди его")]] }),
    auth("auth-approved", "Новое устройство", telegram("approved"), { texts: [["Новое устройство", "Вход через Telegram"], ["Да, это я", "Подтвердить вход"], ["Нет, выйти везде", "Нет, отменить"]], drop: [".psub"], add: [[".h1", psub("Telegram ID <b>1234567890</b>. Это ты?")]] }),
    auth("auth-expired", "Код устарел", telegram("expired"), { texts: [["Код устарел", "Запрос устарел"], ["Прислать новый", "Начать заново"]], add: [[".btn", link("Войти по почте")]] }),
    auth("auth-rejected", "Telegram: «Это не я»", telegram("cancelled")),
    auth("auth-limited", "Много попыток", limited(429), { texts: [["Попробуй через 15 минут", "Попробуй через минуту"]], add: [[".btn", link("Войти по почте")]] }),
    auth("auth-offline", "Нет связи", limited(0)),
  ];
  const payments = [
    pay("pay-form", "new", "first", "form", "/offers/" + offers.first, "Первый выпуск"),
    pay("pay-form-guest", null, "first", "form", "/offers/" + offers.first, "Первый выпуск"),
    pay("pay-form-error", null, "first", "form", "/offers/" + offers.first, "Первый выпуск", { state: { email: "student@", err: "Проверь почту" },
      act: async (page) => { await page.fill("[name=email]", "student@"); await page.click(".v4"); await page.evaluate(() => document.activeElement.blur()); } }),
    pay("pay-opening", "new", "first", "opening", "/offers/" + offers.first, "Первый выпуск", {
      act: async (page) => { await page.route("**/commerce/orders", () => {}); await page.click(".v4"); await page.mouse.move(0, 0); } }),
    pay("pay-form-club", "new", "club", "form", "/offers/" + offers.club6, "Клуб", { text: clubTerms }),
    order("pay-wait", "awaiting", "wait"),
    order("pay-check", "unknown", "check"),
    order("pay-check-club", "clubUnknown", "check"),
    order("pay-slow", "unknown", "slow", { act: async (page) => { await page.evaluate(() => { for (const v of document.querySelectorAll("[data-payment-view]")) v.hidden = v.dataset.paymentView !== "slow"; }); } }),
    order("pay-off", "unknown", "off", { act: async (page) => { await page.evaluate(() => { for (const v of document.querySelectorAll("[data-payment-view]")) v.hidden = v.dataset.paymentView !== "offline"; }); } }),
    order("pay-fail", "failed", "fail"),
    pay("pay-ok", "bought", "first", "ok", `/orders/${orders.issued}`, back, {
      run: okTiles([["Навигация", "iPath"], ["Знания", "iBook"], ["Курс", "iDoc"]]), text: okNotes(`Заказ ${orders.issued}`) }),
    pay("pay-ok-club", "joined", "club", "ok", `/orders/${orders.clubIssued}?return=payment`, back, {
      run: okTiles([["Клуб", "iDoc", "cur"], ["Старт", "iPath"], ["Эфир", "iLive"]]), text: okNotes() }),
  ];
  const profile = (name, role, viewer) =>
    screen(name, role, viewer, "/account", { tab: "home", stack: [{ s: "profile" }], state: unlinked }, {
      widths: everywhere,
      act: async (page) => { await page.evaluate(() => { document.querySelector(`[data-theme-choice=${matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"}]`).click(); localStorage.clear(); document.activeElement.blur(); }); },
    });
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
    ...messages,
    ...payments,
    profile("profile-member", "member", "member"),
    profile("profile-bought", "bought", "bought"),
    profile("profile-new", "new", "new"),
  ];
}
