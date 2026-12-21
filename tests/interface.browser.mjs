// Touch, keyboard and focus of the built pages in a real browser, over a synthetic API.
// usage: node tests/interface.browser.mjs [--out DIR] (after npm run build)
// The playwright package is taken from DESIGN_TOOLS and stays outside the product.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { parseArgs } from "node:util";
import { json, readJson, startWebFixture } from "./web-auth.fixture.ts";

const { values: args } = parseArgs({
  options: { out: { type: "string", default: ".evidence/interface" } },
});
const need = createRequire(
  join(process.env.DESIGN_TOOLS ?? ".", "package.json"),
);
const { chromium } = need("playwright");
await mkdir(args.out, { recursive: true });

const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
await test("desktop entry opens the bot with one press and signs in only on approval", async (t) => {
  const proof = { attemptId: id(146), browserSecret: "B".repeat(43) };
  const botUrl = "https://t.me/synthetic_example_bot?start=" + "a".repeat(32);
  let approved = false;
  let completed = 0;
  let request;
  const begin = Promise.withResolvers();
  const web = await startWebFixture(async (req, res) => {
    switch (req.url) {
      case "/api/v1/auth/telegram/begin":
        request = await readJson(req);
        await begin.promise;
        return json(res, 200, {
          ...proof,
          botUrl,
          confirmationCode: "00000000",
        });
      case "/api/v1/auth/telegram/status":
        assert.deepEqual(await readJson(req), proof);
        return json(
          res,
          200,
          approved
            ? { state: "approved", telegramId: "101010" }
            : { state: "pending", telegramId: null },
        );
      case "/api/v1/auth/telegram/complete":
        assert.deepEqual(await readJson(req), proof);
        assert.ok(approved);
        completed++;
        return json(
          res,
          200,
          { ok: true },
          { "Set-Cookie": "session=buyer; Path=/; HttpOnly" },
        );
      case "/api/v1/account":
        if (req.headers.cookie === "session=buyer")
          return json(res, 200, {
            accountId: "buyer",
            email: null,
            role: "buyer",
          });
        return json(res, 401, {});
      case "/api/v1/commerce/orders":
        return json(res, 200, []);
      case "/api/v1/auth/telegram/link":
        return json(res, 200, { telegramId: "101010" });
      default:
        return json(res, 404, {});
    }
  });
  t.after(web.close);
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 1280, height: 840 },
    locale: "ru-RU",
    recordVideo: {
      dir: join(args.out, "telegram-entry"),
      size: { width: 1024, height: 672 },
    },
  });
  t.after(async () => {
    await context.close();
    await browser.close();
  });
  await context.route("https://t.me/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "Synthetic private chat" }),
  );
  const page = await context.newPage();
  const scripts = Promise.withResolvers();
  await page.route("**/account.js", async (route) => {
    await scripts.promise;
    await route.continue();
  });
  const loaded = page.goto(web.url + "/account");
  const login = page.getByRole("button", { name: "Загружаем вход…" });
  try {
    await login.first().waitFor({ timeout: 3000 });
    assert.equal(await login.first().isDisabled(), true);
  } finally {
    scripts.resolve();
    await loaded;
  }
  assert.equal(await page.locator("#email").isVisible(), false);
  await page.screenshot({
    path: join(args.out, "telegram-choice.png"),
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Войти через Telegram" }).focus();
  const popup = context.waitForEvent("page", { timeout: 5000 });
  await page.keyboard.press("Enter");
  try {
    const busy = page.getByRole("button", { name: "Готовим ссылку…" });
    await busy.waitFor({ timeout: 3000 });
    assert.equal(await busy.isDisabled(), true);
    // Browsers require the new tab while the user gesture is still active.
    await popup;
  } finally {
    begin.resolve();
  }
  await page.locator("#telegram-bot").waitFor();
  const chat = await popup;
  await chat.waitForURL(botUrl, { timeout: 5000 });
  assert.equal(await chat.evaluate(() => window.opener === null), true);
  assert.equal(context.pages().length, 2);
  assert.deepEqual(request, { purpose: "login" });
  assert.equal(
    await page.locator("#telegram-bot").getAttribute("href"),
    botUrl,
  );
  assert.equal(await page.locator("#telegram-step canvas").count(), 0);
  assert.equal(await page.locator("#telegram-attempt").innerText(), "00000000");
  assert.equal((await page.locator("body").innerText()).includes(proof.browserSecret), false);
  assert.equal(completed, 0);
  await page.screenshot({ path: join(args.out, "telegram-link.png") });
  approved = true;
  await page.locator("#signed-in").waitFor({ timeout: 7000 });
  assert.equal(completed, 1);
  assert.equal(
    await page.locator("#account-email").innerText(),
    "Не подключена",
  );
  assert.equal(
    await page.getByRole("button", { name: "Отвязать Telegram" }).count(),
    0,
  );
  await page.screenshot({
    path: join(args.out, "telegram-profile.png"),
    animations: "disabled",
  });
});

async function telegramTabs(t, handler, options) {
  let index = 0;
  const web = await startWebFixture(async (req, res) => {
    switch (req.url) {
      case "/api/v1/auth/telegram/begin":
        index++;
        return json(res, 200, {
          attemptId: id(index),
          browserSecret: String(index).repeat(43),
          botUrl:
            "https://t.me/synthetic_example_bot?start=" +
            String(index).repeat(32),
          confirmationCode: "00000000",
        });
      case "/api/v1/account":
        return req.headers.cookie
          ? json(res, 200, { accountId: "buyer", email: null, role: "buyer" })
          : json(res, 401, {});
      case "/api/v1/commerce/orders":
        return json(res, 200, []);
      case "/api/v1/auth/telegram/link":
        return json(res, 200, { telegramId: "101010" });
      default:
        return handler(req, res);
    }
  });
  t.after(web.close);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext(options);
  const opened = Promise.withResolvers();
  await context.route("https://t.me/**", (route) => {
    opened.resolve(route.request().url());
    return route.fulfill({ status: 200, body: "Synthetic private chat" });
  });
  return {
    opened: opened.promise,
    context,
    url: web.url,
    async login() {
      const page = await context.newPage();
      await page.goto(web.url + "/account");
      await page.getByRole("button", { name: "Войти через Telegram" }).click();
      return page;
    },
  };
}

for (const nativeLock of [true, false])
  await test(
    "concurrent sign-ins in two tabs cannot overwrite the first session " +
      (nativeLock ? "using Web Locks" : "using the fallback"),
    async (t) => {
      const requests = [];
      const { promise, resolve } = Promise.withResolvers();
      const firstResponse = Promise.withResolvers();
      let arrived = 0;
      const tabs = await telegramTabs(t, async (req, res) => {
        if (req.url === "/api/v1/auth/telegram/status") {
          const { attemptId } = await readJson(req);
          if (++arrived === 2) resolve();
          await promise;
          return json(res, 200, {
            state: "approved",
            telegramId: attemptId === id(1) ? "101010" : "101011",
          });
        }
        if (req.url === "/api/v1/auth/telegram/complete") {
          requests.push(req.headers.cookie);
          if (req.headers.cookie)
            return json(res, 409, { error: "active_session" });
          await firstResponse.promise;
          return json(
            res,
            200,
            { ok: true },
            { "Set-Cookie": "session=buyer; Path=/; HttpOnly" },
          );
        }
        return json(res, 404, {});
      });
      if (!nativeLock)
        await tabs.context.addInitScript(() =>
          Object.defineProperty(navigator, "locks", { value: undefined }),
        );
      const pages = await Promise.all([tabs.login(), tabs.login()]);
      try {
        if (nativeLock) {
          await pages[0].waitForFunction(
            async () =>
              (await navigator.locks.query()).pending.some(
                (lock) => lock.name === "cabinet-sign-in",
              ),
            null,
            { timeout: 5000 },
          );
        } else {
          await Promise.any(
            pages.map((page) =>
              page.locator("#telegram-conflict").waitFor({ timeout: 5000 }),
            ),
          );
        }
      } finally {
        firstResponse.resolve();
      }
      const views = await Promise.all(
        pages.map(async (page) => {
          const view = page.locator(
            "#signed-in:visible, #telegram-conflict:visible",
          );
          await view.waitFor({ timeout: 5000 });
          return view.getAttribute("id");
        }),
      );
      if (nativeLock) assert.deepEqual(requests, [undefined, "session=buyer"]);
      else assert.deepEqual(requests, [undefined]);
      assert.deepEqual(views.sort(), ["signed-in", "telegram-conflict"]);
    },
  );

await test("controlled Telegram shows the command without opening a temporary tab", async (t) => {
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/auth/telegram/begin")
      return json(res, 200, {
        attemptId: id(1),
        browserSecret: "B".repeat(43),
        botUrl: "https://telegram.invalid/?start=synthetic",
        confirmationCode: "00000000",
      });
    if (req.url === "/api/v1/auth/telegram/status")
      return json(res, 200, { state: "pending", telegramId: null });
    return json(res, 401, {});
  }, { PLATFORM_CONTROLLED_TELEGRAM: "1" });
  t.after(web.close);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(web.url + "/account");
  let popups = 0;
  page.on("popup", () => popups++);
  await page.getByRole("button", { name: "Войти через Telegram" }).click();
  await page.getByText("/start synthetic").waitFor({ timeout: 3000 });
  assert.equal(popups, 0);
});

async function expectBot(tabs) {
  const opened = await Promise.race([
    tabs.opened,
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);
  assert.equal(
    opened,
    "https://t.me/synthetic_example_bot?start=" + "1".repeat(32),
  );
  return opened;
}

await test("blocked popup leaves the same login available by link", async (t) => {
  const tabs = await telegramTabs(t, (req, res) =>
    req.url === "/api/v1/auth/telegram/status"
      ? json(res, 200, { state: "pending", telegramId: null })
      : json(res, 404, {}),
  );
  await tabs.context.addInitScript(() => {
    window.open = () => null;
  });
  const page = await tabs.login();
  await page.locator("#telegram-bot").click({ timeout: 3000 });
  await expectBot(tabs);
  assert.equal(await page.locator("#telegram-step").isVisible(), true);
});

await test("mobile sign-in opens the bot and a lost cancellation retries only cancellation", async (t) => {
  let cancel = 0;
  let completed = 0;
  const tabs = await telegramTabs(
    t,
    (req, res) => {
      switch (req.url) {
        case "/api/v1/auth/telegram/status":
          return json(
            res,
            200,
            cancel
              ? { state: "approved", telegramId: "101010" }
              : { state: "pending", telegramId: null },
          );
        case "/api/v1/auth/telegram/cancel":
          return ++cancel === 1
            ? json(res, 503, {})
            : json(res, 200, { ok: true });
        case "/api/v1/auth/telegram/complete":
          completed++;
          return json(res, 200, { ok: true });
        default:
          return json(res, 404, {});
      }
    },
    { isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } },
  );
  const page = await tabs.login();
  await page.locator("#telegram-bot").waitFor();
  const opened = await expectBot(tabs);
  assert.equal(
    await page.locator("#telegram-bot").getAttribute("href"),
    opened,
  );
  await page.locator("#telegram-cancel").tap();
  await page.locator("#retry").waitFor({ timeout: 3000 });
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await page.locator("#retry").tap({ timeout: 3000 });
  await page
    .getByRole("button", { name: "Войти через Telegram" })
    .waitFor({ timeout: 4000 });
  assert.equal(completed, 0);
  assert.equal(cancel, 2);
});

await test("email entry remains available without Web Locks", async (t) => {
  const tabs = await telegramTabs(t, (req, res) => {
    if (req.url === "/api/v1/auth/request-code")
      return json(res, 200, { ok: true });
    if (req.url === "/api/v1/auth/sign-in")
      return json(
        res,
        200,
        { ok: true },
        { "Set-Cookie": "session=buyer; Path=/; HttpOnly" },
      );
    return json(res, 404, {});
  });
  const page = await tabs.context.newPage();
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "locks", { value: undefined }),
  );
  await page.goto(tabs.url + "/account");
  await page.locator("#email-login").click({ timeout: 2000 });
  await page.locator("#email").fill("buyer@example.test");
  await page.locator("#email-form button[type=submit]").click();
  await page.locator("#code").fill("123456");
  await page.locator("#signed-in").waitFor({ timeout: 5000 });
});

await test("approval can still be cancelled while another tab is finishing sign-in", async (t) => {
  let completed = 0,
    cancelled = 0;
  const tabs = await telegramTabs(t, (req, res) => {
    switch (req.url) {
      case "/api/v1/auth/telegram/status":
        return json(res, 200, { state: "approved", telegramId: "101010" });
      case "/api/v1/auth/telegram/complete":
        completed++;
        return json(res, 200, { ok: true });
      case "/api/v1/auth/telegram/cancel":
        cancelled++;
        return json(res, 200, { ok: true });
      default:
        return json(res, 404, {});
    }
  });
  const first = await tabs.context.newPage();
  await first.goto(tabs.url + "/account");
  await first.evaluate(
    () =>
      new Promise((locked) => {
        navigator.locks.request(
          "cabinet-sign-in",
          () =>
            new Promise((release) => {
              window.finishOtherSignIn = release;
              locked();
            }),
        );
      }),
  );
  const second = await tabs.login();
  await first.waitForFunction(
    async () => (await navigator.locks.query()).pending.length === 1,
    null,
    { timeout: 3000 },
  );
  await second.locator("#telegram-cancel").click({ timeout: 1500 });
  await first.evaluate(() => window.finishOtherSignIn());
  await second.locator("#email-step").waitFor({ timeout: 3000 });
  assert.equal(completed, 0);
  assert.equal(cancelled, 1);
});

await test("a guest enters a marked offer without an address or order and returns after chat approval", async (t) => {
  const offerId = id(400);
  const target = "/offers/" + offerId + "?source=autumn";
  let orders = 0;
  const tabs = await telegramTabs(t, (req, res) => {
    if (
      req.url === "/api/v1/courses/cabinet" &&
      req.headers.cookie === "session=buyer"
    )
      return json(res, 200, {
        email: null,
        author: false,
        club: { expires: null, previous: null },
        mine: 0,
        lives: false,
        navigator: false,
        courses: [],
      });
    if (req.url.startsWith("/api/v1/commerce/offers"))
      return json(res, 200, {
        offers: [
          {
            id: offerId,
            title: "Пример",
            amount: 15000,
            currency: "RUB",
            parts: [{ kind: "course", title: "Курс", days: null, id: id(401) }],
            methods: ["test"],
          },
        ],
        methods: ["test"],
      });
    if (req.url === "/api/v1/auth/telegram/status")
      return json(res, 200, { state: "approved", telegramId: "101010" });
    if (req.url === "/api/v1/auth/telegram/complete")
      return json(
        res,
        200,
        { ok: true },
        { "Set-Cookie": "session=buyer; Path=/; HttpOnly" },
      );
    return json(res, 404, {});
  });
  const page = await tabs.context.newPage();
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/commerce/")) orders++;
  });
  await page.goto(tabs.url + target);
  await page
    .getByRole("link", { name: /Войти и продолжить/ })
    .click({ timeout: 3000 });
  assert.equal(new URL(page.url()).searchParams.get("returnTo"), target);
  const reopened = page.waitForResponse(
    (r) => r.request().isNavigationRequest() && r.url() === tabs.url + target,
    { timeout: 5000 },
  );
  await page.getByRole("button", { name: "Войти через Telegram" }).click();
  assert.equal((await reopened).status(), 200);
  await page.waitForURL(tabs.url + target, { timeout: 5000 });
  await page
    .getByRole("button", { name: /Оплатить/ })
    .waitFor({ timeout: 3000 });
  assert.equal(
    await page.locator("form[data-offer]").getAttribute("data-offer"),
    offerId,
  );
  assert.equal(orders, 0);
  assert.ok((await tabs.context.cookies()).some((c) => c.name === "session"));
});

const course = id(1);
const guide = id(2);
const lesson = (n) => ({ id: id(100 + n), materialId: id(200 + n) });
const outline = () => [
  { id: id(11), title: "Подготовка", lessons: [1, 2, 3].map(lesson) },
  { id: id(12), title: "Запись", lessons: [lesson(4)] },
  { id: id(13), title: "Монтаж", lessons: [] },
  lesson(5),
];
const numbers = (entries) =>
  entries.map((e) =>
    "lessons" in e
      ? [e.title, ...e.lessons.map((l) => Number(l.id.slice(-3)) - 100)]
      : Number(e.id.slice(-3)) - 100,
  );
const start = [["Подготовка", 1, 2, 3], ["Запись", 4], ["Монтаж"], 5];

async function open(t, options = {}) {
  const state = {
    entries: options.entries ?? outline(),
    version: 1,
    saves: 0,
    sections: [
      {
        title: "Сначала",
        steps: [1, 2, 3].map((n) => ({ kind: "material", id: id(200 + n) })),
      },
      { title: "Потом", steps: [{ kind: "material", id: id(204) }] },
    ],
    refuse: false,
  };
  const guideView = () => ({
    id: guide,
    kind: "navigation",
    scope: null,
    version: state.version,
    draft: { title: "Навигация", sections: state.sections },
    published: null,
  });
  const web = await startWebFixture(async (req, res) => {
    const path = new URL(req.url, "http://api").pathname;
    if (path === "/api/v1/author")
      return json(res, 200, {
        accountId: "author",
        email: "author@example.test",
        role: "author",
      });
    if (path === "/api/v1/courses/cabinet")
      return json(res, 200, {
        email: "author@example.test",
        author: true,
        club: { expires: null, previous: null },
        mine: 0,
        lives: false,
        navigator: false,
        courses: [],
      });
    if (path === "/api/v1/courses/library")
      return json(res, 200, { courses: [], materials: [], purchases: [] });
    if (path === "/api/v1/courses/knowledge") {
      if (options.slow) await options.slow();
      return json(res, 200, {
        topics: options.topics ?? [],
        programmes: [{ id: course, title: "Подкаст" }],
        cards: [],
      });
    }
    if (path === "/api/v1/courses/live") return json(res, 200, { items: [] });
    if (path === "/api/v1/courses/club/guides") {
      const command = await readJson(req);
      if (command.action === "save") {
        state.version++;
        state.sections = command.draft.sections;
        return json(res, 200, guideView());
      }
      return json(res, 200, {
        guides: [guideView()],
        selections: [],
        targets: [1, 2, 3, 4].map((n) => ({
          kind: "material",
          id: id(200 + n),
          title: "Материал " + n,
          route: "/lessons/" + id(200 + n),
        })),
      });
    }
    if (path === "/api/v1/courses") {
      const command = await readJson(req);
      if (command.action === "save") {
        if (state.refuse) return json(res, 409, { error: "conflict" });
        assert.equal(command.version, state.version);
        state.saves++;
        state.version++;
        state.entries = command.entries;
        return json(res, 200, {
          id: course,
          title: "Подкаст",
          version: state.version,
          entries: state.entries,
          published: null,
          cover: "first",
        });
      }
      return json(res, 200, {
        course: {
          id: course,
          title: "Подкаст",
          version: state.version,
          entries: state.entries,
          published: null,
          cover: "first",
        },
        materials: Array.from({ length: 40 }, (_, i) => ({
          id: id(201 + i),
          title: "Урок " + (i + 1),
          version: 1,
          released: 1,
          generation: 0,
          open: false,
        })),
      });
    }
    return json(res, 404, { error: "not_found" });
  });
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: options.desktop
      ? { width: 1440, height: 900 }
      : { width: 390, height: 844 },
    hasTouch: !options.desktop,
    isMobile: !options.desktop,
    locale: "ru-RU",
  });
  await context.addCookies([
    { name: "session", value: "author", url: web.url },
  ]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  t.after(async () => {
    await browser.close();
    await web.close();
    assert.deepEqual(errors, []);
  });
  const touches = await context.newCDPSession(page);
  const touch = (type, x, y) =>
    touches.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: ["touchEnd", "touchCancel"].includes(type)
        ? []
        : [{ x, y, id: 1 }],
    });
  return { web, page, touch, state };
}
const row = (n) => `[data-id="${id(100 + n)}"]`;
const moduleCard = (n) => `[data-id="${id(10 + n)}"]`;
const handle = (item) => `${item} [data-handle]`;
const middle = (box) => [box.x + box.width / 2, box.y + box.height / 2];
// Carries a handle to a part of another element, as a finger does.
async function carry({ page, touch }, from, to, part = 0.5, end = "touchEnd") {
  const source = page.locator(from).first();
  await source.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const [x, y] = middle(await source.boundingBox());
  const box = await page.locator(to).first().boundingBox();
  const aim = box.y + box.height * part;
  await touch("touchStart", x, y);
  for (let step = 1; step <= 8; step++)
    await touch("touchMove", x, y + ((aim - y) * step) / 8);
  if (end !== "hold") await touch(end);
}
async function opened(setup, path = "/author/courses/" + course) {
  await setup.page.goto(setup.web.url + path, { waitUntil: "load" });
  return setup;
}
// A saved move draws the page again with the new version.
const saved = (setup, version) =>
  setup.page.waitForSelector(`#editor[data-version="${version}"]`);
// Nothing is held or marked once a touch is over.
const released = (page) =>
  page.waitForFunction(() => !document.querySelector(".drag,.over"));

await test("a finger moves a lesson inside its module, to another one and out of it", async (t) => {
  const setup = await opened(await open(t));
  const { state } = setup;
  await carry(setup, handle(row(1)), row(2), 0.8);
  await saved(setup, 2);
  assert.deepEqual(numbers(state.entries)[0], ["Подготовка", 2, 1, 3]);
  await carry(setup, handle(row(3)), row(2), 0.2);
  await saved(setup, 3);
  assert.deepEqual(numbers(state.entries)[0], ["Подготовка", 3, 2, 1]);
  // The last place of a list is reachable.
  await carry(setup, handle(row(3)), row(1), 0.8);
  await saved(setup, 4);
  assert.deepEqual(numbers(state.entries)[0], ["Подготовка", 2, 1, 3]);
  await carry(setup, handle(row(2)), row(4), 0.8);
  await saved(setup, 5);
  assert.deepEqual(numbers(state.entries)[1], ["Запись", 4, 2]);
  await carry(setup, handle(row(4)), moduleCard(3) + " [data-list]");
  await saved(setup, 6);
  assert.deepEqual(numbers(state.entries)[2], ["Монтаж", 4]);
  await carry(setup, handle(row(4)), row(5), 0.2);
  await saved(setup, 7);
  assert.deepEqual(numbers(state.entries), [
    ["Подготовка", 1, 3],
    ["Запись", 2],
    ["Монтаж"],
    4,
    5,
  ]);
  const shown = await setup.page
    .locator("#editor [data-material]")
    .evaluateAll((rows) =>
      rows.map((r) => Number(r.dataset.id.slice(-3)) - 100),
    );
  assert.deepEqual(shown, [1, 3, 2, 4, 5]);
});

await test("a finger moves a whole module over the lessons of another one", async (t) => {
  const setup = await opened(await open(t));
  await carry(setup, handle(moduleCard(2)), row(1), 0.2);
  await saved(setup, 2);
  assert.deepEqual(
    numbers(setup.state.entries).map((e) => e[0] ?? e),
    ["Запись", "Подготовка", "Монтаж", 5],
  );
  assert.deepEqual(numbers(setup.state.entries)[0], ["Запись", 4]);
});

await test("a row dropped between two cards lands between them", async (t) => {
  const setup = await opened(await open(t));
  const { page, touch, state } = setup;
  const gap = async () => {
    const card = await page.locator(moduleCard(2)).boundingBox();
    return card.y - 5;
  };
  const toGap = async (from) => {
    await page
      .locator(moduleCard(2))
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
    const [x, y] = middle(await page.locator(from).first().boundingBox());
    const aim = await gap();
    await touch("touchStart", x, y);
    for (let step = 1; step <= 8; step++)
      await touch("touchMove", x, y + ((aim - y) * step) / 8);
    await touch("touchEnd");
  };
  await toGap(handle(row(1)));
  await saved(setup, 2);
  assert.deepEqual(numbers(state.entries), [
    ["Подготовка", 2, 3],
    1,
    ["Запись", 4],
    ["Монтаж"],
    5,
  ]);
  await toGap(handle(moduleCard(3)));
  await saved(setup, 3);
  assert.deepEqual(numbers(state.entries), [
    ["Подготовка", 2, 3],
    1,
    ["Монтаж"],
    ["Запись", 4],
    5,
  ]);
});

await test("a held row shows itself and its new place, and a cancelled touch changes nothing", async (t) => {
  const setup = await opened(await open(t));
  const { page, touch, state } = setup;
  await carry(setup, handle(row(1)), row(3), 0.2, "hold");
  assert.deepEqual(
    await page
      .locator(".drag,.over")
      .evaluateAll((els) =>
        els.map(
          (el) =>
            el.dataset.id.slice(-3) +
            (el.classList.contains("drag") ? " held" : " place"),
        ),
      ),
    ["101 held", "103 place"],
  );
  await page.screenshot({ path: join(args.out, "touch-course.png") });
  await touch("touchCancel");
  await released(page);
  // A tap, a trembling finger and a return to the same place are not moves.
  const box = await page.locator(handle(row(2))).boundingBox();
  const [x, y] = middle(box);
  // The place for a finger is larger than the mark.
  for (const [dx, dy] of [
    [-20, 0],
    [15, 0],
    [0, -20],
    [0, 20],
  ])
    assert.equal(
      await page.evaluate(
        ([px, py]) =>
          document
            .elementFromPoint(px, py)
            ?.closest("[data-handle]")
            ?.closest("[data-id]")?.dataset.id,
        [x + dx, y + dy],
      ),
      id(102),
      `${dx} ${dy}`,
    );
  await touch("touchStart", x, y);
  await touch("touchMove", x + 2, y + 3);
  await touch("touchEnd");
  await carry(setup, handle(row(2)), row(2), 0.6);
  await carry(setup, handle(row(2)), row(1), 0.8);
  await carry(setup, handle(row(2)), row(3), 0.2);
  // Nothing of the editor lies under the finger.
  await carry(setup, handle(row(2)), ".ebar");
  await released(page);
  // A later move is the first one to be saved.
  await carry(setup, handle(row(1)), row(2), 0.8);
  await saved(setup, 2);
  assert.equal(state.saves, 1);
  assert.deepEqual(numbers(state.entries), [
    ["Подготовка", 2, 1, 3],
    ...start.slice(1),
  ]);
});

await test("the page scrolls under a finger beside the handle and at the edge while a row is held", async (t) => {
  const long = [
    {
      id: id(11),
      title: "Подготовка",
      lessons: Array.from({ length: 30 }, (_, i) => lesson(i + 1)),
    },
  ];
  const setup = await opened(await open(t, { entries: long }));
  const { page, touch, state } = setup;
  await page
    .locator(row(3))
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  const before = await page.evaluate(() => scrollY);
  const title = await page.locator(row(3) + " .rtt").boundingBox();
  await touch("touchStart", title.x + 8, title.y + 8);
  for (let step = 1; step <= 10; step++)
    await touch("touchMove", title.x + 8, title.y + 8 - step * 20);
  await touch("touchEnd");
  await page.waitForFunction((y) => scrollY > y + 80, before);

  await page
    .locator(row(1))
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  const [x, y] = middle(await page.locator(handle(row(1))).boundingBox());
  const from = await page.evaluate(() => scrollY);
  await touch("touchStart", x, y);
  await touch("touchMove", x, y + 30);
  await touch("touchMove", x, 820);
  // The finger stands still and the list goes on.
  await page.waitForFunction((top) => scrollY > top + 600, from);
  await touch("touchMove", x, 500);
  await touch("touchEnd");
  await saved(setup, 2);
  assert.equal(state.saves, 1);
  const order = numbers(state.entries)[0].slice(1);
  assert.ok(order.indexOf(1) > 8, String(order));
  assert.equal(order.length, 30);

  // A row taken at the edge keeps the page still on its way back from there.
  await page.locator(row(20)).evaluate((el) => {
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 715);
  });
  const [edgeX, edgeY] = middle(
    await page.locator(handle(row(20))).boundingBox(),
  );
  assert.ok(edgeY > 725 && edgeY < 767, String(edgeY));
  const still = await page.evaluate(() => scrollY);
  await touch("touchStart", edgeX, edgeY);
  await touch("touchMove", edgeX, edgeY - 10);
  await page.waitForSelector(".drag");
  await page.evaluate(async () => {
    for (let frame = 0; frame < 20; frame++)
      await new Promise(requestAnimationFrame);
  });
  assert.equal(await page.evaluate(() => scrollY), still);
  await touch("touchCancel");
  await released(page);
});

await test("a refused move returns the confirmed order", async (t) => {
  const setup = await opened(await open(t));
  setup.state.refuse = true;
  await carry(setup, handle(row(1)), row(3), 0.8);
  await setup.page.getByText("Загрузить сохранённую программу").waitFor();
  const shown = await setup.page
    .locator(moduleCard(1) + " [data-material]")
    .evaluateAll((rows) =>
      rows.map((r) => Number(r.dataset.id.slice(-3)) - 100),
    );
  assert.deepEqual(shown, [1, 2, 3]);
});

await test("the keyboard and the mouse keep moving rows", async (t) => {
  const setup = await opened(await open(t, { desktop: true }));
  const { page, state } = setup;
  await page.locator(handle(row(1))).focus();
  await page.keyboard.press("ArrowDown");
  await saved(setup, 2);
  assert.deepEqual(numbers(state.entries)[0], ["Подготовка", 2, 1, 3]);
  await page.waitForFunction(
    (moved) =>
      document.activeElement?.closest("[data-id]")?.dataset.id === moved,
    id(101),
  );
  await page.keyboard.press("ArrowUp");
  await saved(setup, 3);
  assert.deepEqual(numbers(state.entries), start);
  await page.locator(handle(row(2))).dragTo(page.locator(row(1)), {
    targetPosition: { x: 60, y: 4 },
  });
  await saved(setup, 4);
  assert.deepEqual(numbers(state.entries)[0], ["Подготовка", 2, 1, 3]);
});

await test("the author previews unsaved navigation and returns to the same draft", async (t) => {
  const { page } = await opened(await open(t), "/author/guides/" + guide);
  const title = page.getByRole("textbox", { name: "Название", exact: true });
  await title.fill("Новый порядок");
  await page.getByRole("button", { name: "Как ученик" }).click();
  assert.equal(await title.isVisible(), false);
  assert.equal(
    await page.getByRole("button", { name: "Опубликовать" }).count(),
    0,
  );
  assert.equal(
    await page.getByRole("heading", { name: "Новый порядок" }).isVisible(),
    true,
  );
  await page.getByRole("button", { name: "Правка" }).click();
  assert.equal(await title.inputValue(), "Новый порядок");
  assert.equal(await title.isVisible(), true);
});

await test("the author can return to learning from the phone and tablet menus", async (t) => {
  const { page } = await opened(await open(t));
  for (const width of [390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    const learning = page.getByRole("link", { name: "Обучение", exact: true });
    assert.equal(await learning.isVisible(), true);
    assert.equal(await learning.getAttribute("href"), "/");
  }
});

await test("a finger moves sections and steps of a navigation; a tap keeps its menu and the keyboard its order", async (t) => {
  const setup = await opened(await open(t), "/author/guides/" + guide);
  const { page, state } = setup;
  const mark = (key, n) => `:nth-match([data-row="${key}"], ${n})`;
  const grip = (key, n) => `${mark(key, n)} > .menu.hdl summary`;
  const sectionGrip = (n) =>
    `:nth-match([data-row="section"], ${n}) > .erow .menu.hdl summary`;
  const save = async () => {
    const reply = page.waitForResponse(
      (response) => response.request().method() === "POST",
    );
    await page.locator("[data-save]").click();
    assert.equal((await reply).status(), 200);
    return state.sections.map((s) => [
      s.title,
      ...s.steps.map((step) => Number(step.id.slice(-3)) - 200),
    ]);
  };
  await carry(setup, grip("s0", 1), mark("s0", 3), 0.6);
  assert.equal(await page.locator("details.menu[open]").count(), 0);
  assert.deepEqual(await save(), [
    ["Сначала", 2, 3, 1],
    ["Потом", 4],
  ]);
  await carry(setup, sectionGrip(2), mark("s0", 1), 0.2);
  assert.deepEqual(await save(), [
    ["Потом", 4],
    ["Сначала", 2, 3, 1],
  ]);
  // A finger that trembles at the edge of a row does not move it.
  await page
    .locator(mark("s1", 1))
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  const [edgeX] = middle(await page.locator(grip("s1", 1)).boundingBox());
  const first = await page.locator(mark("s1", 1)).boundingBox();
  const bottom = first.y + first.height - 3;
  await setup.touch("touchStart", edgeX, bottom);
  await setup.touch("touchMove", edgeX, bottom + 5);
  await setup.touch("touchMove", edgeX, bottom + 8);
  await setup.touch("touchEnd");
  await released(page);
  assert.deepEqual(await save(), [
    ["Потом", 4],
    ["Сначала", 2, 3, 1],
  ]);
  // A short carry back to its place does not open the menu of the handle.
  const [shortX, shortY] = middle(
    await page.locator(grip("s1", 2)).boundingBox(),
  );
  await setup.touch("touchStart", shortX, shortY);
  await setup.touch("touchMove", shortX, shortY + 10);
  await page.waitForSelector(".drag");
  await page.evaluate(() => {
    window.clicked = new Promise((done) =>
      window.addEventListener("click", () => done("click"), {
        capture: true,
        once: true,
      }),
    );
  });
  await setup.touch("touchEnd");
  await released(page);
  await page.evaluate(() => window.clicked);
  assert.equal(await page.locator("details.menu[open]").count(), 0);
  // A longer carry leaves no click behind, and the next tap is a tap.
  await setup.touch("touchStart", shortX, shortY);
  for (const shift of [10, 24])
    await setup.touch("touchMove", shortX, shortY + shift);
  await page.waitForSelector(".drag");
  await setup.touch("touchEnd");
  await released(page);
  // A finger returns to the handle after the drag. Scrolling may now put a
  // different row under the old coordinates. Check which menu opens, too.
  await page.waitForTimeout(120);
  assert.equal(await page.locator("details.menu[open]").count(), 0);
  const step = page.locator(mark("s1", 2));
  await step.locator(":scope > .menu.hdl summary").tap();
  const menu = step.locator(":scope > details.menu[open]");
  await menu.waitFor({ timeout: 5000 });
  await menu.locator("summary").tap();
  await page.waitForFunction(
    () => !document.querySelector("details.menu[open]"),
  );
  // The line shows the side where the row comes.
  for (const [from, to, side, part] of [
    [1, 2, "over end", 0.8],
    [3, 2, "over", 0.2],
  ]) {
    await carry(setup, grip("s1", from), mark("s1", to), part, "hold");
    assert.equal(
      await page
        .locator(mark("s1", to))
        .evaluate((el) =>
          [...el.classList].filter((c) => c !== "erow").join(" "),
        ),
      side,
    );
    if (side === "over end")
      await page.screenshot({ path: join(args.out, "touch-navigation.png") });
    await setup.touch("touchCancel");
    await released(page);
  }
  await page.locator(grip("s1", 3)).tap();
  await page.locator("details.menu[open]").getByText("Выше").tap();
  await page.locator(grip("s1", 1)).focus();
  await page.keyboard.press("ArrowDown");
  assert.deepEqual(await save(), [
    ["Потом", 4],
    ["Сначала", 1, 2, 3],
  ]);
});

await test("a mouse moves the steps of a navigation to both sides", async (t) => {
  const setup = await opened(
    await open(t, { desktop: true }),
    "/author/guides/" + guide,
  );
  const { page } = setup;
  const steps = () =>
    page
      .locator('[data-row="s0"] .rtt')
      .evaluateAll((els) => els.map((el) => el.textContent.slice(-1)).join(""));
  const row = (n) => page.locator('[data-row="s0"]').nth(n);
  await row(0)
    .locator(".menu.hdl summary")
    .dragTo(row(2), {
      targetPosition: { x: 60, y: 45 },
    });
  assert.equal(await steps(), "231");
  await row(2)
    .locator(".menu.hdl summary")
    .dragTo(row(0), {
      targetPosition: { x: 60, y: 8 },
    });
  assert.equal(await steps(), "123");
});

await test("topic search opens without focusing the input and preserves the format", async (t) => {
  const title = "Запись голоса в домашних условиях без отдельной студии";
  const topics = ["Монтаж", "Клуб", "Звук", "Свет", "Город", "Практика", title];
  const { page } = await opened(
    await open(t, { topics }),
    "/courses/library?type=video",
  );
  await page.locator('[data-open-sheet="topics"]').click();
  const sheet = page.locator("#topics");
  assert.ok(await sheet.locator("button:focus").count());
  await sheet.getByRole("searchbox").fill("голос");
  assert.deepEqual(await sheet.getByRole("link").allTextContents(), ["Все темы", title]);
  await sheet.getByText(title).click();
  await page.waitForURL((u) => u.searchParams.get("topic") === title);
  assert.equal(new URL(page.url()).searchParams.get("type"), "video");
  assert.equal(await sheet.isVisible(), false);
  assert.equal(await page.locator(".main").evaluate((e) => e.inert), false);
});

await test("a choice in the filters keeps the focus on itself, whatever else is chosen", async (t) => {
  let wait = null;
  const setup = await opened(
    await open(t, { slow: () => wait }),
    "/courses/library",
  );
  const { page } = setup;
  await page.locator('[data-open-sheet="filters"]').click();
  const sheet = page.locator("#filters");
  const chosen = () =>
    page.evaluate(() => document.activeElement?.textContent?.trim());
  const pick = async (group, label, query) => {
    await sheet
      .locator(".fs", { hasText: group })
      .getByText(label, { exact: true })
      .focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction((q) => location.search.includes(q), query);
  };
  await pick("Тип", "Видео", "type=video");
  assert.equal(await chosen(), "Видео");
  await pick("Доступ", "Бесплатные", "access=open");
  assert.equal(await chosen(), "Бесплатные");
  await pick("Мои материалы", "Полученные", "filter=received");
  assert.equal(await chosen(), "Полученные");
  await pick("Курс", "Подкаст", "course=" + course);
  assert.equal(await chosen(), "Подкаст");
  // Tab goes on from the choice.
  await page.keyboard.press("Tab");
  assert.equal(await chosen(), "Все");
  assert.equal(
    await page.evaluate(
      () =>
        document.activeElement.closest(".fs").querySelector(".fl").textContent,
    ),
    "Доступ",
  );
  // A return to «Все» stays in its group.
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => !location.search.includes("access"));
  assert.equal(await chosen(), "Все");
  assert.equal(
    await page.evaluate(
      () =>
        document.activeElement.closest(".fs").querySelector(".fl").textContent,
    ),
    "Доступ",
  );
  // So does a repeated choice of the same value.
  const again = page.waitForResponse(/courses\/library/);
  await sheet.getByText("Видео", { exact: true }).focus();
  await page.keyboard.press("Enter");
  await again;
  await page.waitForFunction(() => document.activeElement !== document.body);
  assert.equal(await chosen(), "Видео");
  // A browser that does not focus a tapped link gets the focus on the choice.
  let release;
  wait = new Promise((done) => (release = done));
  await sheet.getByText("Видео", { exact: true }).click();
  await page.evaluate(() => document.activeElement.blur());
  release();
  wait = null;
  await page.waitForFunction(
    () => document.activeElement?.textContent === "Видео",
  );
  // A reader who moved on while the list was loading stays where they are.
  wait = new Promise((done) => (release = done));
  await sheet.getByText("Тексты", { exact: true }).focus();
  await page.keyboard.press("Enter");
  await sheet.locator("[data-close-sheet]").focus();
  release();
  wait = null;
  await page.waitForFunction(() => location.search.includes("type=text"));
  assert.match(await chosen(), /^Показать/);
  await page.screenshot({ path: join(args.out, "filters.png") });
  // The list arrives after the sheet was closed: the opener drawn again has the focus.
  wait = new Promise((done) => (release = done));
  await sheet.getByText("Видео", { exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  release();
  wait = null;
  await page.waitForFunction(() => location.search.includes("type=video"));
  assert.equal(
    await page.evaluate(() =>
      document.activeElement.getAttribute("aria-label"),
    ),
    "Фильтры",
  );
  // Or the reader already types in the search.
  await page.locator('[data-open-sheet="filters"]').click();
  wait = new Promise((done) => (release = done));
  await sheet.getByText("Тексты", { exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  await page.locator(".search").pressSequentially("звук");
  release();
  wait = null;
  await page.waitForFunction(() => location.search.includes("type=text"));
  await page.keyboard.type("!");
  assert.equal(await page.locator(".search").inputValue(), "звук!");
});

// A learner's course: a lesson outside modules, two modules and long titles.
const learner = id(30);
const lessonTitles = [
  "Как проходить курс и что приготовить до первого урока",
  "Портрет слушателя по трём настоящим разговорам",
  "Первый дубль: записать себя и спокойно это послушать",
  "Как выбрать комнату и убрать эхо без поролона на стенах",
  "Что делать, если запись оборвалась на середине разговора",
  "Итог курса: твой план на следующий сезон",
];
async function openCourse(t, { funnel = false, authorChat, membership = false, community, withTopics = false, additionalCourses = [], withCover = false, secondCourse = false, longChapter = false, author = false, preview = false, flat = false, rich = false, shortLesson, ...options } = {}) {
  const state = {
    done: new Set([1]),
    saved: new Set(),
    failMark: false,
    failLibrary: false,
    lives: [],
    membership,
    author,
  };
  const place = (n) => ({ id: id(300 + n), materialId: id(400 + n) });
  const entries = flat
    ? [1, 2, 3, 4, 5, 6].map(place)
    : [
        place(1),
        {
          id: id(31),
          title: "Замысел: о чём говорить и для кого",
          lessons: (longChapter ? [2, ...Array.from({ length: 10 }, (_, i) => i + 7), 3] : [2, 3]).map(place),
        },
        {
          id: id(32),
          title: "Запись дома: чистый звук и ровный свет без студии",
          lessons: [4, 5].map(place),
        },
        place(6),
      ];
  const path = (n) => `/courses/${learner}/lessons/${id(400 + n)}`;
  const programme = () => ({
    id: learner,
    title: "Подкаст и видео с нуля: от идеи выпуска до постоянной аудитории",
    entries,
    materials: (longChapter ? [...lessonTitles, ...Array.from({length:10}, (_,i)=> "Упражнение " + (i+1) + " по работе со звуком")] : lessonTitles).map((title, i) => ({
      id: id(401 + i),
      ...(rich && i === 0 ? {route:path(1) + "#video-" + id(501)} : {}),
      ...(rich && i === 0 ? {fact:{kind:"text",excerpt:null,files:[],minutes:1,publishedAt:"2026-12-01T10:00:00.000Z",seconds:null,position:0,topic:null,image:null}} : {}),
      title,
      open: true,
      completed: state.done.has(i + 1),
    })),
    full: true,
    cover: "first",
    progress: {
      done: state.done.size,
      total: 6,
      completedAt: null,
      visitedAt: "2026-12-01T10:00:00.000Z",
      newLessons: [],
      missing: null,
      resume: {
        id: id(403),
        title: lessonTitles[2],
        open: true,
        route: path(3),
      },
    },
  });
  const web = await startWebFixture(async (req, res) => {
    const url = new URL(req.url, "http://api").pathname;
    if (state.draft && author && url === "/api/v1/author")
      return json(res,200,{accountId:"author",email:"author@example.test",role:"author"});
    if (state.draft && url === "/api/v1/materials") {
      const command = await readJson(req);
      const draft = state.draft;
      if (command.action === "read") return json(res,200,{draft,usages:[]});
      if (command.action === "edit") {
        const block = draft.blocks.find(b => b.id === command.blockId);
        if (command.body.cover && draft.blocks.some(b => b !== block && b.body.cover))
          return json(res,409,{error:"cover_exists"});
        block.body = command.body;
        block.version++;
        return json(res,200,{draft});
      }
    }
    const lesson = Number(
      /lessons\/[0-9a-f-]*(\d{2})(?:\/|$)/.exec(url)?.[1] ?? 0,
    );
    if (community && url === "/api/v1/community/club")
      return json(res, 200, community);
    if (url === "/api/v1/courses/cabinet")
      return json(res, 200, {
        email: "learner@example.test",
        author: state.author,
        club: { expires: null, previous: null, ...(state.membership ? { lifetime: true } : {}) },
        mine: 0,
        lives: true,
        navigator: false,
        courses: [
          {
            id: learner,
            title: "Подкаст и видео с нуля",
            cover: "first",
            modules: 2,
            lessons: 6,
            club: false,
            updated: false,
            progress: programme().progress,
            stopped: null,
          },
          ...additionalCourses,
          ...(secondCourse ? [{
            id: id(799), title: "Звук", cover: "first", modules: 1, lessons: 4,
            club: false, updated: false, stopped: null,
          }] : []),
        ],
      });
    if (url === "/api/v1/account")
      return json(res, 200, {
        accountId: "learner",
        email: "learner@example.test",
        role: "buyer",
      });
    if (url === "/api/v1/courses" || url === "/api/v1/commerce/orders")
      return json(res, 200, []);
    if (url === "/api/v1/courses/library") {
      if (state.failLibrary) return json(res, 503, { error: "unavailable" });
      return json(res, 200, { courses: [], materials: [], purchases: [],
        botFiles: funnel ? [{id:"a".repeat(64),title:"План выпуска",content:"Запись"}] : [] });
    }
    if (url === "/api/v1/courses/knowledge")
      return json(res, 200, { topics: withTopics ? ["Монтаж","Звук"] : [], programmes: [], cards: preview ? lessonTitles.map((title,i)=>({
        fact: withTopics || (withCover && i === 0) ? {
          kind: "video", excerpt: "Описание записи", files: [], minutes: 1,
          publishedAt: null, seconds: 60, position: 0, topic: withTopics ? (i<2?"Монтаж":"Звук") : null, image: id(901),
        } : undefined,
        title,id:id(401+i),route:path(i+1),saved:state.saved.has(i+1),course:null,
        open:true,recent:null,repeat:null,funnel:funnel && !i,
        received:funnel && !i ? [{source:"sample",active:true,expires:null,renewable:false}] : [],
      })) : [] });
    if (url === "/api/v1/courses/live") return json(res, 200, { items: state.lives });
    if (url.endsWith("/progress")) {
      const body = await readJson(req);
      if (!("completed" in body)) return json(res, 200, { visitId: id(1) });
      if (state.failMark) return json(res, 500, { error: "unavailable" });
      state.done[body.completed ? "add" : "delete"](lesson);
      return json(res, 200, {});
    }
    if (url.endsWith("/bookmark")) {
      const { saved } = await readJson(req);
      state.saved[saved ? "add" : "delete"](lesson);
      return json(res, 200, { saved });
    }
    if (lesson)
      return json(res, 200, {
        programme: funnel ? null : programme(),
        received: funnel ? [{at:"2026-03-01",personal:false}] : [],
        material: {
          id: id(400 + lesson),
          title: funnel ? "Как записать первый выпуск подкаста дома" : lessonTitles[lesson - 1],
          blocks: rich ? [
            {kind:"text", style:"markdown", text:"> [!note]+ О занятии\n> Введение\n\n[К заданию](#задание)"},
            {kind:"text",style:"markdown",text:"Запись урока"},
            {kind:"text", style:"step", text:"Как записать звук?"},
            {kind:"text", style:"markdown", text:"## Ответ\n\n- [Справка](https://example.org/)\n\n~~~js\nlet n = 1\n~~~"},
            {kind:"image", text:"Схема", assetId:id(900)},
            {kind:"text", style:"markdown", text:"## Задание\n\nПопробуй сам."},
          ].map((body,i)=>({body,id:id(500+i),version:1,alternatives:[]})) : Array.from({ length: lesson === shortLesson ? 1 : 12 }, (_, i) => ({
            id: id(500 + i),
            version: 1,
            body: {
              kind: "text",
              style: "paragraph",
              text: "Запиши короткую пробу и послушай её на другой день. ".repeat(
                4,
              ),
            },
            alternatives: [],
          })),
        },
        author: false,
        completed: state.done.has(lesson),
        saved: state.saved.has(lesson),
      });
    if (url === "/api/v1/courses/" + learner)
      return json(res, 200, { ...programme(), author: false });
    return json(res, 404, { error: "not_found" });
  }, { CLUB_AUTHOR_CHAT: authorChat ?? "", STAND_SERVER_PREVIEW: preview ? "1" : "0",
    STAND_RECORDING_LINKS: JSON.stringify(rich ? {[id(501)]:{
      material:id(401),publishedAt:"2026-12-01T10:00:00.000Z",url:"https://example.org/lesson",
      digest:createHash("sha256").update("Запись урока").digest("hex"),
      chapters:[{start:75,title:"Настройки"}]
    }} : {}) });
  const browser = await chromium.launch(
    process.env.CHROME ? { executablePath: process.env.CHROME } : {},
  );
  t.after(async () => {
    await browser.close();
    await web.close();
  });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    ...options,
  });
  await context.addCookies([{ name: "learner", value: "1", url: web.url }]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  return {
    page,
    context,
    state,
    path,
    go: (to) => page.goto(web.url + to),
    programme: `/courses/${learner}?published=1`,
  };
}
test("studio overview filters by touch and pages recordings from the keyboard", async t => {
  const { page, state, go } = await openCourse(t, {preview:true, hasTouch:true});
  state.saved.add(1);
  state.lives = [1,2,3].map(n => ({
    id:id(600+n), courseId:null, title:"Запись "+n, at:"2026-01-0"+n+"T10:00:00Z",
    link:"https://example.test/live", version:1, announced:true, started:true,
    materials:[id(400+n)], remind:false,
  }));
  await go("/");
  page.setDefaultTimeout(4000);
  const library = page.locator(".libraryBlock");
  await library.locator('[data-library="saved"]').tap();
  const saved = library.locator(".libItem:visible");
  assert.equal(await saved.count(),1);
  await saved.locator(".libMark").tap();
  await library.locator(".empty").waitFor();
  assert.equal(await saved.count(),0);
  assert.equal(state.saved.size,0);
  await library.locator('[data-library="latest"]').tap();
  assert.equal(await saved.count(),6);
  const visible = page.locator(".airRecords .itile:visible");
  const routes = () => visible.evaluateAll(links => links.map(a => a.pathname));
  const lesson = n => "/lessons/" + id(400+n);
  assert.deepEqual(await routes(),[lesson(3),lesson(2)]);
  await page.locator('[data-shift="1"]').press("Enter");
  assert.deepEqual(await routes(),[lesson(2),lesson(1)]);
  await page.locator('[data-shift="-1"]').press("Space");
  assert.deepEqual(await routes(),[lesson(3),lesson(2)]);
});

test("reader preview can remove a bookmark after opening personal materials directly", async (t) => {
  const { page, state, go } = await openCourse(t, { preview: true });
  state.saved.add(1);
  await go("/?tab=materials");
  const button = page.locator(".kc-grid [data-bookmark]");
  assert.equal(await button.getAttribute("aria-pressed", { timeout: 5000 }), "true");
  await button.click();
  await page.locator('.kc-grid [data-bookmark][aria-pressed="false"]').waitFor({ timeout: 5000 });
  assert.equal(state.saved.has(1), false);
});

async function checkLessonContext(page) {
  const course = page.locator(".lesson-course");
  await course.waitFor();
  assert.match(await course.innerText(), /Подкаст и видео с нуля/);
  assert.equal(await course.getAttribute("href"), `/courses/${learner}?published=1`);
  assert.match(await page.locator(".lplace").innerText(), /Модуль 2\. Запись дома.*урок 1 из 2/s);
  assert.equal(await page.locator(".lhead .tocourse").count(), 0);
}

test("lesson context links directly to the programme on phone and desktop", async (t) => {
  const { page, go, path } = await openCourse(t, { preview: true });
  page.setDefaultTimeout(3000);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await go(path(4));
    await checkLessonContext(page);
    await page.screenshot({ path: join(args.out, `context-${width}.png`) });
    await page.locator(".lesson-course").click();
    await page.waitForURL(u => u.pathname === `/courses/${learner}`);
    await go(path(1));
    assert.doesNotMatch(await page.locator(".lplace").innerText(), /Модуль/);
  }
});

test("lesson context keeps the selected library topic after reload", async t => {
  const { page, go } = await openCourse(t, {preview:true,withTopics:true});
  page.setDefaultTimeout(4000);
  await go("/courses/library");
  await page.locator('[aria-controls="kf-topic"]').click();
  await page.locator('#kf-topic button[value="Монтаж"]').click();
  await page.waitForFunction(()=>document.querySelectorAll(".kc-grid .kc").length===2);
  const source = page.url();
  await page.locator(".kc-grid .kc").first().click();
  await page.locator(".lesson-course").waitFor();
  await page.reload();
  await page.locator(".lesson-course").waitFor();
  const back=page.locator(".object-back");
  assert.equal(await back.evaluate(a=>a.href),source);
  await back.click();
  await page.waitForURL(source);
  await page.waitForFunction(()=>document.querySelectorAll(".kc-grid .kc").length===2);
});

test("reader preview keeps the library and scroll position when returning from a lesson", async (t) => {
  const { page, go, path } = await openCourse(t, { preview: true });
  page.setDefaultTimeout(3500);
  const url = "/courses/library?duration=unknown&state=unknown";
  await go(url);
  const target = page.locator(`.kc-grid a[href="${path(4)}"]`);
  await page.evaluate(() => document.fonts.ready);
  await page.locator(".view").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  const before = await page.locator(".view").evaluate((el) => el.scrollTop);
  assert.ok(before > 0);
  await target.click();
  await page.waitForURL((u) => u.pathname === path(4));
  await checkLessonContext(page);
  const back = page.locator(".object-back");
  assert.ok((await back.getAttribute("href")).endsWith(url));
  await back.click();
  await target.waitFor();
  await page.waitForFunction((y) => Math.abs(document.querySelector(".view").scrollTop-y) < 2, before, { timeout: 3000 });
});

const overflow = (page) =>
  page.evaluate(() => {
    const out = [];
    if (document.documentElement.scrollWidth > innerWidth)
      out.push("page " + document.documentElement.scrollWidth);
    for (const e of document.querySelectorAll("body *")) {
      const box = e.getBoundingClientRect();
      if (
        !box.width ||
        !box.height ||
        e.closest(".ctabs,.section-tabs,.sr,svg,.skel")
      )
        continue;
      const style = getComputedStyle(e);
      if (style.position === "absolute" && box.width <= 1) continue;
      if (box.right > innerWidth + 1 || box.left < -1) out.push(e.className);
    }
    return out.slice(0, 5);
  });

test("retry reloads the personal materials after the library recovers", async (t) => {
  const { page, state, go } = await openCourse(t);
  state.failLibrary = true;
  await go("/?tab=materials");
  const retry = page.getByRole("link", { name: "Повторить" });
  await retry.waitFor();
  state.failLibrary = false;
  await retry.click();
  await page.getByText("Пока нет материалов", { exact: true }).waitFor();
});

test("the lower lesson actions appear only when the reading needs scrolling", async (t) => {
  const { page, path, go } = await openCourse(t, { shortLesson: 1 });
  await go(path(1));
  const top = page.locator(".acts:not(.end)");
  const end = page.locator(".acts.end");
  await top.waitFor();
  await end.waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 390, height: 300 });
  await end.waitFor();
  await end.scrollIntoViewIfNeeded();
  assert.ok(await end.isVisible());
  await page.setViewportSize({ width: 390, height: 844 });
  await end.waitFor({ state: "hidden" });
  await top.locator("[data-next]").click();
  await page.waitForURL("**" + path(2) + "*");
  await end.waitFor();
  await page.goBack();
  await page.waitForURL("**" + path(1) + "*");
  await end.waitFor({ state: "hidden" });
});

test("both action panels of a lesson follow one state", async (t) => {
  const { page, state, path, go } = await openCourse(t, {
    viewport: { width: 1440, height: 900 },
  });
  await go(path(3));
  const pair = (selector) =>
    page
      .locator(selector)
      .evaluateAll((all) =>
        all.map((e) => [
          e.getAttribute("aria-pressed"),
          e.querySelector(".abl").textContent,
        ]),
      );
  const same = async (selector, expected) => {
    await page.waitForFunction(
      ([s, pressed]) =>
        [...document.querySelectorAll(s)].every(
          (e) => e.getAttribute("aria-pressed") === pressed && !e.disabled,
        ),
      [selector, expected[0]],
    );
    assert.deepEqual(await pair(selector), [expected, expected]);
  };
  await same("[data-completed]", ["false", "Изучено"]);
  await page.locator(".acts").first().locator("[data-completed]").click();
  await same("[data-completed]", ["true", "Изучено"]);
  const centered = await page.locator(".acts:not(.end) .abm").evaluate((mark) => {
    const ring = mark.getBoundingClientRect();
    const tick = mark.querySelector("svg").getBoundingClientRect();
    return Math.abs(tick.x + tick.width / 2 - ring.x - ring.width / 2) < 1 &&
      Math.abs(tick.y + tick.height / 2 - ring.y - ring.height / 2) < 1;
  });
  assert.ok(centered, "the check is centered in its ring");
  assert.equal(
    await page.evaluate(() =>
      document.activeElement.matches(".acts:not(.end) [data-completed]"),
    ),
    true,
  );
  // The module beside the lesson counts the mark; the whole course is counted on its page.
  await page.waitForFunction(() =>
    document
      .querySelector(".pgm .cps:not([hidden]) > .chp")
      ?.textContent.includes("1 из 2"),
  );
  assert.equal(await page.locator(".pch .bar").count(), 0);
  assert.equal(
    await page.locator('.pgm .les[aria-current="page"] .sti.done').count(),
    1,
  );
  await page.locator(".acts.end [data-bookmark]").click();
  await same("[data-bookmark]", ["true", "Сохранено"]);
  assert.deepEqual([...state.saved], [3]);
  state.failMark = true;
  await page.locator(".acts.end [data-completed]").click();
  await page.getByText("Не удалось сохранить отметку").waitFor();
  await same("[data-completed]", ["true", "Изучено"]);
  await page.screenshot({ path: join(args.out, "lesson-desktop.png") });
  state.failMark = false;
  await page.locator(".acts.end [data-completed]").click();
  await same("[data-completed]", ["false", "Изучено"]);
  assert.equal(await page.getByText("Не удалось сохранить отметку").count(), 0);
});

test("a confirmed lesson mark survives a failed programme refresh", async (t) => {
  const { page, state, path, go } = await openCourse(t, {
    viewport: { width: 1440, height: 900 },
  });
  await go(path(3));
  const button = page.locator(".acts:not(.end) [data-completed]");
  let unavailable = true;
  await page.route((url) => url.pathname === path(3), (route) =>
    unavailable
      ? route.abort()
      : route.fulfill({ contentType: "text/html", body: "<main>Вход</main>" }),
  );
  await button.focus();
  await button.press("Enter");
  await page.waitForFunction(
    () => document.querySelectorAll('[data-completed="true"]:enabled').length === 2,
  );
  assert.ok(state.done.has(3));
  const message = await page.locator("[data-toasts]").innerText();
  assert.match(message, /Отметка сохранена/);
  assert.doesNotMatch(message, /Не удалось сохранить/);
  assert.equal(await button.getAttribute("aria-pressed"), "true");

  unavailable = false;
  await button.press("Enter");
  await page.waitForFunction(
    () => document.querySelectorAll('[data-completed="false"]:enabled').length === 2,
  );
  assert.equal(state.done.has(3), false);
  assert.match(await page.locator("[data-toasts]").innerText(), /Отметка сохранена/);
});

test("the first and the last lesson, the border of modules and the copied link", async (t) => {
  const { page, context, path, go } = await openCourse(t, {
    viewport: { width: 1440, height: 900 },
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await go(path(1));
  assert.ok(await page.locator(".lhead .tocourse").isVisible());
  await go(path(3));
  assert.match(
    await page.locator(".acts.end .go").getAttribute("aria-label"),
    /модуль «Запись дома/,
  );
  await page.locator(".acts.end .go").click();
  await page.waitForURL("**" + path(4) + "*");
  await page.goBack();
  await page.waitForURL("**" + path(3));
  await page.locator(".acts.end [data-share]").click();
  await page.getByText("Ссылка скопирована").waitFor();
  assert.match(
    await page.evaluate(() => navigator.clipboard.readText()),
    /\/lessons\/[0-9a-f-]{36}$/,
  );
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error("denied"));
    document.execCommand = () => false;
  });
  await page.locator(".acts:not(.end) [data-share]").click();
  const field = page.locator(".sharelink input");
  await field.waitFor();
  assert.equal(
    await field.evaluate(
      (e) => document.activeElement === e && e.selectionEnd === e.value.length,
    ),
    true,
  );
  await go(path(6));
  assert.equal(
    await page.locator(".acts .go", { hasText: "К курсу" }).count(),
    2,
  );
  await page.locator(".acts.end .go").click();
  await page.waitForURL("**/courses/" + learner + "?published=1");
});

test("the menu keeps its form and the text stands in the middle where the menu fits", async (t) => {
  const { page, path, go, programme } = await openCourse(t, {
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  const menu = () =>
    page.locator(".ghead .gitem").evaluateAll((all) =>
      all.map((e) => {
        const box = e.getBoundingClientRect();
        return [
          e.innerText.split("\n")[0],
          box.left,
          box.top,
          box.width,
          box.height,
        ];
      }),
    );
  for (const width of [1200, 1280, 1366, 1440, 1600, 1920, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    await go(programme);
    const before = await menu();
    assert.equal(before.length, 3);
    await go(path(4));
    assert.deepEqual(await menu(), before, "menu at " + width);
    const viewport = await page.locator("main.view").boundingBox();
    assert.ok(
      Math.abs(viewport.y + viewport.height - 900) <= 1,
      "the workspace fills the viewport at " + width,
    );
    const text = await page.locator(".lpad").evaluate((e) => {
      const box = e.getBoundingClientRect();
      const side = document.querySelector(".side").getBoundingClientRect();
      return { left: box.left, right: box.right, side: side.right };
    });
    assert.ok(text.left > text.side + 12, "text beside the menu at " + width);
    assert.ok(text.right <= width, "text inside the screen at " + width);
    if (width >= 1440)
      assert.ok(
        Math.abs((text.left + text.right - width) / 2) < 2,
        "middle at " + width,
      );
    assert.equal(
      await page
        .locator(".lpad > .h1")
        .evaluate((e) => getComputedStyle(e).textAlign),
      "start",
    );
    assert.deepEqual(await overflow(page), [], "width " + width);
  }
});

test("resizing switches between the phone bar and a header with a persistent sidebar", async (t) => {
  const { page, go } = await openCourse(t, { reducedMotion: "reduce" });
  await go("/?tab=courses");
  for (const width of [320, 390, 600, 690, 768, 856, 959, 960, 1199, 1200, 1440]) {
    const phone = width < 960;
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    const side = page.locator(".side");
    const nav = page.locator(phone ? ".nav" : ".gnav");
    assert.deepEqual(
      await nav
        .locator("a:visible")
        .allInnerTexts()
        .then((texts) => texts.map((s) => s.trim())),
      phone ? ["Главная", "Курсы", "Знания", "Профиль"] : ["Главная", "Курсы", "Знания"],
      String(width),
    );
    assert.equal(await nav.locator("a:visible svg:visible").count(), phone ? 4 : 3);
    assert.equal(
      await page.locator(phone ? ".gnav a:visible" : ".nav a:visible").count(),
      0,
    );
    assert.equal(
      await page.locator(".ghead .logo").isVisible(),
      width >= 1200,
    );
    assert.equal(await page.locator(".ghead .gcab").isVisible(), !phone);
    assert.equal(await page.locator(".section-tabs").isVisible(), phone);
    assert.equal(await side.isVisible(), !phone);
    assert.equal(
      await page.getByText("Меню раздела", { exact: true }).isVisible(),
      false,
    );
    if (phone) {
      const bar = await nav.boundingBox();
      assert.ok(
        Math.abs(bar.y + bar.height - 834) <= 1,
        "fixed bottom bar at " + width,
      );
    } else {
      const bounds = await side.boundingBox();
      const header = await page.locator(".ghead").boundingBox();
      const title = await page.locator("main h1").boundingBox();
      assert.ok(
        Math.abs(bounds.x) <= 1 &&
          bounds.y >= header.height - 1 &&
          bounds.x + bounds.width <= title.x,
        "sidebar beside content at " + width,
      );
      assert.ok(
        await side.getByRole("link", { name: "Мои курсы" }).isVisible(),
      );
      assert.equal(
        await side.locator('[aria-current="page"]').getAttribute("href"),
        "/?tab=courses",
      );
    }
    assert.deepEqual(await overflow(page), [], "width " + width);
  }
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    const local = page.locator(width < 960 ? ".section-tabs" : ".side");
    await local.getByRole("link", { name: "Обзор" }).click();
    await page.waitForURL((u) => u.pathname === "/" && !u.search);
    assert.equal(
      await local.locator('[aria-current="page"]').innerText(),
      "Обзор",
    );
    await local.getByRole("link", { name: "Мои курсы" }).click();
    await page.waitForURL((u) => u.search === "?tab=courses");
  }
});

for (const width of [390, 1440]) {
  test(
    "reader navigation keeps its shell while the workspace changes at " + width,
    { timeout: 20000 },
    async (t) => {
      const { page, go } = await openCourse(t, {
        viewport: { width, height: 500 },
        reducedMotion: "reduce",
      });
      await go("/");
      const section = page.locator(width < 960 ? ".section-tabs" : ".side");
      const global = page.locator(width < 960 ? ".nav" : ".gnav");
      const title = page.locator("main h1").first();
      const workspace = page.locator("main.view");
      // Store actual browser nodes. A new document with identical pixels must fail.
      const chrome = await page.locator(".ghead, .side, .nav").elementHandles();
      assert.equal(chrome.length, 3);
      const geometry = () =>
        Promise.all(chrome.map((node) => node.boundingBox()));
      const bounds = await geometry();
      const checkShell = async () => {
        for (const node of chrome) {
          assert.ok(
            await node.evaluate((e) => e.isConnected),
            "original navigation node is attached",
          );
        }
        assert.deepEqual(
          await geometry(),
          bounds,
          "navigation keeps its bounds",
        );
      };
      await workspace.evaluate((element) => {
        element.scrollTop = 180;
      });
      const readOffset = () =>
        workspace.evaluate((element) => element.scrollTop);
      const offset = await readOffset();
      assert.ok(offset > 0, "the reader can scroll the content");
      assert.equal(await page.evaluate(() => window.scrollY), 0);
      await checkShell();

      // Hold the real response until a second destination has won the race.
      const materials = (url) =>
        url.pathname === "/" && url.search === "?tab=materials";
      const pending = Promise.withResolvers();
      const release = Promise.withResolvers();
      const finished = Promise.withResolvers();
      await page.route(
        materials,
        async (route) => {
          try {
            const response = await route.fetch();
            pending.resolve();
            await release.promise;
            await route.fulfill({ response });
          } finally {
            finished.resolve();
          }
        },
        { times: 1 },
      );
      try {
        await section
          .getByRole("link", { name: "Мои материалы" })
          .click({ noWaitAfter: true });
        await pending.promise;
        // Keep the response pending beyond the legacy document-loading skeleton delay.
        await page.waitForTimeout(330);
        assert.equal(await page.locator("[data-skeleton]:visible").count(), 0);
        assert.equal(await title.innerText(), "Главная");
        assert.ok(
          await title.isVisible(),
          "the previous content stays rendered during loading",
        );
        await checkShell();
        await section.getByRole("link", { name: "Мои курсы" }).click();
        await page
          .getByRole("heading", { name: "Мои курсы", exact: true })
          .waitFor();
      } finally {
        release.resolve();
      }
      await finished.promise;
      await checkShell();
      assert.equal(
        await readOffset(),
        0,
        "a new destination starts at the top",
      );
      await page.goBack();
      await page
        .getByRole("heading", { name: "Главная", exact: true })
        .waitFor();
      await page.waitForFunction(
        (y) => Math.abs(document.querySelector("main.view").scrollTop - y) <= 1,
        offset,
      );
      await checkShell();
      await page.goForward();
      await page
        .getByRole("heading", { name: "Мои курсы", exact: true })
        .waitFor();
      assert.equal(
        await section.locator('[aria-current="page"]').innerText(),
        "Мои курсы",
      );

      await global.getByRole("link", { name: "Знания" }).click();
      await page.locator('[data-open-sheet="filters"]').click();
      const filters = page.locator("#filters");
      await filters.getByRole("link", { name: "Тексты", exact: true }).click();
      await page.waitForURL((u) => u.searchParams.get("type") === "text");
      await page.keyboard.press("Escape");
      await filters.waitFor({ state: "hidden" });
      await checkShell();
    },
  );
}

async function checkCentered(page, selector) {
  const offset = await page.locator(selector).first().evaluate((element) => {
    const view = element.closest("main").getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return Math.abs(box.left - view.left - (view.right - box.right));
  });
  assert.ok(offset <= 2, `${selector} at ${page.viewportSize().width} left/right differ by ${offset}`);
}

test("wide workspace centers the profile and reader sections", async (t) => {
  const { page, go } = await openCourse(t, { preview: true, reducedMotion: "reduce" });
  for (const [url, selector] of [
    ["/account", "#signed-in .pgrid"],
    ["/account?tab=purchases", "#signed-in"],
    ["/account?tab=notifications", "#signed-in .rows"],
    ["/?tab=materials", "main > .page"],
    ["/courses", ".ccards"],
    ["/courses/library", ".page.kp"],
  ]) {
    await go(url);
    assert.equal(await page.locator(selector).count(), 1, selector);
    for (const width of [1440, 1800, 1920, 2560, 3840]) {
      await page.setViewportSize({ width, height: 1000 });
      await checkCentered(page, selector);
      if (url === "/account") {
        await checkCentered(page, ".phead");
        if (width === 1800 || width === 2560)
          await page.screenshot({path:join(args.out, `profile-${width}.png`),animations:"disabled"});
      }
    }
  }
});

test("wide workspace centers the author page beside its menu", async (t) => {
  const { page } = await opened(await open(t, {desktop: true}), "/author/guides/" + guide);
  for (const width of [1440, 1800, 1920, 2560, 3840]) {
    await page.setViewportSize({ width, height: 1000 });
    await checkCentered(page, "#guide");
  }
});

test("phone destinations stay reachable through the bottom bar, section tabs and profile", async (t) => {
  const { page, context, path, go } = await openCourse(t, {
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
  });
  await go("/");
  const nav = page.locator(".nav");
  for (const [label, section, target] of [
    ["Главная", "/", "/?tab=materials"],
    ["Курсы", "/courses", "/courses?mine=1"],
    ["Знания", "/courses/library", "/courses/library?filter=saved"],
    ["Профиль", "/account", "/account?tab=notifications"],
  ]) {
    const entry = nav.getByRole("link", { name: label });
    await entry.tap();
    await page.waitForURL((url) => url.pathname === section && !url.search);
    assert.equal(await entry.getAttribute("aria-current"), "page", label);
    assert.equal(await page.locator('a[href="/author"]:visible').count(), 0);
    const rail = page.locator(".section-tabs");
    assert.ok(await rail.isVisible());
    await rail.locator('a[href="' + target + '"]').tap();
    await page.waitForURL((url) => url.pathname + url.search === target);
    assert.equal(
      await rail
        .locator('a[aria-current="page"][href="' + target + '"]')
        .count(),
      1,
    );
  }
  // Re-entering a signed-in tab mounts its controls against the new content.
  const accountSidebar = await page.locator(".section-tabs").elementHandle();
  await page.getByRole("button", { name: "Настроить уведомления" }).tap();
  await page.getByRole("dialog", { name: "Уведомления в Telegram" }).waitFor();
  await page.getByRole("button", { name: "Готово", exact: true }).tap();
  await page.locator(".section-tabs a[href='/account']").tap();
  await page.getByRole("button", { name: "Изменить почту" }).tap();
  await page.locator("#contact-form").waitFor();
  await page.locator("#contact-cancel").tap();
  await page.locator("#signed-in").waitFor();
  assert.ok(await accountSidebar.evaluate((tabs) => tabs.isConnected));
  await go(path(3));
  assert.equal(
    await nav.getByRole("link", { name: "Курсы" }).getAttribute("aria-current"),
    "page",
  );
  assert.ok(await page.locator(".lpr").isVisible());
  await page
    .locator(".view")
    .evaluate((workspace) =>
      workspace.scrollTo({ top: workspace.scrollHeight, behavior: "instant" }),
    );
  await page.waitForFunction(
    () =>
      document.querySelector(".rprog").getAttribute("aria-valuenow") === "100",
  );
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  const actions = await page.locator(".acts.end").boundingBox();
  assert.ok(
    actions.y + actions.height <= (await nav.boundingBox()).y + 1,
    "last lesson actions clear the fixed bar",
  );
  await nav.getByRole("link", { name: "Главная" }).tap();
  await page.waitForURL((url) => url.pathname === "/");
  await context.clearCookies();
  await go("/?tab=materials");
  assert.ok(
    await page.getByRole("button", { name: "Получить код" }).isVisible(),
  );
  assert.equal(await nav.isVisible(), false);
  assert.equal(await page.locator(".section-tabs").isVisible(), false);
});

test("the module choice and its lessons are one block for the keyboard and the touch", async (t) => {
  const { page, path, go } = await openCourse(t, {
    hasTouch: true,
    isMobile: true,
  });
  await go(path(3));
  const opener = page.locator('[data-open-sheet="programme-sheet"]');
  await opener.tap();
  const sheet = page.locator("#programme-sheet");
  await sheet.waitFor();
  assert.match(
    await sheet.locator("[data-chapter-title]").innerText(),
    /Замысел/,
  );
  await sheet.locator("[data-chapter-toggle]").tap();
  assert.equal(await sheet.locator(".cpc:visible").count(), 4);
  // Escape leaves the modules first and the sheet after that.
  await page.keyboard.press("Escape");
  assert.equal(await sheet.locator(".cpc:visible").count(), 0);
  assert.equal(await sheet.isVisible(), true);
  await sheet.locator("[data-chapter-toggle]").tap();
  await sheet.locator(".cpc", { hasText: "Запись дома" }).tap();
  assert.equal(await sheet.locator("a.les:visible").count(), 2);
  assert.match(
    await sheet.locator(".brw:visible").innerText(),
    /Ты читаешь: модуль 1/,
  );
  await sheet.locator(".brw:visible button").tap();
  assert.match(
    await sheet.locator("[data-chapter-title]").innerText(),
    /Замысел/,
  );
  await sheet.locator("[data-chapter-toggle]").tap();
  await sheet.locator(".cpc", { hasText: "Запись дома" }).tap();
  await sheet.locator("a.les", { hasText: "оборвалась" }).tap();
  await page.waitForURL("**" + path(5) + "*");
  // Browser history returns to the preceding lesson across the chapter boundary.
  await page.goBack();
  await page.waitForURL("**" + path(3));
  await page.locator('[data-open-sheet="programme-sheet"]').tap();
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  assert.equal(
    await page.evaluate(() => document.activeElement.dataset.openSheet),
    "programme-sheet",
  );
  await page.screenshot({ path: join(args.out, "lesson-phone.png") });
});

test("course programme keeps expanded modules across Back and reload", async (t) => {
  const { page, go, programme } = await openCourse(t, {viewport: {width: 390, height: 780}});
  await go(programme);
  const closed = page.locator('.mhead[aria-expanded="false"]');
  await closed.first().click();
  assert.equal(await closed.count(), 0);
  await page.locator(".course-body .section-tabs").getByRole("link", {name: "Материалы"}).click();
  await page.getByRole("searchbox").waitFor();
  await page.goBack();
  await page.locator(".mhead").first().waitFor();
  assert.equal(await closed.count(), 0);
  await page.reload();
  await page.locator(".mhead").first().waitFor();
  assert.equal(await closed.count(), 0);
});

test("course progress and the resume button share a row on a small phone", async (t) => {
  const { page, go, programme } = await openCourse(t, {
    viewport: { width: 320, height: 640 },
    hasTouch: true,
  });
  await go(programme);
  // A fractional translation during page entry changes the measured edges of a 44px target.
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      document.getAnimations()
        .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
        .map((animation) => animation.finished),
    );
  });
  const progress = await page.locator(".course-progress").boundingBox();
  const button = await page.locator(".course-resume .v4").boundingBox();
  assert.ok(progress.x + progress.width <= button.x);
  assert.ok(progress.y >= button.y && progress.y + progress.height <= button.y + button.height);
  assert.ok(button.height >= 44);
  const lines = await page.locator(".course-progress .prow span").first().evaluate((label) => {
    const range = document.createRange();
    range.selectNodeContents(label);
    return range.getClientRects().length;
  });
  assert.equal(lines, 1);
});

test("course tabs keep their own width and scroll under a finger", async (t) => {
  for (const width of [320, 360, 390]) {
    const { page, context, go, programme } = await openCourse(t, {
      viewport: { width, height: 780 },
      hasTouch: true,
      isMobile: true,
    });
    await go(programme);
    const heading = await page.locator(".course-heading").boundingBox();
    const tabRow = page.locator(".course-heading + .section-tabs");
    assert.ok((await tabRow.boundingBox()).y >= heading.y + heading.height);
    const row = await tabRow.evaluate((e) => {
      const tabs = [...e.children].map((x) => x.getBoundingClientRect());
      return {
        gaps: tabs.slice(1).map((x, i) => x.left - tabs[i].right),
        whole: [...e.children].every((x) => x.scrollWidth <= x.clientWidth + 1),
        bar: e.offsetHeight - e.clientHeight,
      };
    });
    assert.ok(
      row.gaps.every((gap) => gap >= 4),
      JSON.stringify(row),
    );
    assert.equal(row.whole, true);
    assert.ok(row.bar <= 1);
    // Larger labels need the swipe at every width.
    await page.locator(".section-tabs a").evaluateAll((tabs) => {
      for (const tab of tabs) tab.style.fontSize = "26px";
    });
    const at = await page.locator(".section-tabs").boundingBox();
    const cdp = await context.newCDPSession(page);
    const touch = (type, x) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          type === "touchEnd" ? [] : [{ x, y: at.y + at.height / 2 }],
      });
    const tabs = page.locator(".section-tabs");
    await tabs.evaluate((row) =>
      row.addEventListener(
        "scrollend",
        () => {
          row.dataset.swipeEnded = "true";
        },
        { once: true },
      ),
    );
    await touch("touchStart", at.x + at.width - 12);
    for (let x = at.x + at.width - 12; x > at.x + 12; x -= 20) {
      await touch("touchMove", x);
      await page.waitForTimeout(16);
    }
    await touch("touchEnd");
    // Finish the touch gesture, including its momentum, before switching to the keyboard.
    await page.locator('.section-tabs[data-swipe-ended="true"]').waitFor();
    assert.ok(await tabs.evaluate((row) => row.scrollLeft > 60));
    assert.deepEqual(
      await page.evaluate(() => [scrollX, scrollY, location.search]),
      [0, 0, "?published=1"],
    );
    await page.locator(".section-tabs a").first().focus();
    const seen = () =>
      page.evaluate(() => {
        const box = document.activeElement.getBoundingClientRect();
        return box.left >= 0 && box.right <= innerWidth && scrollX === 0;
      });
    assert.equal(await seen(), true);
    await page.keyboard.press("Tab");
    assert.equal(await seen(), true);
  }
});

test("long titles, both themes, enlargement and reduced motion keep the layout", async (t) => {
  for (const flat of [false, true])
    for (const [width, height, isMobile] of [
      [320, 780, true],
      [360, 780, true],
      [390, 844, true],
      [768, 1000, true],
      // 200 % of a 1440 px and of a 1280 px screen, 400 % of a 1280 px one.
      [720, 450, false],
      [640, 400, false],
      [1024, 800, false],
    ])
      for (const scheme of ["light", "dark"]) {
        const { page, path, go, programme } = await openCourse(t, {
          flat,
          viewport: { width, height },
          isMobile,
          hasTouch: isMobile,
          reducedMotion: "reduce",
        });
        const name = `${width} ${scheme}${flat ? " flat" : ""}`;
        for (const to of [programme, path(3)]) {
          await go(to);
          await page.evaluate(
            (s) => (document.documentElement.dataset.scheme = s),
            scheme,
          );
          assert.deepEqual(await overflow(page), [], name + " " + to);
          assert.equal(await page.locator(".side").isVisible(), width >= 960, name);
          if (to === programme)
            assert.equal(await page.locator(".section-tabs").isVisible(), width < 960, name);
        }
        if (width < 960) {
          await page.locator('[data-open-sheet="programme-sheet"]').click();
          await page.locator("#programme-sheet a.les.here").waitFor();
          assert.deepEqual(await overflow(page), [], name + " sheet");
          assert.equal(
            await page.locator("#programme-sheet a.les.here:visible").count(),
            1,
          );
        }
        const small = await page
          .locator(
            ".acts :is(a,button):visible, #programme-sheet :is(a,button):visible",
          )
          .evaluateAll((all) =>
            all
              .map((e) => [e.textContent.trim(), e.getBoundingClientRect()])
              .filter(([, box]) => box.height < 43.5 || box.width < 43.5)
              .map(([text, box]) => text + " " + box.width + "x" + box.height),
          );
        assert.deepEqual(small, [], name);
        await page.context().close();
      }
});

test("the states of a lesson differ without colour on every width and in both themes", async (t) => {
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ])
    for (const scheme of ["light", "dark"]) {
      const { page, state, path, go, programme } = await openCourse(t, {
        viewport: { width, height },
        reducedMotion: "reduce",
      });
      const read = (scope) =>
        page.locator(scope + " a.les").evaluateAll((rows) => {
          const canvas = document.createElement("canvas").getContext("2d");
          const rgb = (color, under) => {
            canvas.fillStyle = under;
            canvas.fillRect(0, 0, 1, 1);
            canvas.fillStyle = color;
            canvas.fillRect(0, 0, 1, 1);
            return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3);
          };
          const light = (c) => {
            const [r, g, b] = c.map((v) =>
              v / 255 <= 0.04045
                ? v / 255 / 12.92
                : ((v / 255 + 0.055) / 1.055) ** 2.4,
            );
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          const page = getComputedStyle(
            document.documentElement,
          ).getPropertyValue("--bg");
          return rows.map((row) => {
            const title = row.querySelector(".ltt");
            const ground = rgb(getComputedStyle(row).backgroundColor, page);
            const [a, b] = [
              light(rgb(getComputedStyle(title).color, page)),
              light(ground),
            ];
            return {
              check: Boolean(row.querySelector(".sti.done svg")),
              bold: getComputedStyle(title).fontWeight === "700",
              bar: getComputedStyle(row, "::before").content !== "none",
              label: Boolean(row.querySelector(".curm")),
              spoken: row.textContent.includes("Изучено"),
              color: getComputedStyle(title).color,
              background: getComputedStyle(row).backgroundColor,
              contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
            };
          });
        });
      const look = async (scope, currentDone) => {
        const [done, , current, todo] = await read(scope);
        const pick = ({ check, bold, bar, label, spoken }) => [
          check,
          bold,
          bar,
          label,
          spoken,
        ];
        assert.deepEqual(pick(done), [true, false, false, false, true], scope);
        assert.deepEqual(
          pick(current),
          scope === ".prog"
            ? [currentDone, true, true, true, currentDone]
            : [currentDone, false, true, false, currentDone],
          scope,
        );
        assert.deepEqual(
          pick(todo),
          [false, false, false, false, false],
          scope,
        );
        assert.notEqual(done.color, todo.color);
        if (scope === ".prog") assert.equal(current.color, todo.color);
        else assert.notEqual(current.background, todo.background);
        for (const row of [done, current, todo])
          assert.ok(
            row.contrast >= 4.5,
            scope + " " + scheme + " " + row.contrast,
          );
      };
      // The reader's own choice of a theme is in place before the page is drawn.
      await page.addInitScript(
        (s) => localStorage.setItem("cabinet-theme", s),
        scheme,
      );
      for (const currentDone of [false, true]) {
        state.done[currentDone ? "add" : "delete"](3);
        await go(programme);
        assert.equal(
          await page.evaluate(() => document.documentElement.dataset.scheme),
          scheme,
        );
        await look(".prog", currentDone);
        await go(path(3));
        if (width < 960)
          await page.locator('[data-open-sheet="programme-sheet"]').click();
        await look(width < 960 ? "#programme-sheet" : ".pgm", currentDone);
        await page.screenshot({
          path: join(
            args.out,
            `marks-${width}-${scheme}-${currentDone ? "done" : "open"}.png`,
          ),
        });
      }
      await page.context().close();
    }
});

for (const retry of [false, true]) await test("deferred lesson starts once per attempt and saves immediate Play, retry=" + retry, async t => {
  const path = "/lessons/" + id(64);
  const web = await startWebFixture((req,res) => req.url === "/api/v1" + path
    ? json(res,200,{
        author:false,completed:false,deferPlayback:true,
        material:{id:id(64),title:"Запись",blocks:[
          {id:id(1),version:1,body:{kind:"video",text:"Урок"},alternatives:[]}
        ]}
      })
    : json(res,404,{}));
  t.after(web.close);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await page.route("https://player.kinescope.io/latest/iframe.player.js", r => r.fulfill({
    contentType:"application/javascript",body:`
      window.starts = 0;
      window.Kinescope = {IframePlayer:{async create(){
        const handlers = {};
        return {Events:{Play:"play", TimeUpdate:"time"},
          async destroy(){},
          on(event,fn){ (handlers[event] ??= []).push(fn) },
          async play(){
            window.starts++;
            if (${retry} && window.starts === 1) throw Error("Provider refused");
            handlers.play?.forEach(fn=>fn());
            handlers.time?.forEach(fn=>fn({data:{currentTime:7}}));
          }
        };
      }}};`
  }));
  const saved = [];
  let permits = 0;
  const visit = Promise.withResolvers();
  await page.route("**/api/v1/lessons/**", async r => {
    if (r.request().method() === "GET") {
      permits++;
      return r.fulfill({json:{recording:id(2),embed:"https://kinescope.io/embed/example",drm:{auth:{token:"attempt-"+permits}},
        annotations:{chapters:[{position:0,title:"Введение"}],
          tracks:[{language:"ru",vtt:"WEBVTT\n\n00:00.000 --> 00:01.000\nВведение"}]}}});
    }
    const body = r.request().postDataJSON();
    if (body.visit) {
      await visit.promise;
      return r.fulfill({json:{visitId:id(3)}});
    }
    saved.push(body);
    return r.fulfill({json:{}});
  });
  const started = page.waitForRequest(r => r.url().endsWith(path + "/progress"));
  await page.goto(web.url + path);
  try {
    await started;
    await page.locator("article[data-defer-playback] [data-video-cover]").waitFor();
    if (!retry) {
      visit.resolve();
      await page.locator("article[data-visit-ready]").waitFor();
    }
    assert.equal(permits,0);
    await page.getByRole("button",{name:"Воспроизвести"}).click();
  } finally {
    visit.resolve();
  }
  await page.waitForFunction(() => window.starts > 0, null, {timeout:4000});
  assert.equal(await page.evaluate(() => window.starts),1);
  if (retry) await page.getByRole("button",{name:"Повторить"}).click({timeout:3000});
  await page.waitForSelector('[data-saved="7.0"]',{state:"attached",timeout:4000});
  assert.equal(await page.getByRole("navigation",{name:"Главы видео"}).count(),1);
  assert.equal(await page.getByRole("button",{name:"Субтитры: ru"}).count(),1);
  assert.equal(permits,retry ? 2 : 1);
  assert.equal(await page.evaluate(() => window.starts),permits);
  assert.deepEqual(saved,[{block:id(1),recording:id(2),visitId:id(3),seconds:7}]);
});

test("studio author keeps the header and visible content across reader pages", async (t) => {
  const { page, go, programme } = await openCourse(t, { preview: true, author: true, viewport: {width: 1360,height: 800} });
  await go("/");
  await page.locator("[data-view-switch]").waitFor({timeout:3000});
  for (const route of ["/orders", "/offers", "/"]) {
    await page.evaluate(path => {
      history.replaceState(null, "", path);
      document.dispatchEvent(new Event("cabinet:visit"));
    }, route);
    assert.equal(await page.locator("[data-view-switch]").isVisible(), route === "/");
  }
  await page.evaluate(() => {
    window.header = document.querySelector(".ghead");
    function sample() {
      if (Number(getComputedStyle(document.querySelector(".view")).opacity) < .9 || document.querySelector("[data-skeleton]:not([hidden])")) window.flash = true;
      requestAnimationFrame(sample);
    }
    sample();
  });
  for (const to of [programme, programme + "&tab=materials", programme, "/courses/library", "/courses", "/", "/?tab=materials", "/"]) {
    await page.locator('a[href="'+to+'"]:visible').first().click({timeout:3000});
    await page.waitForURL(u => u.pathname + u.search === to, {timeout:3000});
    assert.ok(await page.evaluate(() => window.header === document.querySelector(".ghead") && !window.flash));
    assert.equal(await page.locator("[data-view-choice]").first().evaluate(a => a.pathname), new URL(page.url()).pathname);
  }
});

for (const width of [390, 1360]) test("studio chapter dialog keeps the grid in place at " + width, async t => {
  const { page, go, programme, path } = await openCourse(t, {
    preview:true, author:true, viewport:{ width, height:680 }, hasTouch: width < 500,
  });
  page.setDefaultTimeout(3000);
  await go(programme);
  if(width>1000) {
    const cards=page.locator(".chapter-card");
    assert.equal((await cards.first().boundingBox()).y,(await cards.last().boundingBox()).y);
  }
  const button = page.locator(".chapter-card .mhead").first();
  const dialog = page.getByRole("dialog", { name:/Замысел/ });
  await button.focus();
  const before = await button.boundingBox();
  await page.keyboard.press("Enter");
  await dialog.waitFor();
  assert.ok(await dialog.evaluate(el => el.matches(":modal") && el.contains(document.activeElement) && el.scrollWidth <= el.clientWidth));
  assert.deepEqual(await button.boundingBox(), before);
  const closeButton = dialog.getByRole("button", {name:"Закрыть"});
  assert.ok(await closeButton.evaluate(button => {
    const style = getComputedStyle(button);
    const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    return button.getBoundingClientRect().top - ring >=
      button.closest(".chapter-top").getBoundingClientRect().top;
  }), "close button focus ring fits inside the scrolling header");
  await closeButton.click();
  assert.ok(await button.evaluate(el => el === document.activeElement));
  assert.deepEqual(await button.boundingBox(), before);
  if (width < 500) await button.tap();
  else await button.click();
  await dialog.waitFor();
  await page.mouse.click(3, 3);
  await dialog.waitFor({state:"hidden"});
  await button.click();
  await dialog.getByRole("link").last().click();
  await page.waitForURL(u => u.pathname === path(3));
  await page.goBack();
  await button.waitFor();
  assert.equal(await page.locator("dialog:modal").count(), 0);
});

for (const [width,height,phone] of [[390,844,true],[844,390,true],[1360,900,false]]) {
  test("studio chapter size and scrolling at " + width, async t => {
    const { page, go, programme } = await openCourse(t, {
      preview:true, longChapter:true, viewport:{ width,height },
      hasTouch:phone, isMobile:phone, reducedMotion:"reduce",
    });
    page.setDefaultTimeout(2500);
    await go(programme);
    assert.equal(await page.locator(".chapter-picker").count(),0);
    const buttons = page.locator(".chapter-card .mhead");
    const dialog = page.getByRole("dialog");
    await buttons.first().click();
    const box = await dialog.boundingBox();
    assert.ok(Math.abs(box.height - (phone ? height * .92 : 640)) < 1);
    if (phone) {
      assert.equal(box.width,width);
      assert.ok(Math.abs(box.y+box.height-height)<1);
    }
    const list=dialog.locator(".chapter-lessons");
    const head=dialog.locator(".chapter-top");
    const top=await head.boundingBox();
    assert.ok(await list.evaluate(el=>el.scrollHeight>el.clientHeight && el.scrollTop>0));
    await list.evaluate(el=>{el.scrollTop=0;});
    assert.deepEqual(await head.boundingBox(),top);
    await dialog.getByRole("button",{name:"Закрыть"}).click();
    await buttons.last().click();
    assert.deepEqual(await dialog.boundingBox(),box);
    if(phone){
      const grip=await dialog.locator(".chapter-grip").boundingBox();
      await page.mouse.move(width/2,grip.y+8);
      await page.mouse.down();
      await page.mouse.move(width/2,grip.y+135,{steps:5});
      await page.mouse.up();
      await dialog.waitFor({state:"hidden"});
    }
  });
}

for (const width of [375, 1320]) test("studio rich lesson at " + width, async t => {
  const { page, go, path } = await openCourse(t, {preview:true, rich:true, viewport:{width,height:800}});
  page.setDefaultTimeout(3000);
  await page.route("**/assets/" + id(900), route => route.fulfill({
    contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="skyblue"/></svg>',
  }));
  await go(path(1));
  const content = page.locator(".prose");
  await content.locator("h2").first().waitFor();
  assert.ok(await content.locator("li a").isVisible());
  assert.equal(await content.locator(".linked-recording nav a").getAttribute("href"),"https://example.org/lesson#t=75");
  assert.equal(await content.locator("details.callout").evaluate(el=>el.open),true);
  await content.locator("summary").first().click();
  assert.equal(await content.locator("details.callout").evaluate(el=>el.open),false);
  await content.getByText("К заданию").click();
  await page.waitForFunction(() => {
    const target = document.getElementById("задание").getBoundingClientRect();
    return decodeURIComponent(location.hash) === "#задание" &&
      target.top >= 0 && target.bottom <= innerHeight;
  });
  await content.getByRole("button",{name:"Увеличить схему",exact:false}).click();
  await page.locator("dialog[open]").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("dialog[open]").count(),0);
  assert.ok(await content.getByText("Копировать").isVisible());
  assert.ok(await content.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
});

for (const width of [390, 1320]) test("studio course materials share library controls at " + width, async t => {
  const { page, go, programme } = await openCourse(t, {preview:true, author:true, rich:true, viewport:{width,height:840}});
  page.setDefaultTimeout(3500);
  await go(programme + "&tab=materials");
  const cards = page.locator("#materials .kc");
  const waitCount = n => page.waitForFunction(count =>
    document.querySelectorAll("#materials .kc").length === count &&
    !document.querySelector("#materials[aria-busy]"), n);
  await waitCount(6);
  assert.equal(await cards.locator(".kc-art > svg").count(),6);
  await page.locator('[aria-controls="kf-type"]').click();
  await page.locator('#kf-type button[value="video"]').click();
  await waitCount(1);
  assert.ok(await cards.getByText("Текст + видео").isVisible());
  await page.locator("[data-clear]").click();
  await waitCount(6);
  await page.locator('[aria-controls="kf-topic"]').click();
  await page.locator("#kf-topic button").nth(1).click();
  await waitCount(2);
  assert.ok(await page.locator(".kf").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.locator("[data-more]").click();
  await page.getByRole("button",{name:"Изученные",exact:true}).click();
  await waitCount(0);
  await page.locator("[data-clear]").click();
  await waitCount(6);
  const title = await cards.first().locator(".kc-title").innerText();
  await page.locator(".kf input[type=search]").fill(title);
  await waitCount(1);
  await page.reload();
  await waitCount(1);
  assert.equal(await page.locator(".kf input[type=search]").inputValue(),title);
  const filtered = page.url();
  const destination = new URL(await cards.first().evaluate(a => a.href));
  assert.equal(destination.hash, "#video-" + id(501));
  assert.equal(destination.searchParams.get("from"), new URL(filtered).pathname + new URL(filtered).search);
  await cards.first().click();
  await page.locator(".lpad").waitFor();
  await page.reload();
  await page.locator(".lpad").waitFor();
  assert.equal(await page.locator(".lhead .tocourse").count(), 0);
  await page.locator(".lesson-course").waitFor();
  const back = page.locator('a[data-return][href*="tab=materials"]').first();
  assert.equal(await back.evaluate(a => a.href),filtered);
  await back.click();
  await waitCount(1);
  assert.equal(await page.locator(".kf input[type=search]").inputValue(),title);
});

for(const width of [320,390,1320]) test("studio course header stays compact across tabs at "+width, async t=>{
  const {page,go,programme,path}=await openCourse(t,{preview:true,author:true,viewport:{width,height:820}});
  const header=page.locator(".course-heading");
  let height;
  for(const tab of ["programme","materials","lives"]){
    await go(programme+"&tab="+tab);
    await page.evaluate(()=>document.fonts.ready);
    assert.equal(await header.locator(".ccov,.course-resume-title").count(),0);
    const action = page.locator(".course-continue:visible");
    if (width < 960) {
      const title = await header.locator("h1").boundingBox();
      const art = await header.locator(".course-thumb").boundingBox({timeout:800});
      assert.ok(art && title.y >= art.y + art.height && title.width >= width - 68);
      const progress = await header.locator(".course-progress").boundingBox();
      const button = await action.boundingBox();
      assert.equal(button.height, 36);
      assert.ok(await action.evaluate(link => {
        const { x, y, width, bottom } = link.getBoundingClientRect();
        return [y - 3.5, bottom + 3.5].every(point =>
          link.contains(document.elementFromPoint(x + width / 2, point)));
      }), "the compact button keeps a 44px touch target");
      assert.ok(button.y >= progress.y + progress.height && button.width >= title.width - 1);
    } else {
      assert.equal(await header.locator(".course-mark").innerText(),"ПВ");
      assert.ok(await page.locator(".course-crumbs .course-continue").isVisible());
    }
    assert.ok(await header.getByText("Изучено 1 из 6").isVisible());
    assert.equal(await action.getAttribute("href"),path(3));
    const box=await header.boundingBox();
    assert.ok(box.x>=0 && box.x+box.width<=width);
    height??=box.height;
    assert.equal(box.height,height);
  }
  await page.locator(".course-continue:visible").click();
  await page.waitForURL(u=>u.pathname===path(3),{timeout:3500});
});

test("mobile studio keeps personal links, vertical cards and a sliding dock while navigating", async t => {
  const { page, go } = await openCourse(t, {preview:true, author:true, hasTouch:true, secondCourse:true});
  page.setDefaultTimeout(3500);
  await go("/");
  const dock = page.locator("body > .nav");
  await page.locator('.main > .section-tabs [href="/?tab=courses"]').focus();
  await page.keyboard.press("Enter");
  await page.waitForURL("**/?tab=courses");
  await page.locator('.main > .section-tabs [href="/?tab=courses"][aria-current]:focus').waitFor();
  assert.equal(await page.locator("main").evaluate(el=>getComputedStyle(el).outlineStyle),"none");
  await page.locator(".main > .section-tabs [aria-current]").waitFor();
  assert.equal(await page.locator(".main > .section-tabs:visible").count(),1);
  const card = page.locator(".ccards .ccard").first();
  const first = await card.boundingBox();
  const second = await page.locator(".ccards .ccard").nth(1).boundingBox();
  assert.ok(first.width > 340 && second.x === first.x && second.y >= first.y + first.height);
  await page.screenshot({path:join(args.out,"mobile-personal.png")});
  await page.locator('.main > .section-tabs [href="/?tab=materials"]').tap();
  await page.locator('.main > .section-tabs [href="/?tab=materials"][aria-current]').waitFor();
  assert.notEqual(await dock.evaluate(el=>getComputedStyle(el,"::before").transitionDuration),"0s");
  const requests = [];
  const gate = Promise.withResolvers();
  await page.route("**/courses", async route => {
    requests.push(route.request().url());
    await gate.promise;
    await route.continue();
  });
  const courses = dock.locator('[href="/courses"]');
  await courses.hover();
  const started = page.waitForRequest("**/courses");
  await page.mouse.down();
  await started;
  await page.mouse.up();
  try {
    await page.waitForFunction(() => {
      const dock = document.querySelector("body > .nav");
      const indicator = getComputedStyle(dock, "::before");
      const matrix = new DOMMatrix(indicator.transform);
      return matrix.m41 > 0.5 && matrix.m41 < parseFloat(indicator.width) - 0.5;
    });
    assert.equal(new URL(page.url()).search, "?tab=materials");
  } finally {
    gate.resolve();
  }
  await page.waitForURL("**/courses");
  assert.equal(requests.length,1);
  await page.emulateMedia({reducedMotion:"reduce"});
  assert.ok(await dock.evaluate(el=>parseFloat(getComputedStyle(el,"::before").transitionDuration) < .001));
});

test("the author can move the cover to an earlier image and reload the saved draft", async t => {
  const {page,go,state} = await openCourse(t,{preview:true,author:true});
  state.draft = {
    id:id(401),title:"Практика записи",
    blocks:[1,2].map(n => ({
      id:id(600+n),version:1,alternatives:[],
      body:{kind:"image",text:"Иллюстрация " + n,assetId:id(900+n),...(n===2?{cover:true}:{})},
    })),
  };
  page.setDefaultTimeout(4000);
  await go("/author/materials/" + state.draft.id);
  const selected = () => page.locator('form.blockform:has([name="cover"]:checked)')
    .evaluateAll(forms => forms.map(form => form.dataset.block));
  assert.deepEqual(await selected(),[id(602)]);
  for (const n of [602,601]) {
    await page.locator('[data-toggle="edit-' + id(n) + '"]').first().click();
    await page.locator('form[data-block="' + id(n) + '"] [name="cover"]').setChecked(n===601);
  }
  await Promise.all([
    page.waitForEvent("domcontentloaded"),
    page.locator("[data-save-draft]").first().click(),
  ]);
  assert.deepEqual(await selected(),[id(601)]);
});

test("studio material cover stays above the caption", async (t) => {
  const { page, go } = await openCourse(t, { preview: true, withCover: true });
  await page.route("**/assets/" + id(901), route => route.fulfill({
    contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"/>',
  }));
  await go("/");
  const card = page.locator(".libOpen:has(.libArt img)").first();
  await card.locator("img").waitFor({ timeout: 3000 });
  await card.locator("img").evaluate(img => img.decode());
  for (const width of [440, 390, 320, 768, 1320]) {
    await page.setViewportSize({ width, height: 900 });
    const cover = await card.locator("img").boundingBox();
    const caption = await card.locator(".libText").boundingBox();
    assert.ok(cover.y + cover.height <= caption.y + 0.5, "overlap at " + width);
    assert.ok(Math.abs(cover.height - cover.width * 9 / 16) < 1);
  }
});

test("studio library excludes demo recordings from the catalogue and search", async t => {
  const { page, go } = await openCourse(t, { preview: true });
  for (const suffix of ["", "?q=звук"]) {
    await go("/courses/library" + suffix);
    assert.equal(await page.locator(".kp").count(), 1);
    assert.equal(await page.getByText("Как меняется высота звука").count(), 0);
  }
});

test("mobile studio shows recent courses and keeps author tools in the menu", async t => {
  const additionalCourses = [2, 4, 3].map(day => ({
    id: id(800 + day), title: "Курс " + day, cover: "first", modules: 1, lessons: 4,
    club: false, updated: false, stopped: null,
    progress: { done: 1, total: 4, completedAt: null, newLessons: [], missing: null,
      resume: null, visitedAt: "2026-12-0" + day + "T10:00:00.000Z" },
  }));
  const { page, go, programme } = await openCourse(t, {
    preview: true, author: true, hasTouch: true, additionalCourses,
  });
  page.setDefaultTimeout(3000);
  await go("/");
  const title = await page.locator(".i-study h2").boundingBox();
  const thumb = await page.locator(".i-study .ithumb").boundingBox();
  assert.ok(title.y >= thumb.y + thumb.height && title.width >= 315);
  assert.deepEqual(await page.locator(".i-courses .itile strong").allTextContents(),
    ["Курс 4", "Курс 3", "Курс 2"]);
  assert.ok(await page.locator(".ghead .logo").isVisible());
  assert.ok(!await page.locator("[data-view-switch]").isVisible());
  await page.getByRole("button", { name: "Меню", exact: true }).tap();
  assert.ok(await page.getByText("Смотреть как", { exact: true }).isVisible());
  await page.getByRole("button", { name: "Сменить тему" }).tap();
  assert.equal(await page.locator("html").getAttribute("data-scheme"), "dark");
  await page.keyboard.press("Escape");
  await page.locator(".i-courses .ilink").tap();
  await page.waitForURL("**/?tab=courses");
  assert.equal(await page.locator(".ccards .ccard").count(), 4);
  await page.setViewportSize({width:320, height:710});
  for (const route of ["/courses", "/courses/library", programme]) {
    await go(route);
    assert.ok(!await page.locator(".ghead .logo").isVisible());
    assert.ok(await page.getByRole("button", {name:"Меню", exact:true}).isVisible());
    assert.ok(await page.locator(".section-tabs a[aria-current]").evaluate(a => a.offsetHeight >= 44));
    assert.ok(await page.locator(".section-tabs").evaluate(el => el.scrollWidth <= el.clientWidth));
  }
});

test("studio standalone text lessons keep one centered status mark", async t => {
  const { page, go, programme, path } = await openCourse(t, {
    preview: true, viewport: { width: 390, height: 1100 },
  });
  await go(programme);
  const lessons = page.locator(".prog > .mod > .les");
  assert.equal(await lessons.count(), 2);
  for (const lesson of await lessons.all()) {
    const row = await lesson.boundingBox();
    const mark = await lesson.locator(".sti").boundingBox();
    assert.ok(Math.abs(mark.y + mark.height / 2 - row.y - row.height / 2) < 1);
    assert.ok(mark.x - row.x >= 12);
    assert.ok((await lesson.locator(".tyi").boundingBox()).width <= 1);
    await lesson.getByRole("img", { name: "Текст" }).waitFor({timeout:1500});
  }
  const done = lessons.first().locator(".sti.done");
  assert.ok(await done.isVisible());
  assert.equal(await done.evaluate(el => getComputedStyle(el).backgroundColor),"rgba(0, 0, 0, 0)");
  assert.ok(await done.locator("svg").evaluate(el => parseFloat(getComputedStyle(el).strokeWidth) <= 2));
  await lessons.first().click();
  await page.waitForURL(u => u.pathname === path(1), { timeout: 3500 });
});

test("studio club shows only available steps and checks membership again on return", async t => {
  const chat = {id:id(552),kind:"group",title:"Сообщество",state:"preparing"};
  const community = {linked:false,introduction:null,rows:[chat]};
  const {page,go} = await openCourse(t,{preview:true,membership:true,community});
  await go("/");
  page.setDefaultTimeout(3000);
  const panel = page.locator(".clubPanel");
  await panel.locator('a[href="/account#connect-telegram"]').waitFor();
  assert.equal(await panel.locator("[data-invite]").count(),0);
  assert.doesNotMatch(await panel.innerText(), /Смотреть/);
  assert.equal(await panel.locator(".clubToggle").count(),0);
  await page.screenshot({path:join(args.out,"club-unlinked.png")});
  const refresh = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  community.linked = true;
  chat.state = "outside";
  community.rows.push({id:id(553),kind:"channel",title:"Канал",state:"member",url:"https://t.me/c/12346/1"});
  await refresh();
  await panel.locator("[data-invite]").waitFor();
  assert.ok(await panel.getByRole("link",{name:"Открыть канал"}).isVisible());
  assert.match(await panel.innerText(),/Ты в канале/);
  chat.state = "requested";
  await refresh();
  await panel.getByText(/Заявка отправлена/).first().waitFor();
  chat.state = "member";
  chat.url = "https://t.me/c/12345/1";
  await refresh();
  await panel.locator(`a[href="${chat.url}"]`).waitFor();
  assert.match(await panel.innerText(),/Подключён/);
  assert.match(await panel.innerText(),/Ты в группе/);
  assert.doesNotMatch(await panel.innerText(),/Клуб/);
  for(const width of [1440,390,320]) {
    await page.setViewportSize({width,height:900});
    assert.equal(await panel.locator(".clubIcon svg:visible").count(),3);
    assert.match(await panel.innerText(),/Telegram.*Подключён.*Сообщество.*Открыть чат/s);
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.screenshot({path:join(args.out,"club-"+width+".png")});
  }
});

test("studio club lets the author see setup without claiming a subscription",async t=>{
  const community = {linked:true,introduction:null,rows:[]};
  const {page,go}=await openCourse(t,{preview:true,authorChat:"-100123456",author:true,community,secondCourse:true});
  await go("/");
  const panel=page.locator(".clubPanel");
  assert.ok(await panel.isVisible());
  assert.ok(await panel.locator('a[href="https://t.me/c/123456/1"]').isVisible());
  assert.match(await panel.innerText(),/Подключён/);
  assert.doesNotMatch(await panel.innerText(),/Подписка|Бессрочный|Вступить/);
  for (const width of [390,768,1024,1440]) {
    await page.setViewportSize({width,height:900});
    await go("/");
    await page.evaluate(()=>document.fonts.ready);
    const [tg,chat]=await panel.locator(".clubRow").evaluateAll(rows=>rows.map(r=>r.getBoundingClientRect().top));
    assert.equal(tg===chat,width>=768);
    await page.screenshot({path:join(args.out,"overview-"+width+".png"),animations:"disabled"});
  }
  community.rows.push({id:id(552),kind:"group",title:"Группа курса",state:"outside"});
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await panel.locator("[data-invite]").waitFor({timeout:3000});
  assert.equal(await panel.locator(".clubAuthor").count(),0);
  community.rows.length = 0;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await panel.locator('.clubAuthor a[href="https://t.me/c/123456/1"]').waitFor({timeout:3000});
});

test("studio club recovers after signing back in with the same role", async t => {
  const community = {linked:true,introduction:null,rows:[]};
  const {page,go}=await openCourse(t,{preview:true,membership:true,community});
  await go("/");
  const panel=page.locator(".clubPanel");
  await panel.waitFor({timeout:3000});
  await page.route("**/community/club/steps", route => route.fulfill({status:401}), {times:1});
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await panel.waitFor({state:"hidden",timeout:3000});
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await panel.waitFor({timeout:3000});
  assert.match(await panel.innerText(),/Подключён/);
});

test("studio club keeps a text-only introduction visible", async t => {
  const community = {linked:true,introduction:{text:"Добро пожаловать"},rows:[
    {id:id(552),kind:"group",title:"Сообщество",state:"member",url:"https://t.me/c/12345/1"}
  ]};
  const {page,go}=await openCourse(t,{preview:true,membership:true,community});
  await go("/");
  const panel=page.locator(".clubPanel");
  assert.equal(await panel.locator(".clubToggle").count(),0);
  assert.match(await panel.innerText(),/Добро пожаловать/);
});

test("studio club keeps both rows after the welcome step and reload", async t => {
  const community = {linked:true,introduction:{video:"https://intro.example.test/lesson"},rows:[
    {id:id(552),kind:"group",title:"Сообщество",state:"member",url:"https://t.me/c/12345/1"}
  ]};
  const {page,go}=await openCourse(t,{preview:true,membership:true,community});
  await page.context().route("https://intro.example.test/**", route => route.fulfill({body:"welcome"}));
  await page.setViewportSize({width:390,height:900});
  await go("/");
  page.setDefaultTimeout(3000);
  const panel=page.locator(".clubPanel");
  await panel.getByText("Знакомство с платформой").waitFor();
  await page.screenshot({path:join(args.out,"club-welcome.png")});
  await panel.locator("[data-welcome]").click();
  await panel.getByText("Просмотрено").waitFor();
  await go("/");
  await panel.getByText("Просмотрено").waitFor();
  assert.match(await panel.innerText(),/Telegram.*Подключён.*Сообщество.*Открыть чат/s);
});

test("studio club drops the author shortcut when the active account changes", async t => {
  const {page,go,state}=await openCourse(t,{preview:true,author:true,authorChat:"-100123456",community:{linked:true,introduction:null,rows:[]}});
  await go("/");
  const link=page.locator('a[href="https://t.me/c/123456/1"]');
  await link.waitFor({timeout:3000});
  const steps = async () => {
    const response = await page.request.get(new URL("/api/v1/community/club/steps", page.url()).href, {
      headers: {"X-Club-Widget":"1"},
    });
    assert.equal(response.status(),200);
    return response.text();
  };
  const shortcut = 'href="https://t.me/c/123456/1"';
  assert.ok((await steps()).includes(shortcut));
  state.author=false;
  assert.ok(!(await steps()).includes(shortcut));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await link.waitFor({state:"detached",timeout:3000});
  await page.locator('[data-home-role="reader-basic"]').waitFor({timeout:3000});
  state.membership=true;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.locator('.clubPanel a[href="/club"]').waitFor({timeout:3000});
  state.membership=false;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.locator('[data-home-role="reader-basic"]').waitFor({timeout:3000});
  assert.equal(await page.locator(".clubPanel").count(),0);
});

test("studio club keeps the author shortcut out of a course buyer's dashboard",async t=>{
  const {page,go}=await openCourse(t,{preview:true,authorChat:"-100123456"});
  await go("/");
  assert.equal(await page.locator('.clubPanel,a[href="https://t.me/c/123456/1"]').count(),0);
});

test("studio covers and progress fit the responsive home", async t => {
  const { page, go } = await openCourse(t, {preview:true,secondCourse:true});
  await go("/");
  for (const width of [1440, 1100, 960, 768, 390, 320]) {
    await page.setViewportSize({width,height:900});
    await page.screenshot({path:join(args.out,"home-courses-"+width+".png"),animations:"disabled"});
    const covers = page.locator(".i-courses .iposter, .i-study .ithumb");
    assert.equal(await covers.count(),3);
    for(const cover of await covers.all()){
      const box = await cover.boundingBox();
      const svg = await cover.locator("svg").boundingBox();
      assert.ok(Math.abs(box.width-svg.width)<1 && Math.abs(box.height-svg.height)<1, JSON.stringify({box,svg}));
      assert.ok(Math.abs(box.width*7/16-box.height)<1);
    }
    const hero=page.locator(".i-study");
    assert.doesNotMatch(await hero.innerText(), /пройдено/);
    assert.ok(await hero.getByRole("progressbar").isVisible());
    assert.equal(await hero.getByRole("progressbar").getAttribute("aria-valuenow"), "1");
    assert.ok(await page.locator(".main > .section-tabs").isVisible());
    assert.ok(await page.locator("#islands").evaluate(el=>el.scrollWidth<=el.clientWidth));
    const cover=await hero.locator(".ithumb").boundingBox();
    const title=await hero.locator("h2").boundingBox();
    if(width>=768){
      assert.ok(cover.width>240 && title.x>=cover.x+cover.width);
      assert.match(await hero.innerText(),/Подкаст и видео с нуля/);
    }else{
      assert.ok(title.y>=cover.y+cover.height);
      assert.doesNotMatch(await hero.innerText(),/Подкаст и видео с нуля/);
    }
  }
});

test("studio themes filter publications without a duration cutoff", async t => {
  const {page,go,programme}=await openCourse(t,{preview:true,withTopics:true,viewport:{width:1440,height:900}});
  page.setDefaultTimeout(4000);
  await go("/courses/library?duration=long");
  assert.equal(await page.locator(".kc-grid .kc").count(),6);
  await page.locator('[aria-controls="kf-topic"]').click();
  await page.locator('#kf-topic button[value="Монтаж"]').click();
  await page.waitForFunction(()=>document.querySelectorAll(".kc-grid .kc").length===2);
  for(const path of ["/courses/library",programme+"&tab=materials"]){
    await go(path);
    assert.equal(await page.locator(".kf").count(),1);
    assert.equal(await page.locator('.kf [name="duration"]').count(),0);
  }
});

test("studio standalone material stays in received and uses a full-width title",async t=>{
  const {page,go}=await openCourse(t,{preview:true,funnel:true});
  const hash="#file-"+"a".repeat(64);
  await go("/courses/library"+hash);
  await page.waitForURL(u=>u.search==="?filter=received" && u.hash===hash,{timeout:3000});
  await page.locator(hash).waitFor({state:"visible",timeout:3000});
  await go("/");
  const card=page.locator('.libItem').filter({hasText:lessonTitles[0]});
  assert.equal(await card.count(),1);
  assert.ok(await card.isHidden());
  await page.locator('[data-library="received"]').click();
  assert.ok(await card.isVisible());
  await go("/courses/library");
  await page.locator("#materials").waitFor({timeout:3000});
  assert.ok(!(await page.locator(".view").innerText()).includes(lessonTitles[0]));
  await go("/lessons/"+id(401)+"?from=%2F");
  await page.locator(".object-heading").waitFor({timeout:3000});
  for(const width of [320,390,430]){
    await page.setViewportSize({width,height:844});
    const box=await page.locator(".object-heading h1").boundingBox();
    assert.ok(box.width>=width-40);
    if(width>=390) assert.ok(box.height<62);
    assert.ok((await page.locator(".main > .section-tabs").boundingBox()).width>=width-32);
    assert.doesNotMatch(await page.locator("article").innerText(),/Получен в боте/);
    await page.screenshot({path:join(args.out,"reader-"+width+".png")});
  }
  await page.locator("article [data-bookmark]").click();
  await page.locator('article [data-bookmark][aria-pressed=true]').waitFor({timeout:3000});
});
