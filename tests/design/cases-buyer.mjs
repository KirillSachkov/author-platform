import { centeredWorkspace } from "./centered-workspace.mjs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { appScreen } from "./cases.mjs";
import { clubLayout } from "./club-terms-layout.mjs";

// The fragment is drawn by the product as it was built.
const { renderSteps } = createRequire(import.meta.url)(
  "../../dist/apps/web/onboarding.js",
);

// Both builds include the current terms. Check the actual copy without rewriting the DOM.
async function checkClubCopy(page, selector, expected) {
  const target = page.locator(selector);
  if ((await target.count()) !== 1 || (await target.textContent()) !== expected)
    throw Error("Unexpected club copy in " + selector);
}

const acceptedSteps = new Map();
function stepsFor(page, data, options) {
  const origin = new URL(page.url()).origin;
  const container =
    origin === process.env.DESIGN_CATALOGUE_WEB
      ? process.env.DESIGN_CATALOGUE_CONTAINER
      : origin === process.env.DESIGN_ACCEPTED_WEB
        ? process.env.DESIGN_ACCEPTED_CONTAINER
        : null;
  if (!container) return renderSteps(data, options);
  const input = JSON.stringify([data, options]);
  if (!acceptedSteps.has(input)) {
    const script = `import { renderSteps } from "./dist/apps/web/onboarding.js";
      import { readFileSync } from "node:fs";
      process.stdout.write(renderSteps(...JSON.parse(readFileSync(0, "utf8"))));`;
    const html = execFileSync(
      "docker",
      ["exec", "-i", container, "node", "--input-type=module", "-e", script],
      { input, encoding: "utf8" },
    );
    acceptedSteps.set(input, html);
  }
  return acceptedSteps.get(input);
}

const phones = [320, 360, 390, 430];
const everywhere = [...phones, 768, 844, 1024, 1280, 1440, 1920];
const main = [320, 360, 390, 768, 1280, 1440, 1920];
// The product explains every notification setting and has three of them.
const row = (title, help) =>
  `<div class="row"><span class="rt"><span class="rtitle">${title}</span><span class="rsub">${help}</span></span><button class="sw {{ pf.mailCls }}"><span></span></button></div>`;
const settings = [
  row(
    "Новости и новые материалы",
    "Бот присылает объявления автора и обновления содержания твоих курсов и клуба. Объявления на главной, коды входа и сообщения о покупках доступны при любом выборе.",
  ),
  row(
    "Анонсы и начало эфиров",
    "Бот пришлёт анонс или сообщение о фактическом начале, когда автор выберет отправку для доступного тебе эфира.",
  ),
  row(
    "Напоминания о выбранных эфирах",
    "За час до эфира бот напомнит только о встречах, где ты нажал «Напомнить». Общие анонсы можно выключить отдельно.",
  ),
].join("");
const rowAt = (title) => {
  const label =
    title === "Новые материалы"
      ? ["pf.mailCls", "pf.mail", "Письма о новых материалах", "pf.flipMail"]
      : ["pf.tgnCls", "pf.tgn", "Напоминания в Telegram", "pf.flipTgn"];
  return `<div class="row"><span class="rt"><span class="rtitle">${title}</span></span><button class="sw {{ ${label[0]} }}" role="switch" aria-checked="{{ ${label[1]} }}" aria-label="${label[2]}" onClick="{{ ${label[3]} }}"><span></span></button></div>`;
};
// No support address is configured here, and the list of orders has its own page.
const help =
  '<div class="sechead"><h2 class="h2">Помощь</h2></div>\n              <div class="rows"><button class="row" onClick="{{ pf.soon }}"><span class="rt"><span class="rtitle">Написать в поддержку</span></span><svg class="i mutc" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"></path></svg></button></div>';
const arrow =
  '<svg class="i" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"></path></svg>';
const now = new Date();
const until = new Date(now);
until.setUTCMonth(now.getUTCMonth() + 6);
if (until.getUTCDate() !== now.getUTCDate()) until.setUTCDate(0);
const year = new Intl.DateTimeFormat("ru", {
  timeZone: "Europe/Moscow",
  year: "numeric",
});
const clubYear = year.format(until);
const clubUntil = new Intl.DateTimeFormat("ru", {
  timeZone: "Europe/Moscow",
  day: "numeric",
  month: "long",
}).format(until);
const account = (role) => [
  [">А<sc-if", `>${role[0].toUpperCase()}<sc-if`],
  ["student@example.com", `${role}@example.test`],
  [rowAt("Новые материалы"), settings],
  [rowAt("Напоминания"), ""],
  [help, ""],
  // The orders are offered to a reader who has any.
  ...(role === "empty"
    ? []
    : [
        [
          '<h2 class="h2">Мои покупки</h2>',
          `<h2 class="h2">Мои покупки</h2><button class="link">Заказы${arrow}</button>`,
        ],
      ]),
  ["До 12 декабря", "До " + clubUntil],
];
// The Auth board draws each message on a phone and gives a tablet and a computer
// their own frames; the same message is placed into the frame of the window.
function authScreen({ width, theme, data }) {
  if (!window.saved)
    window.saved = document.getElementById("root").cloneNode(true);
  const root = document.getElementById("root");
  root.replaceChildren(...window.saved.cloneNode(true).childNodes);
  const named = (name, kind) =>
    [...root.querySelectorAll(".cap")].find(
      (c) =>
        c.querySelector("b").textContent === name &&
        c.parentElement.querySelector(kind),
    ).parentElement;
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
  (data.drop ?? []).forEach((css) => pad.querySelector(css)?.remove());
  (data.add ?? []).forEach(([after, html]) =>
    pad.querySelector(after).insertAdjacentHTML("afterend", html),
  );
  const board = root.querySelector(".brd");
  board.replaceChildren(app);
  board.style.cssText = "padding:0;width:100vw;height:100vh;position:relative";
  app.style.cssText = "background:var(--bg);color:var(--fg)";
  document.body.style.margin = "0";
  return { height: 0 };
}
// The subscription board's own content area, without the owner's frame around it.
function clubScreen({ width, theme, data }) {
  const device = width < 700 ? "p" : width < 1200 ? "t" : "d";
  window.saved ??= document.getElementById("root").cloneNode(true);
  const root = document.getElementById("root");
  root.replaceChildren(...window.saved.cloneNode(true).childNodes);
  const vp = root.querySelector(`.dev.${device} .vp`);
  const pg = vp.querySelector(".pg");
  vp.replaceChildren(pg);
  root.replaceChildren(vp);
  for (const [from, to] of data.texts) {
    const walk = document.createTreeWalker(pg, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode())
      if (n.textContent === from) n.textContent = to;
  }
  const rows = pg.querySelectorAll(".rows");
  const pay = rows[2];
  data.payments.forEach(([club, title, date, price], i) => {
    const row = pay.children[club ? 0 : 2].cloneNode(true);
    row.querySelector(".rtt").textContent = title;
    row.querySelector(".rts").textContent = date;
    row.querySelector(".rt").nextElementSibling.textContent = price;
    row.dataset.own = i;
    pay.append(row);
  });
  pay.querySelectorAll(".row:not([data-own])").forEach((n) => n.remove());
  rows[0]
    .querySelector(".rt")
    .insertAdjacentHTML("beforeend", `<span class="rts">${data.next}</span>`);
  pg.querySelectorAll(".card.ink .btn")[1].remove();
  pg.style.marginTop = width < 700 ? "52px" : "56px";
  vp.style.paddingTop = "0";
  Object.assign(document.body.style, { margin: "0", background: "var(--bg)" });
  if (theme === "dark") document.body.style.filter = "none";
  return { height: pg.getBoundingClientRect().height };
}
// The owner accepted the sign-in page without the v61 monogram in #80.
const signInText = [
  ['<span class="authmark" aria-hidden="true">s.</span>', ""],
];
const unlinked = { tg: "none" };
export function cases(f) {
  const screen = (name, role, viewer, route, design, more = {}) => ({
    name,
    role,
    route,
    board: "App",
    prepare: appScreen,
    widths: main,
    text: role ? account(role) : [],
    data: { screen: { viewer, ...design } },
    ...more,
  });
  const priceOf = (n) =>
    new Intl.NumberFormat("ru-RU", {
      style: "currency",
      currency: "RUB",
      minimumFractionDigits: 0,
    }).format(n);
  const termsLayout = (page, screen) =>
    clubLayout(page, screen, {
      date: `${clubUntil} ${clubYear}`,
      charge: priceOf(6000),
    });
  const { offers, orders } = f;
  // The prototype's placeholders take the real prices, terms and titles.
  const payText = [
    // The added checkout controls use the existing consent typography and retry form.
    [
      "</style>",
      ` .payp ul.fine{margin:0}
        .payp .pcons{display:flex;align-items:flex-start;gap:10px;font-size:13px;line-height:1.45;color:var(--mfg)}
        .payp .pcons input{width:20px;height:20px;flex:none;margin:0;accent-color:var(--accb)}
        .dark .pcons input{color-scheme:dark}
        .pagain{display:flex;flex-direction:column;align-items:center;gap:12px;width:100%;text-align:left}
        .pagain>.pcons{width:100%;max-width:360px}
        </style>`,
    ],
    [
      "<b>{{ o.label }}</b><span>[цена]</span>",
      "<b>{{ o.label }}</b><span>{{ o.price }}</span>",
    ],
    [
      '<span class="ppr">[цена]</span>',
      '<span class="ppr">{{ py.price }}</span>',
    ],
    ["Оплатить · [цена]", "Оплатить · " + priceOf(4900)],
    ["12 уроков · навсегда", "Курс и группа · навсегда"],
    ["o.period === 'y' ? 'Год' : 'Месяц'", "'6 месяцев'"],
    [
      "[['m', 'Месяц'], ['y', 'Год']].map((x) => ({",
      `[['m', '6 месяцев', '${priceOf(6000)}'], ['y', 'Год', '${priceOf(9900)}']].map((x) => ({ price: x[2],`,
    ],
    [
      "const r = { isFirst: !club,",
      `const r = { price: club ? '${priceOf(6000)}' : '${priceOf(4900)}', isFirst: !club,`,
    ],
  ];
  // #101 extends the payment board with the edition and this offer's actual components.
  const courseTerms = `<ul class="fine"><li>Первый выпуск · Курс · навсегда</li><li>Группа «Первый выпуск» · Сообщество · навсегда</li></ul><p class="fine">Доступ к перечисленным компонентам начинается после оплаты. В тестовом предложении сопровождение отсутствует.</p><p class="fine">Цена до скидки ${priceOf(4900)}. Материалы и сообщество ${priceOf(4900)}. Сопровождение ${priceOf(0)}.</p><details><summary>Оферта разовой покупки, редакция 1</summary></details>`;
  const courseConsent = (checked) =>
    courseTerms +
    `<label class="pcons"><input type="checkbox"${checked ? " checked" : ""}><span>Принимаю тестовую оферту разовой покупки, редакция 1</span></label>`;
  const prepayment =
    "После подтверждения предоплаты автоматические списания прекратятся. Уже отправленный платёж будет учтён по результату банка.";
  const clubTerms = [
    [
      '<button class="v4 {{ py.busyCls }}"',
      `<p class="fine">${prepayment}</p><button class="v4 {{ py.busyCls }}"`,
    ],
    [
      '<p class="fine">Оплачивая',
      `<p class="fine">При оплате сегодня клуб будет доступен до ${clubUntil} ${clubYear}.</p><p class="fine">Оплачивая`,
    ],
    ["Оплатить · " + priceOf(4900), "Оплатить · " + priceOf(6000)],
  ];
  const pay = (name, role, id, st, route, back, more = {}) => {
    const { state, text, ...rest } = more;
    return screen(
      name,
      role,
      role === null ? "guest" : "new",
      route,
      {
        tab: "home",
        stack: [{ s: "pay", id }],
        state: {
          pay: {
            id,
            st,
            period: "m",
            email: role ? role + "@example.test" : "",
            err: "",
            code: "",
            ...(state ?? {}),
          },
        },
        run: `comp.entryTitle=()=>${JSON.stringify(back)};` + (more.run ?? ""),
      },
      {
        text: [
          ...payText,
          ...(text ?? []),
          ...(id === "first" && ["form", "opening"].includes(st)
            ? [
                [
                  '<button class="v4 {{ py.busyCls }}"',
                  courseConsent(st === "opening") +
                    '<button class="v4 {{ py.busyCls }}"',
                ],
                [
                  '<p class="fine">Оплачивая, ты принимаешь <u>оферту</u></p>',
                  "",
                ],
              ]
            : []),
          ...(id === "first" && ["wait", "fail"].includes(st)
            ? [
                [
                  '<button class="btn {{ py.btnCls }}" onClick="{{ py.go }}">{{ py.btn }}</button>',
                  '<form class="pagain">' +
                    courseConsent(false) +
                    '<button class="btn {{ py.btnCls }}">{{ py.btn }}</button></form>',
                ],
              ]
            : []),
        ],
        widths: everywhere,
        ...rest,
      },
    );
  };
  const back = "Мои покупки";
  const order = (name, id, st, more) =>
    pay(
      name,
      id === "clubUnknown" ? "checking" : "new",
      id.startsWith("club") ? "club" : "first",
      st,
      `/orders/${orders[id]}?return=payment`,
      back,
      more,
    );
  // The order opens what this buyer has; its receipt and number stay below the design.
  const okTiles = (list) =>
    `const w=comp.payView.bind(comp);comp.payView=(o)=>w(Object.assign({},o,{tiles:${JSON.stringify(list)}.map((x)=>({label:x[0],[x[1]]:true,cls:x[2]||''}))}));`;
  const okNotes = (number) => [
    [
      '<button class="link" onClick="{{ py.home }}">На Главную</button>',
      `<button class="link">На Главную</button>${number ? "<details><summary>Принятие оферты · редакция 1</summary></details>" : ""}<p class="fine">Чек формируется</p>${number ? `<p class="fine">${number}</p>` : ""}`,
    ],
  ];
  const begin = {
    attemptId: "11111111-1111-4111-8111-111111111111",
    browserSecret: "A".repeat(43),
    botUrl: "https://t.me/example_test_bot?start=synthetic",
    confirmationCode: "d7e8f900",
  };
  const telegram = (state) => async (page) => {
    await page.route("**/telegram/begin", (r) => r.fulfill({ json: begin }));
    await page.route("**/telegram/status", (r) =>
      r.fulfill({
        json: { state, telegramId: state === "approved" ? "1234567890" : null },
      }),
    );
    // The confirmation screen now belongs exclusively to account linking.
    if (state === "approved" || state === "pending")
      await page.click("#telegram-link");
    else {
      if (new URL(page.url()).origin === process.env.DESIGN_ACCEPTED_WEB)
        await page.fill("#email", "guest@example.test");
      await page.click("#telegram-login");
    }
    await page.waitForSelector(
      {
        pending: "#telegram-step",
        approved: "#telegram-approved",
        expired: "#telegram-expired",
        cancelled: "#telegram-rejected",
        conflict: "#telegram-conflict",
      }[state] + ":not([hidden])",
    );
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.activeElement.blur());
  };
  // The legacy email screen is a secondary path in the bot-first entry.
  const chooseEmail = async (page) => {
    if (await page.locator("#email-login").isVisible())
      await page.click("#email-login");
  };
  // Both builds show the same instant even when opening the email step
  // takes longer in one of them. The real input debounce still runs.
  const freezeCodeTime = (page) =>
    page.clock.setFixedTime(new Date("2030-01-02T10:00:00Z"));
  const limited = (status) => async (page) => {
    await page.route("**/auth/request-code", (r) =>
      status ? r.fulfill({ status, json: { error: "x" } }) : r.abort(),
    );
    await chooseEmail(page);
    await page.fill("#email", "guest@example.test");
    await page.click("#email-form .btn-acc");
    await page.waitForSelector(
      status ? "#limited:not([hidden])" : "#offline:not([hidden])",
    );
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.activeElement.blur());
  };
  const psub = (html) =>
    `<p class="psub" style="text-align: center; align-self: center">${html}</p>`;
  const link = (text) => `<span class="link">${text}</span>`;
  const auth = (name, frame, act, data = {}) => ({
    name,
    role: ["auth-approved", "auth-wait"].includes(name) ? "empty" : null,
    route: "/account",
    board: "Auth",
    prepare: authScreen,
    widths: everywhere,
    text: [],
    data: { frame, ...data },
    act,
  });
  const messages = [
    auth("auth-wait", "Подтверждение", telegram("pending"), {
      add: [
        [
          ".h1",
          psub(
            "Сверь номер запроса <b>d7e8f900</b> в чате с ботом и подтверди его",
          ),
        ],
      ],
    }),
    auth("auth-approved", "Новое устройство", telegram("approved"), {
      texts: [
        ["Новое устройство", "Подключить Telegram"],
        ["Да, это я", "Подтвердить привязку"],
        ["Нет, выйти везде", "Нет, отменить"],
      ],
      drop: [".psub"],
      add: [[".h1", psub("Telegram ID <b>1234567890</b>. Это ты?")]],
    }),
    auth("auth-expired", "Код устарел", telegram("expired"), {
      texts: [
        ["Код устарел", "Запрос устарел"],
        ["Прислать новый", "Начать заново"],
      ],
      add: [[".btn", link("Войти по почте")]],
    }),
    auth("auth-rejected", "Telegram: «Это не я»", telegram("cancelled")),
    auth("auth-limited", "Много попыток", limited(429), {
      texts: [["Попробуй через 15 минут", "Попробуй через минуту"]],
      add: [[".btn", link("Войти по почте")]],
    }),
    auth("auth-offline", "Нет связи", limited(0)),
  ];
  const today = new Intl.DateTimeFormat("ru", {
    timeZone: "Europe/Moscow",
    day: "numeric",
    month: "long",
  }).format(new Date());
  // The consent seeded by orders.mjs crosses midnight in Moscow.
  const next = `Следующее списание ${priceOf(6000)} · 11 декабря 2031 (UTC)`;
  const club = {
    name: "club-subscription",
    supplement: termsLayout,
    role: "member",
    route: "/club",
    board: "SalesSubscription",
    prepare: clubScreen,
    widths: everywhere,
    themes: ["light"],
    text: [],
    data: {
      texts: [
        [
          "До 12 декабря",
          `До ${clubUntil}${clubYear === year.format(now) ? "" : " " + clubYear}`,
        ],
        ["[цена] в месяц", priceOf(6000) + " в месяц"],
      ],
      next,
      payments: [
        [true, "Клуб · 6 месяцев", today, priceOf(6000)],
        [false, "Первый выпуск", today, priceOf(4900)],
      ],
    },
    // The navigation around the page and the existing sections below the board are compared elsewhere.
    act: async (page) => {
      await checkClubCopy(page, "#renewal-state", next);
      await page.evaluate(() => {
        document
          .querySelectorAll(".side,.nav,.bars")
          .forEach((n) => n.remove());
        document.querySelector(".main").style.margin = "0";
        for (let n = document.querySelector("#tariffs"); n;) {
          const next = n.nextElementSibling;
          n.remove();
          n = next;
        }
      });
    },
  };
  // The community service answers with the same steps the prototype shows.
  const about = (name, design, view, { seen = false, act } = {}) =>
    screen(
      name,
      "learner",
      "learner",
      `/courses/${f.ids.courses.first}?published=1`,
      {
        tab: "courses",
        stack: [{ s: "course", id: "first" }],
        state: { tg: "none", welcome: false, group: "out", ...design },
        run: "delete comp.aboutVals",
      },
      {
        wait: 400,
        text: [...account("learner"), ["Просмотрено · 2:10", "Просмотрено"]],
        act: async (page) => {
          await page.unroute("**/steps").catch(() => {});
          const html = stepsFor(
            page,
            {
              linked: false,
              introduction: {
                text: "Две минуты о курсе",
                video: "https://example.test/welcome",
              },
              ...view,
              rows: [
                {
                  id: "11111111-1111-4111-8111-111111111111",
                  title: "Группа курса",
                  kind: "group",
                  state: view.state ?? "outside",
                  url: "https://t.me/c/1/1",
                },
              ],
            },
            { scope: "course", seen, navigation: "/courses/x/navigation" },
          );
          await page.route("**/steps", (r) =>
            r.fulfill({ contentType: "text/html; charset=utf-8", body: html }),
          );
          await page.reload();
          await page.waitForSelector(".about");
          await act?.(page);
        },
      },
    );
  const steps = [
    about("about-start", {}, { state: "preparing" }),
    about(
      "about-telegram",
      { welcome: true },
      { state: "preparing" },
      { seen: true },
    ),
    about(
      "about-group",
      { welcome: true, tg: "linked" },
      { linked: true },
      { seen: true },
    ),
    about(
      "about-pending",
      { welcome: true, tg: "linked", group: "pending" },
      { linked: true, state: "requested" },
      { seen: true },
    ),
    about(
      "about-done",
      { welcome: true, tg: "linked", group: "in" },
      { linked: true, state: "member" },
      { seen: true },
    ),
    about(
      "about-closed",
      { aboutOpen: { first: false } },
      { state: "preparing" },
      {
        act: async (page) => {
          await page.click(".abh");
          await page.mouse.move(0, 0);
          await page.evaluate(() => document.activeElement.blur());
        },
      },
    ),
    about(
      "about-opened",
      { welcome: true, tg: "linked", group: "in", aboutOpen: { first: true } },
      { linked: true, state: "member" },
      {
        seen: true,
        act: async (page) => {
          await page.click(".abmore");
          await page.mouse.move(0, 0);
          await page.evaluate(() => document.activeElement.blur());
        },
      },
    ),
  ];
  const payments = [
    pay(
      "pay-form",
      "new",
      "first",
      "form",
      "/offers/" + offers.first,
      "Первый выпуск",
    ),
    pay(
      "pay-form-guest",
      null,
      "first",
      "form",
      "/offers/" + offers.first,
      "Первый выпуск",
    ),
    pay(
      "pay-form-error",
      null,
      "first",
      "form",
      "/offers/" + offers.first,
      "Первый выпуск",
      {
        state: { email: "student@", err: "Проверь почту" },
        act: async (page) => {
          await page.fill("[name=email]", "student@");
          await page.click(".v4");
          await page.evaluate(() => {
            document.activeElement.blur();
            window.scrollTo(0, 0);
          });
        },
      },
    ),
    pay(
      "pay-opening",
      "new",
      "first",
      "opening",
      "/offers/" + offers.first,
      "Первый выпуск",
      {
        act: async (page) => {
          await page.check("[name=purchaseAcceptance]");
          await page.route("**/commerce/orders", () => {});
          await page.click(".v4");
          await page.mouse.move(0, 0);
        },
      },
    ),
    pay(
      "pay-form-club",
      "new",
      "club",
      "form",
      "/offers/" + offers.club6,
      "Клуб",
      {
        text: clubTerms,
        supplement: termsLayout,
        act: (page) =>
          checkClubCopy(
            page,
            '.pform > p.fine:has-text("После подтверждения предоплаты")',
            prepayment,
          ),
      },
    ),
    order("pay-wait", "awaiting", "wait"),
    order("pay-check", "unknown", "check"),
    order("pay-check-club", "clubUnknown", "check"),
    order("pay-slow", "unknown", "slow", {
      act: async (page) => {
        await page.evaluate(() => {
          for (const v of document.querySelectorAll("[data-payment-view]"))
            v.hidden = v.dataset.paymentView !== "slow";
        });
      },
    }),
    order("pay-off", "unknown", "off", {
      act: async (page) => {
        await page.evaluate(() => {
          for (const v of document.querySelectorAll("[data-payment-view]"))
            v.hidden = v.dataset.paymentView !== "offline";
        });
      },
    }),
    pay(
      "pay-duplicate",
      "bought",
      "first",
      "dup",
      `/orders/${orders.owned}`,
      back,
    ),
    order("pay-fail", "failed", "fail"),
    pay("pay-ok", "bought", "first", "ok", `/orders/${orders.issued}`, back, {
      run: okTiles([
        ["Группа", "iChat"],
        ["Навигация", "iPath"],
        ["Знания", "iBook"],
        ["Курс", "iDoc"],
      ]),
      text: okNotes(`Заказ ${orders.issued}`),
    }),
    pay(
      "pay-ok-club",
      "joined",
      "club",
      "ok",
      `/orders/${orders.clubIssued}?return=payment`,
      back,
      {
        run: okTiles([
          ["Клуб", "iDoc", "cur"],
          ["Чат", "iChat"],
          ["Старт", "iPath"],
          ["Эфир", "iLive"],
        ]),
        text: okNotes(),
        supplement: termsLayout,
      },
    ),
  ];
  const profile = (name, role, viewer) =>
    screen(
      name,
      role,
      viewer,
      "/account",
      {
        tab: "home",
        stack: [{ s: "profile" }],
        state: ["empty", "bought"].includes(role) ? unlinked : { tg: "linked" },
      },
      {
        supplement: centeredWorkspace,
        widths: everywhere,
        act: async (page) => {
          await page.evaluate(() => {
            document
              .querySelector(
                `[data-theme-choice=${matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"}]`,
              )
              .click();
            localStorage.clear();
            document.activeElement.blur();
          });
        },
      },
    );
  return [
    screen(
      "signin",
      null,
      "guest",
      "/account",
      { tab: "courses", stack: [{ s: "signin" }] },
      {
        widths: everywhere,
        text: signInText,
        act: async (page) => {
          await chooseEmail(page);
          await page.evaluate(() => document.activeElement.blur());
          await page.mouse.move(0, 0);
        },
      },
    ),
    screen(
      "signin-error",
      null,
      "guest",
      "/account",
      {
        tab: "courses",
        stack: [{ s: "signin" }],
        state: {
          email: "student@",
          emailErr: "Проверь адрес: в нём нет «@» или домена.",
        },
      },
      {
        text: signInText,
        act: async (page) => {
          await chooseEmail(page);
          await page.fill("#email", "student@");
          await page.click("#email-form .btn-acc");
          await page.evaluate(() => document.activeElement.blur());
        },
      },
    ),
    screen(
      "code",
      null,
      "guest",
      "/account",
      {
        tab: "courses",
        stack: [{ s: "signin" }, { s: "code" }],
        state: { email: "guest@example.test" },
      },
      {
        text: [["Отправить ещё раз · 0:42", "Отправить ещё раз · 1:00"]],
        act: async (page) => {
          await freezeCodeTime(page);
          await page.route("**/auth/request-code", (r) =>
            r.fulfill({ json: { ok: true } }),
          );
          await page.reload();
          await chooseEmail(page);
          await page.fill("#email", "guest@example.test");
          await page.click("#email-form .btn-acc");
          await page.waitForSelector("#code-step:not([hidden])");
          await page.evaluate(() => document.activeElement.blur());
        },
      },
    ),
    screen(
      "code-error",
      null,
      "guest",
      "/account",
      {
        tab: "courses",
        stack: [{ s: "signin" }, { s: "code" }],
        state: {
          email: "guest@example.test",
          code: "000000",
          codeErr: "Код не подошёл. Проверь письмо или запроси новый.",
        },
      },
      {
        text: [["Отправить ещё раз · 0:42", "Отправить ещё раз · 1:00"]],
        act: async (page) => {
          await freezeCodeTime(page);
          await page.route("**/auth/request-code", (r) =>
            r.fulfill({ json: { ok: true } }),
          );
          await page.route("**/auth/sign-in", (r) =>
            r.fulfill({ status: 401, json: { error: "invalid_code" } }),
          );
          await page.reload();
          await chooseEmail(page);
          await page.fill("#email", "guest@example.test");
          await page.click("#email-form .btn-acc");
          await page.waitForSelector("#code-step:not([hidden])");
          await page.fill("#code", "000000");
          await page.waitForSelector("#code-error:not([hidden])");
          await page.evaluate(() => document.activeElement.blur());
        },
      },
    ),
    ...messages,
    club,
    ...steps,
    ...payments,
    profile("profile-member", "member", "member"),
    profile("profile-bought", "bought", "bought"),
    profile("profile-new", "empty", "new"),
  ];
}
