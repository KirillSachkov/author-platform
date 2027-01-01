// Touch, keyboard and focus of the built pages in a real browser, over a synthetic API.
// usage: node tests/interface.browser.mjs [--out DIR] (after npm run build)
// The playwright package is taken from BROWSER_TOOLS and stays outside the product.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { parseArgs } from "node:util";
import {
  chromium,
  webkit,
  course,
  firefox,
  guide,
  id,
  learner,
  lesson,
  lessonTitles,
  open,
  openCourse,
  pageWithoutSection,
} from "./cabinet.fixture.mjs";
import { gesturePlayer, videoLesson } from "./playback.fixture.mjs";
import { json, readJson, startWebFixture } from "./web-auth.fixture.ts";

const { values: args } = parseArgs({
  options: { out: { type: "string", default: ".evidence/interface" } },
});
const engines = [chromium, firefox, webkit];
await mkdir(args.out, { recursive: true });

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
  await page.route("**/account.js?v=*", async (route) => {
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
  assert.doesNotMatch(await page.locator("#telegram-step").innerText(), /00000000|стенд|номер/i);
  assert.equal((await page.locator("body").innerText()).includes(proof.browserSecret), false);
  // Whoever holds the secret finishes this sign-in, so it stays in the memory of the tab.
  const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]));
  assert.equal(kept.includes(proof.browserSecret), false);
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

async function telegramTabs(t, handler, options, engine = chromium) {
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
  const browser = await engine.launch();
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

await test("a stand without a bot says so without opening a temporary tab", async (t) => {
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
  const note = page.locator("#telegram-controlled");
  await note.waitFor({ timeout: 3000 });
  assert.equal(await note.getAttribute("data-command"), "/start synthetic");
  assert.doesNotMatch(await page.locator("#telegram-step").innerText(), /\/start|00000000/);
  assert.equal(popups, 0);
});

await test("linking opens the bot at once and finishes after one confirmation there", async (t) => {
  const botUrl = "https://t.me/synthetic_example_bot?start=" + "a".repeat(32);
  let approved = false, linked = false, broken = true, late = false;
  const web = await startWebFixture(async (req, res) => {
    switch (req.url) {
      case "/api/v1/account":
        return json(res, 200, { accountId: "buyer", email: "buyer@example.test", role: "buyer" });
      case "/api/v1/auth/telegram/link":
        return json(res, 200, { telegramId: linked ? "101010" : null });
      case "/api/v1/auth/telegram/begin":
        assert.deepEqual(await readJson(req), { purpose: "link" });
        return json(res, 200, { attemptId: id(1), browserSecret: "B".repeat(43), botUrl, confirmationCode: "00000000" });
      case "/api/v1/auth/telegram/status":
        return json(res, 200, approved ? { state: "approved", telegramId: "101010" } : { state: "pending", telegramId: null });
      case "/api/v1/auth/telegram/complete":
        if (late) return json(res, 409, { error: "expired" });
        // A lost answer offers a retry instead of repeating by itself.
        if (broken) return json(res, 503, {});
        linked = true;
        return json(res, 200, { ok: true });
      default:
        return json(res, 404, {});
    }
  });
  t.after(web.close);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext();
  await context.route("https://t.me/**", (route) => route.fulfill({ contentType: "text/html", body: "Synthetic private chat" }));
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(web.url + "/account");
  const popup = context.waitForEvent("page", { timeout: 5000 });
  await page.getByRole("button", { name: "Подключить Telegram" }).click();
  const chat = await popup;
  await chat.waitForURL(botUrl, { timeout: 5000 });
  await page.bringToFront();
  await page.locator("#telegram-step").waitFor();
  assert.doesNotMatch(await page.locator("#telegram-step").innerText(), /00000000|стенд|номер/i);
  await page.screenshot({ path: join(args.out, "telegram-linking.png") });
  approved = true;
  await page.locator("#offline").waitFor();
  assert.equal(linked, false);
  broken = false;
  await page.locator("#retry").click();
  await page.locator('[data-telegram="linked"]').waitFor();
  // The step on Home leads here without a click, so the button opens the chat.
  linked = approved = false;
  await page.goto(web.url + "/courses");
  await page.goto(web.url + "/account#connect-telegram");
  await page.locator("#telegram-bot").waitFor();
  assert.equal(await page.locator("#telegram-bot").getAttribute("href"), botUrl);
  // Approved too late: the screen says so and a new request works.
  approved = late = true;
  await page.getByText("Запрос устарел").waitFor();
  assert.equal(linked, false);
  late = false;
  await page.getByRole("button", { name: "Начать заново" }).filter({ visible: true }).click();
  await page.locator('[data-telegram="linked"]').waitFor();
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

const phone = { isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } };

await test("mobile sign-in launches the app without a blank tab and keeps the web link", async (t) => {
  const tabs = await telegramTabs(t, (req, res) =>
    req.url === "/api/v1/auth/telegram/status"
      ? json(res, 200, { state: "pending", telegramId: null })
      : json(res, 404, {}), phone);
  const page = await tabs.context.newPage();
  const cdp = await tabs.context.newCDPSession(page);
  await cdp.send("Page.enable");

  await page.goto(tabs.url + "/account");
  const launch = Promise.withResolvers();
  cdp.once("Page.frameRequestedNavigation", ({ url }) => launch.resolve(url));
  await page.getByRole("button", { name: "Войти через Telegram" }).tap();
  await page.locator("#telegram-bot").waitFor();
  assert.deepEqual(tabs.context.pages().map(p => p.url()), [tabs.url + "/account"]);
  const url = await Promise.race([launch.promise, new Promise(resolve => setTimeout(resolve, 3000))]);
  assert.equal(url, "tg://resolve?domain=synthetic_example_bot&start=" + "1".repeat(32));
  await page.locator("#telegram-bot").tap();
  await expectBot(tabs);
});

await test("mobile sign-in retries only cancellation after a lost response", async (t) => {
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
    phone,
  );
  const page = await tabs.login();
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

for (const event of ["focus", "visibilitychange", "pageshow", "online", "timeout"]) {
  await test(`Telegram return via ${event} recovers from a stalled status check`, async (t) => {
    let completed = 0;
    const tabs = await telegramTabs(t, (req, res) => {
      if (req.url === "/api/v1/auth/telegram/status")
        return json(res, 200, { state: "approved", telegramId: "101010" });
      if (req.url === "/api/v1/auth/telegram/complete") {
        completed++;
        return json(res, 200, { ok: true }, { "Set-Cookie": "session=buyer; Path=/; HttpOnly" });
      }
      return json(res, 404, {});
    }, phone);
    const first = Promise.withResolvers();
    await tabs.context.route("**/auth/telegram/status", (route) => {
      first.resolve(route);
    }, { times: 1 });
    const page = await tabs.login();
    const stalled = await Promise.race([
      first.promise,
      new Promise(resolve => setTimeout(resolve, 3000)),
    ]);
    assert.ok(stalled, "initial status request");
    await page.evaluate((event) => {
      if (event === "timeout") return;
      if (event === "visibilitychange") document.dispatchEvent(new Event(event));
      else if (event === "pageshow") window.dispatchEvent(new PageTransitionEvent(event, { persisted: true }));
      else window.dispatchEvent(new Event(event));
    }, event);
    try {
      await page.locator("#signed-in").waitFor({ timeout: event === "timeout" ? 12000 : 3000 });
      assert.equal(completed, 1);
    } finally {
      await stalled.abort().catch(() => {});
    }
  });
}

await test("Telegram completion with a stalled response body allows a status retry", async (t) => {
  let statusChecks = 0;
  const tabs = await telegramTabs(t, (req, res) => {
    if (req.url === "/api/v1/auth/telegram/status") {
      statusChecks++;
      return json(res, 200, { state: "approved", telegramId: "101010" });
    }
    if (req.url === "/api/v1/auth/telegram/complete")
      return json(res, 200, { ok: true }, { "Set-Cookie": "session=buyer; Path=/; HttpOnly" });
    return json(res, 404, {});
  }, phone);
  const page = await tabs.context.newPage();
  await page.clock.install();
  await page.addInitScript(() => {
    const send = window.fetch;
    let stall = true;
    window.fetch = async (url, options) => {
      if (!stall || !String(url).endsWith("/telegram/complete")) return send(url, options);
      stall = false;
      return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('{"ok":'));
          options.signal.addEventListener("abort", () => controller.error(options.signal.reason));
        },
        pull() { window.waitingForBody = true; },
      }));
    };
  });
  await page.goto(tabs.url + "/account");
  await page.getByRole("button", { name: "Войти через Telegram" }).tap();
  await page.waitForFunction(() => window.waitingForBody, null, { timeout: 3000 });
  await page.clock.fastForward(26000);
  assert.equal(statusChecks, 1);
  await page.locator("#retry").tap({ timeout: 3000 });
  await page.locator("#signed-in").waitFor({ timeout: 3000 });
  assert.equal(statusChecks, 2);
});

for (const engine of engines) await test(engine.name() + " email entry remains available without Web Locks", async (t) => {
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
  }, {}, engine);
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
  // The offer keeps its mark and the order being edited while its guest signs in.
  const target = "/offers/" + offerId + "?source=autumn#order-" + id(402);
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
  assert.equal(await page.getByText("Оплатить").count(), 0);
  assert.equal(await page.locator("input:visible").count(), 0);
  const reopened = page.waitForResponse(
    (r) => r.request().isNavigationRequest() && r.url() === tabs.url + target.split("#")[0],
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

// A page of a phone over the answers of the test itself.
async function phonePage(t, handler) {
  const web = await startWebFixture(handler);
  t.after(web.close);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext(phone);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const press = (name) => page.getByRole("button", { name, exact: true }).tap();
  const see = (text) => page.getByText(text).filter({ visible: true }).first().waitFor();
  return { page, context, press, see, url: web.url };
}
const botUrl = "https://t.me/synthetic_example_bot?start=" + "a".repeat(32);

await test("joining two cabinets shows what they hold first and can be refused", async (t) => {
  const email = "other@example.test";
  const preview = { email, telegramId: "7212345678", purchases: 2, payments: 3, rights: 4, lessons: 5, bookmarks: 6, renewals: 1 };
  const decisions = [];
  const { page, press, see, url } = await phonePage(t, async (req, res) => {
    switch (req.url) {
      case "/api/v1/account":
        return json(res, 200, { accountId: "buyer", email: null, role: "buyer" });
      case "/api/v1/auth/telegram/link":
        return json(res, 200, { telegramId: preview.telegramId });
      case "/api/v1/account/contact/begin":
        assert.deepEqual(await readJson(req), { kind: "email", current: "telegram", email });
        return json(res, 200, { id: id(1), state: "current", botUrl, confirmationCode: "1100abcd" });
      case "/api/v1/account/contact/current":
        return json(res, 200, { id: id(1), state: "next" });
      case "/api/v1/account/contact/next":
        assert.deepEqual(await readJson(req), { id: id(1), code: "123456" });
        return json(res, 200, { id: id(1), state: "review", confirmation: id(2), preview });
      case "/api/v1/account/contact/cancel":
      case "/api/v1/account/contact/merge":
        decisions.push([req.url.split("/").at(-1), await readJson(req)]);
        return json(res, 200, { id: id(1), state: req.url.endsWith("merge") ? "merged" : "cancelled" });
      default:
        return json(res, 404, {});
    }
  });
  for (const [choice, answer] of [
    ["Оставить отдельно", "Запрос отменён"],
    ["Объединить кабинеты", "Кабинеты объединены"],
  ]) {
    const before = decisions.length;
    await page.goto(url + "/account");
    await press("Добавить почту");
    await page.locator("#contact-email").fill(email);
    await press("Продолжить");
    await press("Я подтвердил в Telegram");
    await page.locator("#contact-code").fill("123456");
    await press("Подтвердить");
    await see("Один кабинет вместо двух");
    const review = (await page.locator("#contact-review").innerText()).replace(/\s+/g, " ");
    for (const fact of [email, preview.telegramId, "Покупок 2", "Платежей 3", "Прав доступа 4", "Пройдено уроков 5", "Закладок 6", "Автопродлений 1", "Объединение нельзя отменить"])
      assert.ok(review.includes(fact), fact + " in " + review);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(decisions.length, before, "nothing is decided by the review itself");
    await press(choice);
    await see(answer);
  }
  assert.deepEqual(decisions, [
    ["cancel", { id: id(1) }],
    ["merge", { id: id(1), confirmation: id(2), agree: true }],
  ]);
});

await test("Telegram confirms a new address, and a code from the mail unlinks Telegram", async (t) => {
  const next = "updated@example.test";
  let email = "buyer@example.test";
  let telegramId = "1234567890";
  let kind;
  const { page, press, see, url } = await phonePage(t, async (req, res) => {
    switch (req.url) {
      case "/api/v1/account":
        return json(res, 200, { accountId: "buyer", email, role: "buyer" });
      case "/api/v1/auth/telegram/link":
        return json(res, 200, { telegramId });
      case "/api/v1/account/contact/begin": {
        const asked = await readJson(req);
        kind = asked.kind;
        assert.deepEqual(asked, kind === "email" ? { kind, current: "telegram", email: next } : { kind: "unlink", current: "email" });
        return json(res, 200, { id: id(1), state: "current", ...(kind === "email" ? { botUrl, confirmationCode: "d7e8f900" } : {}) });
      }
      case "/api/v1/account/contact/current":
        if (kind === "email") {
          assert.deepEqual(await readJson(req), { id: id(1) });
          return json(res, 200, { id: id(1), state: "next" });
        }
        assert.deepEqual(await readJson(req), { id: id(1), code: "012345" });
        telegramId = null;
        return json(res, 200, { id: id(1), state: "done" });
      case "/api/v1/account/contact/next":
        assert.deepEqual(await readJson(req), { id: id(1), code: "654321" });
        email = next;
        return json(res, 200, { id: id(1), state: "done" });
      default:
        return json(res, 404, {});
    }
  });
  await page.goto(url + "/account");
  await press("Изменить почту");
  await page.locator("#contact-email").fill(next);
  await page.locator("#contact-method").selectOption("telegram");
  await press("Продолжить");
  assert.equal(await page.getByRole("link", { name: "Открыть Telegram" }).getAttribute("href"), botUrl);
  await press("Я подтвердил в Telegram");
  await page.locator("#contact-code").fill("654321");
  await press("Подтвердить");
  await see("Почта изменена");
  await see(next);
  await press("Отвязать Telegram");
  await see("закрытых чатов");
  await press("Продолжить");
  await page.locator("#contact-code").fill("012345");
  await press("Подтвердить");
  await see("Telegram отвязан");
  await page.locator("#telegram-link").waitFor();
  assert.equal(await page.locator("#unlink-telegram").count(), 0);
});

await test("a contact change continues after its answers were lost", async (t) => {
  let telegramId = "1234567890";
  let state = "current";
  let approved = false;
  const { page, press, see, url } = await phonePage(t, async (req, res) => {
    const step = { id: id(1), state, ...(state === "next" ? { botUrl, confirmationCode: "d7e8f900" } : {}) };
    switch (req.url) {
      case "/api/v1/account":
        return json(res, 200, { accountId: "buyer", email: "buyer@example.test", role: "buyer" });
      case "/api/v1/auth/telegram/link":
        return json(res, 200, { telegramId });
      case "/api/v1/account/contact/begin":
        assert.deepEqual(await readJson(req), { kind: "telegram", current: "email" });
        return json(res, 200, step);
      // Both confirmations take effect, and neither answer arrives.
      case "/api/v1/account/contact/current":
        assert.deepEqual(await readJson(req), { id: id(1), code: "012345" });
        assert.equal(state, "current");
        state = "next";
        return req.socket.destroy();
      case "/api/v1/account/contact/next":
        assert.deepEqual(await readJson(req), { id: id(1) });
        if (!approved) return json(res, 409, { error: "pending" });
        assert.equal(state, "next");
        state = "done";
        telegramId = "9876543210";
        return req.socket.destroy();
      case "/api/v1/account/contact/status":
        assert.deepEqual(await readJson(req), { id: id(1) });
        return json(res, 200, step);
      default:
        return json(res, 404, {});
    }
  });
  await page.goto(url + "/account");
  await press("Отвязать Telegram");
  await press("Подключить другой Telegram");
  await press("Продолжить");
  await page.locator("#contact-code").fill("012345");
  await press("Подтвердить");
  await see("Не удалось получить результат");
  await press("Проверить состояние запроса");
  await see("Ждём Telegram");
  assert.equal(await page.getByRole("link", { name: "Открыть Telegram" }).getAttribute("href"), botUrl);
  await press("Я подтвердил в Telegram");
  await see("Подтверждение в Telegram пока не получено");
  assert.equal(telegramId, "1234567890");
  approved = true;
  await press("Я подтвердил в Telegram");
  await see("Не удалось получить результат");
  await press("Проверить состояние запроса");
  await see("Telegram заменён");
});

await test("a material from the bot reports that it was shown and hands over its text", async (t) => {
  const material = id(60);
  const token = id(61);
  let opens = 0;
  const { page, press, see, url } = await phonePage(t, (req, res) => {
    if (req.headers.cookie !== `publication_delivery=${token}`) return json(res, 403, {});
    if (req.url === `/api/v1/lessons/${material}/opened` && req.method === "POST") {
      opens++;
      return json(res, 200, {});
    }
    if (req.url !== "/api/v1/lessons/" + material) return json(res, 404, {});
    const body = { kind: "text", style: "markdown", text: "## Шаг\n\nСмешай" };
    return json(res, 200, {
      material: { id: material, title: "Рецепт", blocks: [{ id: id(62), version: 1, alternatives: [], body }] },
      author: false,
      completed: null,
    });
  });
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text) => {
        if (window.refused) throw new Error("refused");
        window.copied = text;
      } },
    }),
  );
  const shown = page.waitForResponse((r) => r.url().endsWith("/opened"));
  await page.goto(url + `/lessons/${material}?delivery=${token}`);
  assert.equal((await shown).status(), 200);
  await press("Скопировать для агента");
  await see("Скопировано");
  const text = "# Рецепт\n\n## Шаг\n\nСмешай";
  assert.equal(await page.evaluate(() => window.copied), text);
  // A refused clipboard still leaves the copy command of the browser.
  await page.evaluate(() => {
    window.refused = true;
    document.addEventListener("copy", () => {
      const { value, selectionStart, selectionEnd } = document.activeElement;
      window.selected = value.slice(selectionStart, selectionEnd);
    });
  });
  await press("Скопировать для агента");
  await page.waitForFunction(() => window.selected);
  assert.equal(await page.evaluate(() => window.selected), text);
  assert.ok(await page.locator("[data-delivery-text]").isHidden());
  // Without both the same text stands selected for copying by hand.
  await page.evaluate(() => { document.execCommand = () => false; });
  await press("Скопировать для агента");
  await see("Выделенный текст можно скопировать вручную");
  assert.equal(await page.evaluate(() => getSelection().toString() || document.activeElement.value.slice(document.activeElement.selectionStart, document.activeElement.selectionEnd)), text);
  assert.equal(opens, 1);
});

await test("signing in returns to the same recording of the lesson", async (t) => {
  const path = "/lessons/" + id(60) + "#video-" + id(61);
  const signedIn = (req) => req.headers.cookie === "session=buyer";
  const { page, press, url } = await phonePage(t, (req, res) => {
    switch (req.url) {
      case "/api/v1/account":
        return signedIn(req)
          ? json(res, 200, { accountId: "buyer", email: "buyer@example.test", role: "buyer" })
          : json(res, 401, {});
      case "/api/v1/auth/request-code":
        return json(res, 200, { ok: true });
      case "/api/v1/auth/sign-in":
        return json(res, 200, { ok: true }, { "Set-Cookie": "session=buyer; Path=/; HttpOnly" });
      default:
        return json(res, signedIn(req) ? 404 : 401, {});
    }
  });
  await page.goto(url + path);
  await page.locator("[data-learning-sign-in]").tap();
  await page.waitForURL(url + "/account?returnTo=" + encodeURIComponent(path));
  await press("Получить код по почте");
  await page.locator("#email").fill("buyer@example.test");
  await press("Получить код");
  await page.locator("#code").fill("123456");
  await page.waitForURL(url + path);
});

await test("a mistyped address is corrected and a new code is asked for again after a lost connection", async (t) => {
  const asked = [];
  const { page, context, press, see, url } = await phonePage(t, async (req, res) => {
    if (req.url === "/api/v1/auth/request-code") {
      asked.push((await readJson(req)).email);
      return json(res, 200, { ok: true });
    }
    if (req.url === "/api/v1/auth/sign-in") return json(res, 400, { error: "invalid_code" });
    return json(res, 401, {});
  });
  // A short form stays in the middle of the screen of a phone.
  const centered = async (form) => {
    await page.waitForFunction(() => !document.querySelector(".view").getAnimations().length);
    const off = await page.locator(form).evaluate((el) => {
      const { top, bottom } = el.getBoundingClientRect();
      return Math.abs((top + bottom - innerHeight) / 2);
    });
    assert.ok(off <= 2, `${form} is ${off}px off the middle`);
  };
  await page.goto(url);
  await page.locator("#telegram-login").waitFor();
  await centered("#entry-step .authw");
  await press("Получить код по почте");
  await centered("#email-form");
  await page.clock.install();
  await page.goto(url + "/account");
  await press("Получить код по почте");
  await page.locator("#email").fill("typo@example.test");
  await press("Получить код");
  await see("typo@example.test");
  await press("Изменить почту");
  assert.equal(await page.locator("#email").inputValue(), "typo@example.test");
  await page.locator("#email").fill("buyer@example.test");
  await press("Получить код");
  await see("buyer@example.test");
  // A minute later the code can be sent again.
  await page.clock.fastForward(61000);
  await context.setOffline(true);
  await press("Отправить ещё раз");
  await see("Нет связи");
  await context.setOffline(false);
  await press("Повторить");
  await see("Новый код отправлен");
  assert.deepEqual(asked, ["typo@example.test", "buyer@example.test", "buyer@example.test"]);
  await page.locator("#code").fill("012345");
  await page.clock.runFor(300);
  await see("Код не подошёл");
});

const numbers = (entries) =>
  entries.map((e) =>
    "lessons" in e
      ? [e.title, ...e.lessons.map((l) => Number(l.id.slice(-3)) - 100)]
      : Number(e.id.slice(-3)) - 100,
  );
const start = [["Подготовка", 1, 2, 3], ["Запись", 4], ["Монтаж"], 5];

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

for (const [delay, answered] of [[500, true], [5600, false]]) await test(`a press made ${delay} ms before the page script arrives is ${answered ? "repeated" : "forgotten"}`, async (t) => {
  const tabs = await telegramTabs(t, (_req, res) => json(res, 404, {}));
  const page = await tabs.context.newPage();
  await page.route("**/account.js?v=*", async (route) => {
    await new Promise((done) => setTimeout(done, delay));
    await route.continue();
  });
  const opened = page.goto(tabs.url + "/account");
  await page.locator("#email-login").click();
  await opened;
  assert.equal(await page.locator("#email").isVisible(), answered);
});

await test("a page opens inside the current one, and in full after a new release", async (t) => {
  for (const renewed of [false, true]) {
    const { page, go } = await openCourse(t, { lessonCards: true });
    await go("/");
    if (renewed)
      await page.route("**/courses", async (route) => {
        const response = await route.fetch();
        const body = await response.text();
        assert.match(body, /<meta name="release" content="/);
        await route.fulfill({ response, body: body.replace('name="release" content="', 'name="release" content="next-') });
      });
    await page.evaluate(() => (window.kept = true));
    await page.locator('.nav a[href="/courses"]').click();
    await page.waitForURL("**/courses");
    await page.waitForLoadState();
    assert.equal(await page.evaluate(() => window.kept === true), !renewed);
  }
});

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

await test("a name typed before the page script arrives can still be saved", async (t) => {
  const { web, page } = await open(t);
  const script = Promise.withResolvers();
  await page.route("**/edit.js?v=*", async (route) => {
    await script.promise;
    await route.continue();
  });
  const loaded = page.goto(web.url + "/author/courses/" + course);
  const title = page.getByRole("textbox", { name: "Название", exact: true });
  const save = page.getByRole("button", { name: "Сохранить название" });
  try {
    await title.fill("Ранний ввод", { timeout: 3000 });
    assert.equal(await save.isVisible(), false);
  } finally {
    script.resolve();
    await loaded;
  }
  await save.waitFor({ timeout: 3000 });
  assert.equal(
    await title.evaluate((name) => name.parentElement.dataset.value),
    "Ранний ввод",
  );
});

await test("the author can return to the site from the phone and tablet menus", async (t) => {
  const { page } = await opened(await open(t));
  for (const width of [390, 768]) {
    await page.setViewportSize({ width, height: 844 });
    const site = page.getByRole("link", { name: "Сайт", exact: true });
    assert.equal(await site.isVisible(), true);
    assert.equal(await site.getAttribute("href"), "/");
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

test("studio home returns from a lesson to all releases and collapses back to seven", async t => {
  const additionalCourses = [1, 2].map(n => ({
    id: id(800+n), title: "Курс " + n, cover: "first", modules: 1, lessons: 4,
    club: true, updated: false, stopped: null, publishedAt: "2026-03-0"+n+"T10:00:00.000Z",
  }));
  const { page, go } = await openCourse(t, {lessonCards:true, membership:true, additionalCourses});
  page.setDefaultTimeout(4000);
  await go("/");
  const rows = page.locator(".hm-latest .hm-row");
  assert.equal(await rows.count(), 7);
  await page.getByRole("link", {name:"Все новинки"}).click();
  await rows.nth(7).click();
  await page.getByRole("link", {name:"Назад: К главной"}).click();
  await page.getByRole("link", {name:"Свернуть",exact:true}).click();
  await page.getByRole("link", {name:"Все новинки"}).waitFor();
  assert.equal(await rows.count(), 7);
});

test("studio home shows the newest recordings and the reader's own lists", async t => {
  const { page, state, go } = await openCourse(t, {lessonCards: true, hasTouch:true});
  state.saved.add(1);
  state.lives = [1,2,3,4].map(n => ({
    id:id(600+n), courseId:null, title:"Запись "+n, at:"2026-01-0"+n+"T10:00:00Z",
    link:"https://example.test/live", version:1, announced:true, started:true,
    materials:[id(400+n)], remind:false,
  }));
  await go("/");
  page.setDefaultTimeout(4000);
  assert.deepEqual(
    await page.locator(".hm-air a").evaluateAll(links => links.map(a => a.pathname)),
    [4,3,2].map(n => "/lessons/" + id(400+n)),
  );
  // A recording is not repeated among the new materials.
  assert.deepEqual(await page.locator(".hm-latest .hm-row b").allTextContents(), lessonTitles.slice(4));
  // An empty list has no place on the page.
  assert.deepEqual(await page.locator(".hm-list h2").allTextContents(), ["Закладки"]);
  assert.deepEqual(await page.locator(".hm-list > a b").allTextContents(), [lessonTitles[0]]);
});

test("learner can remove a bookmark after opening personal materials directly", async (t) => {
  const { page, state, go } = await openCourse(t, { lessonCards: true });
  state.saved.add(1);
  await go("/courses/library?filter=mine");
  const button = page.locator(`.kc-grid [data-bookmark="${id(401)}"]`);
  assert.equal(await button.getAttribute("aria-pressed", { timeout: 5000 }), "true");
  await button.click();
  await page.locator(`.kc-grid [data-bookmark="${id(401)}"][aria-pressed="false"]`).waitFor({ timeout: 5000 });
  assert.equal(state.saved.has(1), false);
});

// Where the lesson stands: a phone names it in the bar, a computer in the sidebar.
async function checkLessonContext(page) {
  if (page.viewportSize().width < 960) {
    assert.match(await page.locator(".lpr").innerText(), /Глава 2 · урок 1 из 2/);
    await page.locator(".lpr").click();
  } else
    assert.match(await page.locator(".side [data-chapter-toggle]").innerText(), /Глава 2 из 2.*Запись дома/s);
  const course = page.locator(
    (page.viewportSize().width < 960 ? "#programme-sheet" : ".side") +
      ` a[href="/courses/${learner}?published=1"]:visible`,
  ).first();
  await course.waitFor();
  assert.match(await course.innerText(), /Подкаст и видео с нуля/);
  return course;
}

test("lesson context links directly to the programme on phone and desktop", async (t) => {
  const { page, go, path } = await openCourse(t, { lessonCards: true });
  page.setDefaultTimeout(3000);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await go(path(4));
    const course = await checkLessonContext(page);
    await page.screenshot({ path: join(args.out, `context-${width}.png`) });
    await course.click();
    await page.waitForURL(u => u.pathname === `/courses/${learner}`);
    await go(path(1));
    if (width < 960)
      assert.doesNotMatch(await page.locator(".lpr").innerText(), /Глава/);
  }
});

test("lesson context keeps the selected library topic after reload", async t => {
  const { page, go } = await openCourse(t, {lessonCards: true,withTopics:true});
  page.setDefaultTimeout(4000);
  await go("/courses/library");
  await page.locator('[aria-controls="kf-topic"]').click();
  await page.locator('#kf-topic button[value="Монтаж"]').click();
  await page.waitForFunction(()=>document.querySelectorAll(".kc-grid .kc").length===2);
  const source = page.url();
  await page.locator(".kc-grid .kc").first().click();
  await page.locator(".lpad").waitFor();
  await page.reload();
  await page.locator(".lpad").waitFor();
  const back=page.locator(".lbar .lbk");
  assert.equal(await back.evaluate(a=>a.href),source);
  await back.click();
  await page.waitForURL(source);
  await page.waitForFunction(()=>document.querySelectorAll(".kc-grid .kc").length===2);
});

test("the filtered library survives a new tab, next lesson, reload and return", async (t) => {
  const { page, go, path } = await openCourse(t, { lessonCards: true });
  page.setDefaultTimeout(3500);
  const url = "/courses/library?duration=unknown&state=unknown&q=audio%20recording";
  await go(url);
  const target = page.locator(`.kc-grid a[href^="${path(4)}"]`);
  await page.evaluate(() => document.fonts.ready);
  await page.locator(".view").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  const before = await page.locator(".view").evaluate((el) => el.scrollTop);
  assert.ok(before > 0);
  // A new tab has no click handler or history from the library.
  const tab = await page.context().newPage();
  tab.setDefaultTimeout(3500);
  await tab.goto(await target.evaluate(a => a.href));
  const back = ".lbar .lbk";
  assert.equal(await tab.locator(back).getAttribute("href"), url);
  await tab.close();
  await target.click();
  await page.waitForURL((u) => u.pathname === path(4));
  await checkLessonContext(page);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(back).getAttribute("href"), url);
  await page.locator(".acts:not(.end) [data-next]").click();
  await page.waitForURL((u) => u.pathname === path(5));
  await page.reload();
  assert.equal(await page.locator(back).getAttribute("href"), url);
  await page.locator(back).click();
  await page.waitForURL(u => u.pathname + u.search === url);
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
        e.closest(".ctabs,.section-tabs,.sr,svg")
      )
        continue;
      const style = getComputedStyle(e);
      if (style.position === "absolute" && box.width <= 1) continue;
      if (box.right > innerWidth + 1 || box.left < -1) out.push(e.className);
    }
    return out.slice(0, 5);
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
    // Only the mark is repeated at the end of the text.
    const times = selector === "[data-completed]" ? 2 : 1;
    assert.deepEqual(await pair(selector), Array(times).fill(expected));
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
  // The sidebar counts the mark in the chapter and beside the lesson.
  await page.waitForFunction(() =>
    document.querySelector(".side [data-chapter]:not([hidden]) .chp .mono")?.textContent === "1 из 2",
  );
  assert.equal(
    await page.locator('.side .les[aria-current="page"] .sti.done').count(),
    1,
  );
  await page.locator(".acts:not(.end) [data-bookmark]").click();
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

async function checkCentered(page, selector) {
  const offset = await page.locator(selector).first().evaluate((element) => {
    const view = element.closest("main").getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return Math.abs(box.left - view.left - (view.right - box.right));
  });
  assert.ok(offset <= 2, `${selector} at ${page.viewportSize().width} left/right differ by ${offset}`);
}

test("wide workspace centers the profile and reader sections", async (t) => {
  const { page, go } = await openCourse(t, { lessonCards: true, reducedMotion: "reduce" });
  for (const [url, selector] of [
    ["/account", "#signed-in .pgrid"],
    ["/orders", ".page.cpage"],
    ["/account?tab=notifications", "#signed-in .rows"],
    ["/", "main > .hm"],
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

async function checkDockHighlight(nav, label) {
  const active = nav.getByRole("link", { name: label, exact: true });
  assert.equal(await active.getAttribute("aria-current"), "page", label);
  // A full document transition can still cover the new bar for one paint.
  await active.click({trial:true,timeout:3500});
  const result=await nav.evaluate(async bar=>{
    await document.fonts.ready;
    const tabs=[...bar.querySelectorAll("a")];
    const current=bar.querySelector('[aria-current="page"]');
    const pill=current.lastElementChild;
    const {left,right,top,bottom}=pill.getBoundingClientRect();
    const icons=tabs.map(a=>a.querySelector("svg").getBoundingClientRect());
    const hit=(x,y)=>document.elementFromPoint(x,y)?.closest("a");
    const safe=[left+3,(left+right)/2,right-3].every(x=>hit(x,(top+bottom)/2)===current)
      && [left+9,right-9].every(x=>hit(x,bottom-14)===current);
    return {
      visible:tabs.map(a=>a.innerText.trim()).filter(Boolean),
      active:bar.querySelectorAll("[aria-current]").length,
      highlight:getComputedStyle(pill).backgroundColor,
      size:parseFloat(getComputedStyle(pill).fontSize),
      fits:left>=0 && right<=innerWidth && pill.scrollWidth<=pill.clientWidth+1,
      safe,
      centers:icons.map(r=>Math.round((r.left+r.width/2)*10)/10),
      overlap:icons.some((r,i)=>tabs[i]!==current && r.left<right && r.right>left),
      reachable:icons.every((r,i)=>hit(r.left+r.width/2,r.top+r.height/2)===tabs[i]),
    };
  });
  assert.deepEqual(result.visible,[label]);
  assert.equal(result.active,1);
  assert.notEqual(result.highlight,"rgba(0, 0, 0, 0)");
  assert.ok(result.fits && result.size>=11.5 && !result.overlap && result.reachable && result.safe,JSON.stringify(result));
  return result;
}

test("the phone highlights each destination when resources are available", async (t) => {
  const { page, go } = await openCourse(t, {
    membership: true,
    hasTouch: true,
    isMobile: true,
  });
  await go("/");
  const nav = page.locator("body > .nav");
  for (const [label, path] of [
    ["Инструменты", "/courses/resources"],
    ["Кабинет", "/account"],
    ["Главная", "/"],
    ["Курсы", "/courses"],
    ["Знания", "/courses/library"],
  ]) {
    await nav.getByRole("link", { name: label, exact: true }).tap();
    await page.waitForURL((url) => url.pathname === path);
    await checkDockHighlight(nav, label);
  }
});

test("reader dock keeps icon centers, names and hit targets at phone and tablet widths",async t=>{
  const {page,go,state,path}=await openCourse(t,{membership:true,isMobile:true,hasTouch:true});
  page.setDefaultTimeout(4500);
  const links=[["Главная","/"],["Курсы","/courses"],["Знания","/courses/library"],["Инструменты","/courses/resources"],["Кабинет","/account"]];
  const nav=page.locator("body > .nav");
  const cdp=await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride",{insets:{bottom:34,left:0,right:0,top:0}});
  for(const [width,large] of [[320,false],[320,true],[360,true],[390,false],[430,false],[768,false],[959,false]]){
    await page.setViewportSize({width,height:844});
    let centers;
    for(const [label,url] of links){
      await go(url);
      await page.evaluate(({large,dark})=>{
        document.documentElement.dataset.scheme=dark?"dark":"light";
        if(large)document.documentElement.style.fontSize="20px";
      },{large,dark:large||width===430||width===959});
      const result=await checkDockHighlight(nav,label);
      if(large)assert.ok(result.size>=14);
      const box=await nav.boundingBox();
      assert.ok(box.y+box.height<=844-34);
      centers??=result.centers;
      assert.deepEqual(result.centers,centers,width+" "+label);
      assert.deepEqual(await nav.locator("a").evaluateAll(as=>as.map(a=>[a.getAttribute("aria-label"),a.pathname])),links);
    }
  }
  await page.setViewportSize({width:768,height:844});
  await cdp.send("Emulation.setSafeAreaInsetsOverride",{insets:{bottom:20,left:44,right:40,top:0}});
  const safe=await nav.boundingBox();
  assert.ok(safe.x>=44 && safe.x+safe.width<=768-40 && safe.y+safe.height<=824);
  await cdp.send("Emulation.setSafeAreaInsetsOverride",{insets:{bottom:0,left:0,right:0,top:0}});
  await page.setViewportSize({width:960,height:844});
  assert.ok(await nav.isHidden());
  assert.ok(await page.locator("body > .side").isVisible());
  await page.setViewportSize({width:390,height:844});
  await go(path(1));
  await checkDockHighlight(nav,"Курсы");
  state.membership=false;
  await go("/");
  assert.equal(await nav.getByRole("link").count(),4);
  await checkDockHighlight(nav,"Главная");
  state.author=true;
  await go("/courses/resources");
  await checkDockHighlight(nav,"Инструменты");
  assert.equal(await nav.getByRole("link").count(),5);
  const home=nav.getByRole("link",{name:"Главная"});
  await home.focus();
  await page.keyboard.press("Tab");
  const courses=nav.getByRole("link",{name:"Курсы"});
  assert.ok(await courses.evaluate(a=>a.matches(":focus-visible")&&getComputedStyle(a).outlineStyle!=="none"));
  await page.keyboard.press("Enter");
  await page.waitForURL(u=>u.pathname==="/courses");
  await checkDockHighlight(nav,"Курсы");
});

test("reader dock has no false highlight without a selected section, even without scripts",async t=>{
  const {page,go}=await openCourse(t,{membership:true,javaScriptEnabled:false});
  await page.route("**/no-section",r=>r.fulfill({contentType:"text/html",body:pageWithoutSection()}));
  await go("/no-section");
  const nav=page.locator("body > .nav");
  assert.equal(await nav.getByRole("link").count(),5);
  assert.equal(await nav.locator("[aria-current]").count(),0);
  assert.equal((await nav.innerText()).trim(),"");
  assert.equal(await nav.evaluate(bar=>getComputedStyle(bar,"::before").content),"none");
  await nav.getByRole("link",{name:"Инструменты"}).click();
  await page.waitForURL(u=>u.pathname==="/courses/resources");
  await checkDockHighlight(nav,"Инструменты");
});

test("reader dock follows a tool from the home widget and opens the full list",async t=>{
  const {page,go,set,state,bundle}=await showcase(t,{isMobile:true,hasTouch:true});
  await page.setViewportSize({width:320,height:844});
  state.featured=[{bundleId:bundle.id,version:bundle.version,id:"week",kind:"system",summary:"Учебная неделя",title:"План"}];
  await go("/");
  const nav=page.locator("body > .nav");
  const before=await checkDockHighlight(nav,"Главная");
  await page.locator(".hm-tools a").click();
  await page.waitForURL(u=>u.pathname===set+"week");
  const after=await checkDockHighlight(nav,"Инструменты");
  assert.deepEqual(after.centers,before.centers);
  const link=nav.getByRole("link",{name:"Инструменты"});
  const pill=await link.locator(".tab-label").boundingBox();
  const slot=await link.boundingBox();
  assert.ok(pill.x<slot.x-2);
  await page.touchscreen.tap(pill.x+2,pill.y+pill.height/2);
  await page.waitForURL(u=>u.pathname==="/courses/resources");
  await page.locator("[data-tool-list]").waitFor();
  await go("/courses/resources/"+id(890));
  await checkDockHighlight(nav,"Инструменты");
});

test("reader dock opens the tool list on taps just inside both edges of the active label",async t=>{
  const {page,go,set}=await showcase(t,{isMobile:true,hasTouch:true});
  const cdp=await page.context().newCDPSession(page);
  const link=page.locator("body > .nav").getByRole("link",{name:"Инструменты"});
  for(const [width,bottom] of [[959,0],[959,34],[768,0],[390,0]]){
    await page.setViewportSize({width,height:844});
    await cdp.send("Emulation.setSafeAreaInsetsOverride",{insets:{bottom,top:0,left:0,right:0}});
    for(const inset of [1,2,-1,-2]){
      await go(set+"spelling");
      await page.evaluate(()=>document.fonts.ready);
      const box=await link.locator(".tab-label").boundingBox();
      const x=Math.round(inset>0?box.x+box.width-inset:box.x-inset);
      const y=Math.round(box.y+box.height/2);
      t.diagnostic(`width ${width}, bottom ${bottom}, tap (${x}, ${y})`);
      await page.touchscreen.tap(x,y);
      await page.waitForURL(u=>u.pathname==="/courses/resources");
      await page.locator("[data-tool-list]").waitFor();
    }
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
    ["Главная", "/"],
    ["Курсы", "/courses", "/courses?mine=1"],
    ["Знания", "/courses/library", "/courses/library?filter=saved"],
    ["Кабинет", "/account", "/account?tab=notifications"],
  ]) {
    const entry = nav.getByRole("link", { name: label });
    await entry.tap();
    await page.waitForURL((url) => url.pathname === section && !url.search);
    await checkDockHighlight(nav, label);
    assert.equal(await page.locator('a[href="/author"]:visible').count(), 0);
    const rail = page.locator(".section-tabs, .catalog-segments");
    // Home is one page.
    if (!target) {
      assert.equal(await rail.count(), 0);
      continue;
    }
    assert.ok(await rail.isVisible());
    await rail.locator('a[href="' + target + '"]').tap();
    await page.waitForURL((url) => url.pathname + url.search === target);
    assert.equal(
      await rail.locator('a[aria-current][href="' + target + '"]').count(),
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
    /Ты читаешь: глава 1/,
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

for (const width of [390, 960, 1000, 1440]) test("names in the course sidebar take two lines at most at " + width, async (t) => {
  const { page, path, go } = await openCourse(t, { membership: true, viewport: { width, height: 850 } });
  const long = "Проектирование до кода: предметная область, границы модулей, общий язык команды и решения, которые дорого менять";
  await page.route("**" + path(4), async (route) => {
    const reply = await route.fetch();
    await route.fulfill({ response: reply, body: (await reply.text())
      .replaceAll("Запись дома: чистый звук и ровный свет без студии", long)
      .replaceAll(lessonTitles[4], long) });
  });
  await go(path(4));
  if (width < 960) await page.locator('[data-open-sheet="programme-sheet"]').click();
  const block = page.locator(width < 960 ? "#programme-sheet" : ".side");
  if (width >= 960) {
    const labels = await block.locator(".nc-jump a span").evaluateAll(nodes =>
      nodes.map(node => node.getBoundingClientRect().toJSON()));
    assert.ok(labels.length >= 5);
    for (const [i, label] of labels.entries())
      if (i) assert.ok(label.left >= labels[i - 1].right + 2, "course navigation labels need a gap");
  }
  // How many lines a name shows, whether it is cut and whether its whole text is at hand.
  const lines = (names) => names.evaluateAll((all) => all.filter((e) => e.offsetParent).map((e) => ({
    lines: Math.round(e.clientHeight / parseFloat(getComputedStyle(e).lineHeight)),
    cut: e.scrollHeight > e.clientHeight + 1,
    named: Boolean(e.closest("[title]")?.title),
  })));
  const check = (rows) => {
    assert.ok(rows.some((row) => row.cut), JSON.stringify(rows));
    for (const row of rows) assert.ok(row.lines <= 2 && (!row.cut || row.named), JSON.stringify(rows));
  };
  check(await lines(block.locator(".ltt")));
  await block.locator("[data-chapter-toggle]").click();
  check(await lines(block.locator(".cpcn")));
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
            ".acts :is(a,button):visible, .lbar :is(a,button):visible, #programme-sheet :is(a,button):visible",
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
            const title = row.querySelector(".ltt") ?? row.lastElementChild;
            const ground = rgb(getComputedStyle(row).backgroundColor, page);
            const [a, b] = [
              light(rgb(getComputedStyle(title).color, page)),
              light(ground),
            ];
            return {
              check: Boolean(row.querySelector(".sti.done svg")),
              bold: Number(getComputedStyle(title).fontWeight) >= 650,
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
            : scope === ".side"
              ? [currentDone, true, false, false, currentDone]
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
        await look(width < 960 ? "#programme-sheet" : ".side", currentDone);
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

// Someone with the site. Everyone else reads a single page without its navigation.
const subscriber = {email:"member@example.test",author:false,club:{lifetime:true,expires:null,previous:null},mine:0,lives:false,navigator:false,courses:[]};
// The iframe API loads compatibility scripts relative to its own release before
// creating the frame. Exercise the actual page policy, including the negative case.
for (const engine of [webkit, chromium]) await test(engine.name() + " lesson loads the player compatibility script before creating the frame", async t => {
  const { url, state } = await videoLesson(t);
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: {width:390,height:844}, isMobile:true, hasTouch:true });
  page.setDefaultTimeout(5000);
  await page.context().addCookies([{name:"session",value:"subscriber",url}]);
  const scripts = [];
  await page.route("https://player.kinescope.io/**", r => {
    const path = new URL(r.request().url()).pathname;
    scripts.push(path);
    return r.fulfill({ contentType:"application/javascript",body:path.endsWith("/iframe.player.js") ? `
      const load = path => new Promise((resolve,reject) => {
        const script = document.createElement("script");
        script.onload = resolve;
        script.onerror = reject;
        script.src = new URL(path, "https://player.kinescope.io/v2.206.0/");
        document.head.append(script);
      });
      (${gesturePlayer})();
      const create = window.Kinescope.IframePlayer.create;
      window.Kinescope.IframePlayer.create = async (...args) => {
        await load("polyfills/explicit-resource-management.df7d4d66.js");
        await load("unrelated.js").then(() => { throw Error("unexpected script") }, () => {});
        return create(...args);
      };
    ` : ""});
  });
  await page.goto(url);
  await page.locator(".video iframe, [data-video-error]:visible").first().waitFor({state:"attached"});
  assert.equal(await page.locator(".video iframe").count(),1);
  assert.deepEqual(scripts,["/v2.206.0/iframe.player.js","/v2.206.0/polyfills/explicit-resource-management.df7d4d66.js"]);
  await page.getByRole("button",{name:"Воспроизвести"}).tap();
  await page.frameLocator(".video iframe").getByRole("button",{name:"Начать с 30"}).tap();
  await page.locator('[data-saved="35.0"]').waitFor({state:"attached"});
  assert.deepEqual(state,{permits:1,saved:[35]});
});

await test("protected lesson reports access failures even when the SDK fails", async t => {
  const {url} = await videoLesson(t);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await page.context().addCookies([{name:"session",value:"subscriber",url}]);
  await page.route("https://player.kinescope.io/**", r => r.abort());
  for (const [status, message] of [
    [401,"Войди заново, чтобы посмотреть видео."],
    [403,"Нет доступа к этой записи."],
    [409,"Видео сейчас недоступно. Обнови страницу и попробуй снова."],
  ]) {
    await page.route("**/playback/*", r => r.fulfill({status,json:{error:status===409?"viewer_session_unverified":"course_required"}}),{times:1});
    await page.goto(url);
    await page.locator("[data-video-error]:visible").waitFor();
    assert.equal(await page.locator("[data-video-error] .bt").innerText(),message);
    assert.equal(await page.locator(".video iframe").count(),0);
  }
});

for (const engine of engines) for (const scenario of ["blocked", "seek failed", "paused", "aborted before Play"]) await test(engine.name() + " manual playback after " + scenario, async t => {
  const resume = scenario !== "seek failed";
  const interrupted = scenario === "paused";
  const { url, state } = await videoLesson(t);
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(5000);
  await page.context().addCookies([{ name: "session", value: "subscriber", url }]);
  await page.route("https://player.kinescope.io/v2.206.0/iframe.player.js", r =>
    r.fulfill({ contentType: "application/javascript", body: `(${gesturePlayer})(${resume}, ${interrupted}, ${scenario === "aborted before Play"})` }));
  await page.goto(url);
  await page.locator("[data-visit-ready]").waitFor();
  await page.locator(".video iframe").waitFor({state:"attached"});
  assert.deepEqual(state, { permits: 1, saved: [] });
  await page.getByRole("button", { name: "Воспроизвести" }).click();
  await page.locator("[data-video-cover][hidden], [data-video-error]:visible").first().waitFor({ state: "attached" });
  assert.equal(await page.locator("[data-video-error]").isVisible(), false, "Видео не загрузилось");
  if (!resume) await page.getByText("Не удалось продолжить с места остановки.").waitFor();
  const at = resume ? 30 : 0;
  const name = interrupted ? "Продолжить" : "Начать с " + at;
  await page.frameLocator(".video iframe").getByRole("button", { name }).click();
  await page.locator(`[data-saved="${at + 5}.0"]`).waitFor({ state: "attached" });
  assert.deepEqual(state, { permits: 1, saved: [at + 5] });
});

for (const engine of engines) await test(engine.name() + " lesson poster fills the player until playback and starts in one click", async t => {
  const path = "/lessons/" + id(64);
  const web = await startWebFixture((req,res) => req.url === "/api/v1" + path
    ? json(res,200,{author:false,completed:false,deferPlayback:true,
        fact:{kind:"video",excerpt:null,files:[],minutes:3,publishedAt:null,seconds:180,position:30,topic:null,image:id(8)},
        material:{id:id(64),title:"Запись",blocks:[
          {id:id(7),version:1,body:{kind:"image",text:"Обложка",cover:true,assetId:id(8)},alternatives:[]},
          {id:id(1),version:1,body:{kind:"video",text:"Урок"},alternatives:[]}
        ]}})
    : json(res,404,{}));
  t.after(web.close);
  const browser = await engine.launch();
  t.after(() => browser.close());
  for (const width of [390,1280]) {
    const page = await browser.newPage({viewport:{width,height:840}});
    page.setDefaultTimeout(3500);
    const permit = Promise.withResolvers();
    const requests = [];
    let offline = width === 390;
    await page.route("**/api/v1/lessons/**", async r => {
      if (r.request().url().includes("/assets/")) return r.fulfill({
        contentType:"image/svg+xml",
        body:'<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="100%" height="100%" fill="orange"/></svg>'
      });
      requests.push("session");
      await permit.promise;
      return r.fulfill({json:{recording:id(2),embed:"https://kinescope.io/embed/example",seconds:30}});
    });
    await page.route("https://player.kinescope.io/v2.206.0/iframe.player.js*", r => {
      requests.push("sdk");
      if (offline) {
        offline = false;
        return r.abort();
      }
      return r.fulfill({contentType:"application/javascript",body:`
        window.Kinescope = {IframePlayer:{async create(target){
          const frame = document.createElement("iframe");
          target.replaceWith(frame);
          return {Events:{Play:"play"},on(){},async seekTo(s){window.position=s},
            async play(){
              await new Promise(resolve=>window.releasePlay=resolve);
              window.started=window.position;
            }};
        }}};
      `});
    });
    const both = Promise.all([page.waitForRequest("**/playback/*"),page.waitForRequest("**/iframe.player.js")]);
    await page.goto(web.url+path);
    const video = page.locator(".video");
    const poster = video.locator("img");
    assert.equal(await poster.count(),1);
    assert.ok(await poster.evaluate(img => img.naturalWidth > 0));
    assert.ok((await poster.evaluate(img=>img.currentSrc)).includes("/assets/"+id(8)+"?w="));
    assert.deepEqual(await poster.boundingBox(),await video.boundingBox());
    assert.match(await video.innerText(),/Остановился на 00:30/);
    const play = page.getByRole("button",{name:"Воспроизвести"});
    try {
      await both;
      await play.click();
      assert.ok(await poster.isVisible());
    } finally { permit.resolve() }
    await page.waitForFunction(()=>Boolean(window.releasePlay));
    assert.equal(requests.filter(x=>x==="sdk").length,width===390 ? 2 : 1);
    assert.equal(requests.filter(x=>x==="session").length,1);
    assert.ok(await poster.isHidden());
    await page.evaluate(()=>window.releasePlay());
    await page.waitForFunction(()=>window.started===30);
    assert.ok(await poster.isHidden());
    assert.deepEqual(await video.locator("iframe").boundingBox(),await video.boundingBox());
    await page.close();
  }
});

async function protectedLesson(t, engine, {retry = false, failLoad = false} = {}) {
  const path = "/lessons/" + id(64);
  const web = await startWebFixture((req,res) => req.url === "/api/v1" + path
    ? json(res,200,{
        author:false,completed:false,deferPlayback:true,
        material:{id:id(64),title:"Запись",blocks:[
          {id:id(1),version:1,body:{kind:"video",text:"Урок"},alternatives:[]}
        ]}
      })
    : req.url === "/api/v1/courses/cabinet" ? json(res,200,subscriber) : json(res,404,{}));
  t.after(web.close);
  const browser = await engine.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.context().addCookies([{ name: "session", value: "subscriber", url: web.url }]);
  page.setDefaultTimeout(4000);
  await page.route("https://player.kinescope.io/v2.206.0/iframe.player.js", r => r.fulfill({
    contentType:"application/javascript",body:`
      window.starts = 0;
      window.instances = [];
      window.Kinescope = {IframePlayer:{async create(target, options){
        const instance = {initial:options.playlist, autoPlay:options.behavior.autoPlay};
        window.instances.push(instance);
        const handlers = {};
        window.mediaFailure = () => handlers.error?.forEach(fn=>fn({data:{error:Error("Media unavailable")}}));
        return {Events:{Play:"play", TimeUpdate:"time", Error:"error"},
          async setPlaylistItemOptions(item){
            if (window.refusal === "setup") window.mediaFailure();
            instance.annotations = item;
          },
          async seekTo(seconds){window.position = seconds;},
          async destroy(){},
          on(event,fn){ (handlers[event] ??= []).push(fn) },
          async play(){
            window.starts++;
            if (${retry} && window.starts === 1) throw Error("Provider refused");
            handlers.play?.forEach(fn=>fn());
            if (window.refusal === "event") return window.mediaFailure();
            if (window.refusal === "reject") throw Error("Provider refused");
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
      if (failLoad && permits === 1) return r.fulfill({status:503,json:{}});
      return r.fulfill({json:{recording:id(2),embed:"https://kinescope.io/embed/example",drm:{auth:{token:"attempt-"+permits}},
        annotations:{chapters:[{position:0,title:"Введение"},{position:5,title:"Пример"}],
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
  await started;
  return {page, saved, visit, permits: () => permits};
}

await test("protected lesson shows chapters before playback and seeks on the first click", async t => {
  const {page, saved, visit, permits} = await protectedLesson(t, chromium);
  visit.resolve();
  await page.locator("article[data-visit-ready]").waitFor();
  await page.getByRole("navigation",{name:"Таймкоды"}).waitFor();
  assert.equal(await page.getByRole("button",{name:/субтитры/i}).count(),0);
  assert.equal(await page.evaluate(() => window.instances[0].autoPlay),false);
  await page.getByRole("button",{name:/Пример/}).click();
  await page.locator('.timecodes [aria-current="time"]',{hasText:"Пример"}).waitFor();
  assert.equal(await page.evaluate(() => window.position),5);
  assert.equal(await page.evaluate(() => window.starts),0);
  assert.equal(permits(),1);
  assert.deepEqual(saved,[]);
});

await test("protected lesson offers a retry for an iframe load error after choosing a chapter", async t => {
  const {page, visit, permits} = await protectedLesson(t, chromium);
  visit.resolve();
  await page.getByRole("button",{name:/Пример/}).click();
  await page.locator('[data-video-cover]').waitFor({state:"hidden"});
  await page.evaluate(() => window.mediaFailure());
  await page.getByRole("button",{name:"Повторить"}).click();
  await page.getByRole("navigation",{name:"Таймкоды"}).waitFor();
  assert.equal(permits(),2);
  assert.equal(await page.evaluate(() => window.starts),0);
  assert.ok(await page.getByRole("button",{name:"Воспроизвести"}).isVisible());
});

await test("protected lesson catches fatal failure while installing chapters", async t => {
  const {page,visit} = await protectedLesson(t, chromium);
  visit.resolve();
  await page.addInitScript(() => {window.refusal = "setup"});
  await page.reload();
  await page.getByRole("button",{name:"Повторить"}).waitFor();
  assert.equal(await page.getByRole("navigation",{name:"Таймкоды"}).count(),0);
  await page.evaluate(() => {window.refusal = null});
  await page.getByRole("button",{name:"Повторить"}).click();
  await page.getByRole("navigation",{name:"Таймкоды"}).waitFor();
});

for (const refusal of ["event","reject"]) await test("protected lesson retries a refusal after Play via " + refusal, async t => {
  const {page,visit,permits} = await protectedLesson(t, chromium);
  visit.resolve();
  await page.getByRole("navigation",{name:"Таймкоды"}).waitFor();
  await page.evaluate(mode => {window.refusal = mode},refusal);
  await page.getByRole("button",{name:"Воспроизвести"}).click();
  await page.evaluate(() => {window.refusal = null});
  await page.getByRole("button",{name:"Повторить"}).click();
  await page.locator('[data-saved="7.0"]').waitFor({state:"attached"});
  assert.equal(permits(),2);
});

await test("protected lesson retries loading without starting playback", async t => {
  const {page, visit, permits} = await protectedLesson(t, chromium, {failLoad:true});
  visit.resolve();
  await page.getByRole("button",{name:"Повторить"}).click();
  await page.getByRole("navigation",{name:"Таймкоды"}).waitFor();
  assert.equal(permits(),2);
  assert.equal(await page.evaluate(() => window.starts),0);
  await page.getByRole("button",{name:"Воспроизвести"}).click();
  await page.locator('[data-saved="7.0"]').waitFor({state:"attached"});
  assert.equal(await page.evaluate(() => window.starts),1);
});

for (const engine of engines) for (const retry of [false, true]) await test(engine.name() + " protected lesson saves immediate Play before visit is ready, retry=" + retry, async t => {
  const {page, saved, visit, permits} = await protectedLesson(t, engine, {retry});
  try {
    await page.getByRole("navigation",{name:"Таймкоды"}).waitFor();
    await page.getByRole("button",{name:"Воспроизвести"}).click();
    if (retry) await page.getByRole("button",{name:"Повторить"}).click();
    await page.waitForFunction(count => window.starts === count, retry ? 2 : 1);
    assert.deepEqual(saved,[]);
  } finally {
    visit.resolve();
  }
  await page.waitForSelector('[data-saved="7.0"]',{state:"attached",timeout:4000});
  assert.equal(await page.getByRole("navigation",{name:"Таймкоды"}).count(),1);
  assert.equal(await page.getByRole("button",{name:/субтитры/i}).count(),0);
  assert.equal(permits(),retry ? 2 : 1);
  // The SDK serializes create options in the iframe URL. Keep lesson data out.
  const instances = await page.evaluate(() => window.instances);
  assert.equal(instances.length, permits());
  for (const [index, {initial, annotations}] of instances.entries()) {
    assert.deepEqual(initial, [{drm:{auth:{token:"attempt-"+(index+1)}}}]);
    assert.deepEqual(annotations.drm, initial[0].drm);
    assert.equal(annotations.chapters[0].title,"Введение");
    assert.equal(annotations.vtt[0].srcLang,"ru");
    assert.match(decodeURIComponent(annotations.vtt[0].src), /Введение$/);
  }
  assert.equal(await page.evaluate(() => window.starts),permits());
  assert.deepEqual(saved,[{block:id(1),recording:id(2),visitId:id(3),seconds:7}]);
});

for (const engine of [webkit, chromium]) await test(engine.name() + " automatic poster centers Play clear of the title and progress", async t => {
  const path = "/lessons/" + id(64);
  let position = 0;
  const web = await startWebFixture((req,res) => req.url === "/api/v1" + path
    ? json(res,200,{author:false,completed:false,deferPlayback:true,
        fact:{kind:"video",excerpt:null,files:[],minutes:3,publishedAt:null,seconds:180,position,topic:null,image:null},
        material:{id:id(64),title:position ? "プログラミング入門 mmmmmmmm" : "Инструменты рисования в мастерской",blocks:[
          {id:id(1),version:1,body:{kind:"video",text:"Запись"},alternatives:[]}
        ]}})
    : json(res,404,{}));
  t.after(web.close);
  const browser = await engine.launch();
  t.after(() => browser.close());
  for (const width of [320,390,1280]) for (position of [0,30]) {
    const page = await browser.newPage({viewport:{width,height:840},isMobile:width<700,hasTouch:width<700});
    page.setDefaultTimeout(5000);
    await page.route("https://player.kinescope.io/**", r => r.fulfill({contentType:"application/javascript",body:`(${gesturePlayer})()`}));
    await page.route("**/playback/*", r => r.fulfill({json:{recording:id(2),embed:"https://kinescope.io/embed/example",seconds:position,drm:{auth:{token:"synthetic"}}}}));
    await page.goto(web.url+path);
    await page.evaluate(()=>document.fonts.ready);
    const video = page.locator(".video");
    await video.locator("iframe").waitFor({state:"attached"});
    const button = page.getByRole("button",{name:"Воспроизвести"});
    await video.screenshot({path:join(args.out,`poster-${engine.name()}-${width}-${position}.png`)});
    const play = await button.boundingBox();
    const frame = await video.boundingBox();
    const triangle = await button.locator("path").boundingBox();
    const x = frame.x + frame.width/2, y = frame.y + frame.height/2;
    assert.ok(Math.abs(play.x + play.width/2 - x) <= 1, JSON.stringify({play,frame}));
    assert.ok(Math.abs(play.y + play.height/2 - y) <= 1);
    // The triangular glyph carries more weight near its left edge.
    assert.ok(Math.abs(triangle.x + triangle.width/3 - x) <= 1);
    assert.ok(Math.abs(triangle.y + triangle.height/2 - y) <= 1);
    const caption = video.locator(".vposter > span");
    const box = await caption.boundingBox();
    assert.ok(box.width > 0 && box.x + box.width < play.x);
    assert.ok(await caption.evaluate(el => {
      const style = getComputedStyle(el);
      return style.overflow === "hidden" && el.clientHeight <= 2 * parseFloat(style.lineHeight) + 1;
    }));
    assert.ok((await video.locator(".vtime").boundingBox()).y > play.y + play.height);
    assert.match(await video.innerText(),position ? /Остановился на 00:30/ : /00:00/);
    await button.click();
    await video.frameLocator("iframe").getByRole("button",{name:"Начать с "+position}).click();
    await page.close();
  }
});

for (const defer of [true, false]) await test("times in the text lead into the protected recording, deferred=" + defer, async t => {
  const path = "/lessons/" + id(64);
  const video = n => ({id:id(n),version:1,body:{kind:"video",text:"Запись "+n},alternatives:[]});
  const web = await startWebFixture((req,res) => req.url === "/api/v1" + path
    ? json(res,200,{author:false,completed:false,deferPlayback:defer,material:{id:id(64),title:"Запись",blocks:[video(1),
        {id:id(9),version:1,body:{kind:"text",style:"markdown",text:"[1:05](<#t=65>) [2:00](<#t=120>) [к записи](<#видеозапись>)"},alternatives:[]},video(2)]}})
    : json(res,404,{}));
  t.after(web.close);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  await page.route("https://player.kinescope.io/v2.206.0/iframe.player.js", r => r.fulfill({
    contentType:"application/javascript",body:`
      window.calls = [];
      window.Kinescope = {IframePlayer:{async create(target, options){
        const name = options.url.slice(-1);
        let started;
        return {Events:{Play:"play"},on(event,fn){if(event==="play")started=fn},async setPlaylistItemOptions(){},
          async destroy(){},
          async seekTo(s){window.calls.push(name+" seek "+s)},async play(){window.calls.push(name+" play");if(window.refuse)throw Error("Provider refused");started()}};
      }}};`
  }));
  const ready = Promise.withResolvers();
  await page.route("**/api/v1/lessons/**", async r => {
    if (r.request().method() !== "GET") return r.fulfill({json:{visitId:id(3)}});
    await ready.promise;
    const n = Number(r.request().url().at(-1));
    return r.fulfill({json:{recording:id(20+n),embed:"https://kinescope.io/embed/"+n,annotations:{chapters:[{position:n === 2 ? 120 : 0,title:"Глава"}],tracks:[]}}});
  });
  await page.goto(web.url + path);
  assert.equal(await page.locator("[id=видеозапись]").count(), 1);
  assert.ok(await page.locator("#video-"+id(1)+" [id=видеозапись]").count());
  // The first press comes before the player is there.
  await page.getByRole("link",{name:"1:05"}).click();
  ready.resolve();
  await page.waitForFunction(() => window.calls?.includes("1 play"));
  assert.deepEqual(await page.evaluate(() => window.calls.splice(0)), ["1 seek 65","1 play"]);
  await page.locator("#video-"+id(2)).getByRole("navigation",{name:"Таймкоды"}).waitFor();
  assert.deepEqual(await page.evaluate(() => window.calls),[]);
  // The recording that lists the time takes the link, any other time stays with the first one.
  await page.getByRole("link",{name:"2:00"}).click();
  await page.waitForFunction(() => window.calls.length === 2);
  await page.getByRole("link",{name:"1:05"}).click();
  await page.waitForFunction(() => window.calls.length === 4);
  assert.deepEqual(await page.evaluate(() => window.calls), ["2 seek 120","2 play","1 seek 65","1 play"]);
  assert.equal(new URL(page.url()).hash, "");
  if (!defer) return;
  // A successful earlier start cannot hide a new provider failure.
  await page.evaluate(() => { window.refuse = true; });
  await page.getByRole("link",{name:"1:05"}).click();
  await page.locator("#video-"+id(1)).getByRole("button",{name:"Повторить"}).waitFor();
  // A refused start keeps the chosen time for another attempt, and the way to it stays on the page.
  await page.addInitScript(() => { window.refuse = true; });
  await page.reload();
  await page.getByRole("link",{name:"1:05"}).click();
  const retry = page.locator("#video-"+id(1)).getByRole("button",{name:"Повторить"});
  await retry.waitFor();
  await page.getByRole("link",{name:"к записи"}).click();
  await page.waitForFunction(() => document.querySelector("[id=видеозапись]").getClientRects().length);
  await page.evaluate(() => { window.refuse = false; window.calls.splice(0); });
  await retry.click();
  await page.waitForFunction(() => window.calls.length === 2);
  assert.deepEqual(await page.evaluate(() => window.calls), ["1 seek 65","1 play"]);
  assert.equal(await page.locator("#video-"+id(1)).getByRole("navigation",{name:"Таймкоды"}).count(), 1);
});

test("studio author keeps the sidebar and visible content across reader pages", async (t) => {
  const { page, go, programme } = await openCourse(t, { lessonCards: true, author: true, localRoles: true, viewport: {width: 1360,height: 800} });
  await go("/");
  await page.locator(".side").waitFor({timeout:3000});
  assert.equal(await page.locator("[data-view-switch]").count(), 0);
  await page.evaluate(() => {
    window.frame = document.querySelector(".side");
    function sample() {
      if (Number(getComputedStyle(document.querySelector(".view")).opacity) < .9) window.flash = true;
      requestAnimationFrame(sample);
    }
    sample();
  });
  const sidebar = async () => {
    const side = await page.locator(".side").boundingBox();
    const main = await page.locator(".main").boundingBox();
    assert.ok(Math.abs(side.x + side.width - main.x) < 1, "the page starts at the edge of the sidebar");
    return side.width;
  };
  const compact = await sidebar();
  assert.equal(compact, 240, "leave more room for the home page");
  // The panel of a stand is there and does not turn a step into a full load.
  assert.ok(await page.locator(".side [data-local-role]").first().isVisible());
  for (const to of [programme, programme + "&tab=materials", programme, "/courses/library", "/courses", "/"]) {
    await page.locator('a[href="'+to+'"]:visible').first().click({timeout:3000});
    await page.waitForURL(u => u.pathname + u.search === to, {timeout:3000});
    assert.ok(await page.evaluate(() => window.frame === document.querySelector(".side") && !window.flash));
    if (to.startsWith(programme)) assert.ok(await sidebar() >= 264, "room for the programme");
    else assert.equal(await sidebar(), compact, to);
  }
});

for (const width of [390, 761, 1360]) test("studio stand opens the same page as another buyer at " + width, async t => {
  const { page, go, programme } = await openCourse(t, { lessonCards: true, localRoles: true, viewport: {width, height: 800}, hasTouch: width < 500 });
  page.setDefaultTimeout(4000);
  const chosen = [];
  let status;
  await page.route("**/api/v1/auth/local-role", route => {
    chosen.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  // The page asks for itself first: a refusal is shown in place, a missing page leads to the main one.
  await page.route(u => u.pathname + u.search === programme, (route, request) =>
    status && request.resourceType() === "fetch" ? route.fulfill({ status }) : route.continue());
  await go(programme);
  const pick = async (name) => {
    const more = page.locator(".local-more:visible");
    assert.equal(await more.count(), 1);
    await more.click();
    const list = page.locator(".local-states:popover-open");
    await list.waitFor();
    const box = await list.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= 800);
    await Promise.all([page.waitForEvent("load"), list.getByRole("button", { name }).click()]);
  };
  for (const refusal of [undefined, 403]) {
    status = refusal;
    await pick(/Клуб закончился/);
    assert.equal(new URL(page.url()).pathname + new URL(page.url()).search, programme);
  }
  status = 404;
  await pick(/Вошёл через Telegram/);
  assert.equal(new URL(page.url()).pathname, "/");
  assert.deepEqual(chosen, [{ role: "ended" }, { role: "ended" }, { role: "telegram" }]);
});

for (const width of [390, 1360]) test("studio chapter dialog keeps the grid in place at " + width, async t => {
  const { page, go, programme, path } = await openCourse(t, {
    lessonCards: true, author:true, viewport:{ width, height:680 }, hasTouch: width < 500,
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
      lessonCards: true, longChapter:true, viewport:{ width,height },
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
  const { page, go, path } = await openCourse(t, {lessonCards: true, rich:true, viewport:{width,height:800}});
  page.setDefaultTimeout(3000);
  await page.route("**/assets/" + id(900) + "*", route => route.fulfill({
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
  assert.ok((await page.locator(".prose .fig img").first().evaluate(img => img.currentSrc)).includes("?w="));
  assert.ok((await page.locator("dialog[open] img").evaluate(img => img.src)).endsWith("/assets/" + id(900)),
    "enlarging shows the original");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("dialog[open]").count(),0);
  // The dark block gives its whole text with one button and says so.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const code = content.locator(".reading-code").first();
  await code.getByRole("button", {name: "Скопировать"}).click();
  await code.getByRole("status").getByText("Скопировано").waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await code.locator("pre").textContent());
  // A long prompt scrolls both ways inside its block. Its button and the page stay in place.
  const prompt = await code.evaluate(block => {
    block.classList.add("prompt");
    const pre = block.querySelector("pre");
    pre.querySelector("code").textContent = ("слово ".repeat(12) + "\n").repeat(60) + "слово ".repeat(100);
    const line = parseFloat(getComputedStyle(pre).fontSize);
    return {
      across: pre.scrollWidth > pre.clientWidth, down: pre.scrollHeight > pre.clientHeight,
      width: pre.scrollWidth / line, height: pre.clientHeight, page: innerHeight,
    };
  });
  assert.equal(prompt.across, width < 700, "only a narrow screen scrolls sideways");
  assert.ok(prompt.down && prompt.height <= Math.min(480, prompt.page * .6) + 1, JSON.stringify(prompt));
  assert.ok(prompt.width < 60, "a paragraph wraps: " + JSON.stringify(prompt));
  await page.setViewportSize({width: 390, height: 844});
  assert.ok(await code.locator("pre").evaluate(pre => pre.scrollWidth > pre.clientWidth));
  // Safari needs the attribute, a resize puts it on a block that scrolls.
  await page.setViewportSize({width: 340, height: 844});
  await code.locator('pre[tabindex="0"][role="group"]').waitFor({timeout: 3000});
  assert.ok(await content.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
});

for (const width of [390, 1320]) test("studio course materials share library controls at " + width, async t => {
  const { page, go, programme } = await openCourse(t, {lessonCards: true, author:true, rich:true, viewport:{width,height:840}});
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
  const back = page.locator('a[data-return][href*="tab=materials"]:visible').first();
  assert.equal(await back.evaluate(a => a.href),filtered);
  await back.click();
  await waitCount(1);
  assert.equal(await page.locator(".kf input[type=search]").inputValue(),title);
});

for (const engine of engines) for(const width of [320,390,1320]) test(engine.name() + " the page of a course leads to the next lesson at "+width, async t=>{
  const {page,go,programme,path}=await openCourse(t,{engine,lessonCards: true,author:true,viewport:{width,height:820}});
  page.setDefaultTimeout(3500);
  for(const [tab,title] of [["materials","Материалы"],["lives","Эфиры"]]){
    await go(programme+"&tab="+tab);
    assert.equal(await page.locator("main h1").innerText(),title);
    assert.deepEqual(await overflow(page),[]);
  }
  await go(programme);
  await page.evaluate(()=>document.fonts.ready);
  const header=page.locator(".ncc-head");
  assert.match(await header.locator("h1").innerText(),/Подкаст и видео с нуля/);
  assert.ok(await header.getByText("Изучено 1 из 6").isVisible());
  assert.deepEqual(await overflow(page),[]);
  const action=header.locator(".iprimary");
  assert.equal(await action.getAttribute("href"),path(3));
  const button=await action.boundingBox();
  assert.ok(button.height>=44);
  if(width<700) assert.ok(button.width>=width-80,"the button takes the width of the card on a phone");
  // The first chapter starts on the first screen.
  assert.ok((await page.locator(".prog .mod").first().boundingBox()).y<820);
  await action.click();
  await page.waitForURL(u=>u.pathname===path(3));
});

test("mobile studio keeps course filters, vertical cards and stationary icons while navigating", async t => {
  const { page, go } = await openCourse(t, {lessonCards: true, author:true, hasTouch:true, secondCourse:true});
  page.setDefaultTimeout(3500);
  await go("/");
  const dock = page.locator("body > .nav");
  await dock.locator('[href="/courses"]').tap();
  await page.waitForURL("**/courses");
  await page.locator('.catalog-segments [href="/courses?mine=1"]').focus();
  await page.keyboard.press("Enter");
  await page.waitForURL("**/courses?mine=1");
  await page.locator('.catalog-segments [href="/courses?mine=1"][aria-current]').waitFor();
  assert.equal(await page.locator("main").evaluate(el=>getComputedStyle(el).outlineStyle),"none");
  assert.equal(await page.locator(".section-tabs").count(),0);
  await page.locator('.catalog-segments [href="/courses"]').tap();
  await page.waitForURL("**/courses");
  const card = page.locator(".ccards .ccard").first();
  const first = await card.boundingBox();
  const second = await page.locator(".ccards .ccard").nth(1).boundingBox();
  assert.ok(first.width > 340 && second.x === first.x && second.y >= first.y + first.height);
  await page.screenshot({path:join(args.out,"mobile-personal.png")});
  await dock.locator('[href="/"]').tap();
  await page.locator(".hm").waitFor();
  const before=await checkDockHighlight(dock,"Главная");
  await dock.evaluate(bar=>{
    window.dockSamples=[];
    function sample(){
      const centers=[...bar.querySelectorAll("svg")].map(icon=>{
        const box=icon.getBoundingClientRect();
        return Math.round((box.left+box.width/2)*10)/10;
      });
      window.dockSamples.push({centers,labels:bar.innerText.trim()});
      window.dockFrame=requestAnimationFrame(sample);
    }
    sample();
  });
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
    await page.waitForFunction(()=>window.dockSamples.length>=4);
    assert.deepEqual((await checkDockHighlight(dock,"Главная")).centers,before.centers);
    assert.equal(new URL(page.url()).pathname, "/");
  } finally {
    gate.resolve();
  }
  await page.waitForURL("**/courses");
  assert.equal(requests.length,1);
  await page.emulateMedia({reducedMotion:"reduce"});
  assert.deepEqual((await checkDockHighlight(dock,"Курсы")).centers,before.centers);
  const frames=await page.evaluate(()=>{
    cancelAnimationFrame(window.dockFrame);
    return window.dockSamples;
  });
  for(const frame of frames){
    assert.deepEqual(frame.centers,before.centers);
    assert.ok(["Главная","Курсы"].includes(frame.labels),frame.labels);
  }
});

test("the author can move the cover to an earlier image and reload the saved draft", async t => {
  const {page,go,state} = await openCourse(t,{lessonCards: true,author:true});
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
  const { page, go } = await openCourse(t, { lessonCards: true, withCover: true });
  await page.route("**/assets/" + id(901) + "*", route => route.fulfill({
    contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"/>',
  }));
  await go("/courses/library");
  const card = page.locator(".kc:has(.kc-art img)").first();
  await card.locator("img").waitFor({ timeout: 3000 });
  await card.locator("img").evaluate(img => img.decode());
  for (const width of [440, 390, 320, 768, 1320]) {
    await page.setViewportSize({ width, height: 900 });
    const cover = await card.locator("img").boundingBox();
    const caption = await card.locator(".kc-info").boundingBox();
    assert.ok(cover.y + cover.height <= caption.y + 0.5, "overlap at " + width);
    assert.ok(Math.abs(cover.height - cover.width * 9 / 16) < 1);
  }
});

test("studio library excludes demo recordings from the catalogue and search", async t => {
  const { page, go } = await openCourse(t, { lessonCards: true });
  for (const suffix of ["", "?q=звук"]) {
    await go("/courses/library" + suffix);
    assert.equal(await page.locator(".kp").count(), 1);
    assert.equal(await page.getByText("Как меняется высота звука").count(), 0);
  }
});

test("studio sessions keep their parts apart when nothing is planned", async t => {
  const { page, state, go } = await openCourse(t, { lessonCards: true });
  const recorded = { id: id(601), courseId: null, title: "Разбор", at: "2026-01-01T10:00:00Z",
    link: "https://example.test/live", version: 1, announced: true, started: true,
    materials: [id(401)], remind: false };
  for (const lives of [[recorded], []]) {
    state.lives = lives;
    await go("/courses/live");
    for (const width of [390, 1100]) {
      await page.setViewportSize({ width, height: 800 });
      const planned = await page.locator(".emptycard").boundingBox();
      const next = await page.getByRole("heading", { name: "Записи" }).boundingBox();
      assert.ok(next.y - planned.y - planned.height >= 24, `${lives.length} at ${width}`);
    }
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
    lessonCards: true, author: true, hasTouch: true, additionalCourses,
  });
  page.setDefaultTimeout(3000);
  await go("/");
  const title = await page.locator(".hm-study h2").boundingBox();
  const thumb = await page.locator(".hm-cover").boundingBox();
  assert.ok(title.x >= thumb.x + thumb.width && thumb.width < title.width);
  assert.deepEqual(await page.locator(".hm .ccard .ctitle").allTextContents(),
    ["Курс 3", "Курс 2", "Подкаст и видео с нуля"]);
  assert.ok(await page.locator(".ghead .logo").isVisible());
  assert.equal(await page.getByText("Смотреть как", { exact: true }).count(), 0);
  // The theme has one place, the account.
  assert.equal(await page.locator("[data-theme-flip]").count(), 0);
  await go("/account");
  await page.getByRole("button", { name: "Тёмная", exact: true }).tap();
  assert.equal(await page.locator("html").getAttribute("data-scheme"), "dark");
  await go("/");
  await page.locator('.hm-more[href="/courses"]').tap();
  await page.waitForURL("**/courses");
  assert.equal(await page.locator(".ccards .ccard").count(), 4);
  await page.setViewportSize({width:320, height:710});
  await go("/courses");
  assert.ok(await page.locator(".catalog-segments").evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
  for (const route of ["/courses/library", programme]) {
    await go(route);
    assert.ok(!await page.locator(".ghead .logo").isVisible());
    assert.ok(await page.locator(".section-tabs a[aria-current]").evaluate(a => a.offsetHeight >= 44));
    assert.ok(await page.locator(".section-tabs").evaluate(el => el.scrollWidth <= el.clientWidth));
  }
});

for (const width of [390, 1000, 1360]) test("studio time codes scroll in one column at " + width, async t => {
  const { page, go, path } = await openCourse(t, {lessonCards: true, rich: true, viewport: {width, height: 800}});
  page.setDefaultTimeout(3000);
  // The fixture links to its recording. Here the page gets a player and a long list.
  const rows = Array.from({length: 15}, (_, i) =>
    `<button type="button" data-seek="${i * 60}"><time>${i}:00</time><span>Часть ${i + 1}</span></button>`).join("");
  await page.route("**" + path(1), async route => {
    const reply = await route.fetch();
    const body = (await reply.text()).replace(/(<section class="linked-recording"[^>]*>)[^]*?<\/section>/,
      `$1<video controls preload="none" style="display:block;width:100%;aspect-ratio:16/9"></video><nav aria-label="Таймкоды">${rows}</nav></section><p><a href="#t=95">01:35</a></p>`);
    await route.fulfill({response: reply, body});
  });
  await go(path(1));
  const list = page.locator(".linked-recording nav");
  await list.waitFor();
  const state = await list.evaluate(nav => ({
    left: new Set([...nav.children].map(row => row.getBoundingClientRect().left)).size,
    scrolls: nav.scrollHeight > nav.clientHeight,
    height: nav.clientHeight,
  }));
  assert.deepEqual([state.left, state.scrolls], [1, true]);
  assert.ok(state.height < 320);
  assert.deepEqual(await overflow(page), []);
  if (width >= 960) {
    const side = (await page.locator(".side").boundingBox()).width;
    assert.ok(side >= 264 && side <= width / 3, "sidebar " + side);
  }
  // A chosen part plays where it is: the page stays where the reader left it.
  const place = () => page.evaluate(() => [scrollY, document.querySelector(".view").scrollTop]);
  await list.evaluate(nav => {
    for (const box of [document.documentElement, document.querySelector(".view")])
      box.scrollTop += nav.getBoundingClientRect().top - 120;
  });
  const before = await place();
  assert.ok(before.some(top => top > 0));
  await list.locator("button").nth(2).click();
  await page.waitForFunction(() => document.querySelector(".linked-recording video").currentTime === 120);
  assert.deepEqual(await place(), before);
  // A time in the text plays from its second, also between the parts of the list.
  await page.locator('.prose a[href="#t=95"]').click();
  assert.equal(await page.locator(".linked-recording video").evaluate(video => video.currentTime), 95);
});

// Firefox paints its own timeline blue and lets nobody change it.
for (const engine of [chromium, firefox]) for (const width of [320, 1360]) test(`a recording has the timeline of the site in ${engine.name()} at ${width}`, async t => {
  const { page, go, path } = await openCourse(t, {engine, hasTouch: width === 320, lessonCards: true, rich: true, viewport: {width, height: 800}});
  page.setDefaultTimeout(3000);
  // Twenty seconds without sound: a build machine has no audio device, and Firefox needs one for a track.
  const blank = await readFile(new URL("blank-20s.webm", import.meta.url));
  await page.route("**/recordings/blank.webm", route =>
    route.fulfill({contentType: "video/webm", headers: {"accept-ranges": "bytes"}, body: blank}));
  await page.route("**" + path(1), async route => {
    const reply = await route.fetch();
    const body = (await reply.text()).replace(/(<section class="linked-recording"[^>]*>)[^]*?<\/section>/,
      `$1<video controls playsinline preload="auto" src="/recordings/blank.webm"></video></section>`);
    await route.fulfill({response: reply, body});
  });
  await go(path(1));
  const video = page.locator(".rec video");
  const seek = page.getByRole("slider", {name: "Перемотка"});
  await page.waitForFunction(() => document.querySelector(".rec-seek")?.disabled === false);
  assert.equal(await video.evaluate(v => v.controls), false);
  assert.deepEqual(await overflow(page), []);
  assert.equal(await page.locator(".rec").evaluate(rec => {
    const edge = rec.getBoundingClientRect();
    return [...rec.querySelectorAll("button,input")].every(el => el.getBoundingClientRect().right <= edge.right);
  }), true);
  const box = await seek.boundingBox();
  await seek.click({position: {x: box.width / 2, y: box.height / 2}});
  assert.ok(Math.abs(await video.evaluate(v => v.currentTime) - 10) < 1);
  assert.match(await page.locator(".rec-time").innerText(), /^0:(09|10) \/ 0:20$/);
  // The played part takes the orange of the site, not a colour of the browser.
  const shot = [...await seek.screenshot()];
  const [played, left, site] = await seek.evaluate(async (input, shot) => {
    const image = await createImageBitmap(new Blob([new Uint8Array(shot)], {type: "image/png"}));
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [image.width, image.height];
    const paint = canvas.getContext("2d");
    paint.drawImage(image, 0, 0);
    const pixel = part => [...paint.getImageData(image.width * part, image.height / 2, 1, 1).data];
    const seen = [pixel(0.25), pixel(0.75)];
    paint.fillStyle = getComputedStyle(input).getPropertyValue("--acc");
    paint.fillRect(0, 0, image.width, image.height);
    return [...seen, pixel(0.25)];
  }, shot);
  const far = (a, b) => Math.max(...a.map((part, i) => Math.abs(part - b[i])));
  assert.ok(far(played, site) < 12, `${played} instead of ${site}`);
  assert.ok(far(left, site) > 40);
  await page.screenshot({path: join(args.out, `recording-${width}.png`)});
  const at = await video.evaluate(v => v.currentTime);
  await seek.press("ArrowRight");
  assert.ok(Math.abs(await video.evaluate(v => v.currentTime) - at - 5) < 0.1);
  await page.getByRole("button", {name: "Смотреть", exact: true}).click();
  await page.getByRole("button", {name: "Пауза", exact: true}).waitFor();
  await page.waitForFunction(() => document.querySelector(".rec").classList.contains("idle"), null, {timeout: 5000});
  const paused = () => video.evaluate(v => v.paused);
  if (width === 320) {
    // A touch where a hidden button lies brings the bar back and presses nothing.
    await video.evaluate(v => { v.currentTime = 0; });
    for (const name of ["mute", "play", "seek"]) {
      await page.waitForFunction(() => document.querySelector(".rec").classList.contains("idle") &&
        getComputedStyle(document.querySelector(".rec-bar")).opacity === "0", null, {timeout: 5000});
      const spot = await page.locator(".rec-" + name).boundingBox();
      const from = await video.evaluate(v => v.currentTime);
      await page.touchscreen.tap(spot.x + spot.width / 4, spot.y + spot.height / 2);
      await page.waitForFunction(() => !document.querySelector(".rec").classList.contains("idle"));
      assert.deepEqual(await video.evaluate((v, from) => [v.paused, v.muted, v.currentTime - from < 3], from), [false, false, true]);
    }
    return;
  }
  // After a press on the picture the keys belong to the player.
  await video.click({position: {x: 200, y: 100}});
  assert.equal(await paused(), true);
  await page.keyboard.press("Space");
  await page.waitForFunction(() => !document.querySelector(".rec video").paused);
  const volume = page.getByRole("slider", {name: "Громкость"});
  const level = await volume.boundingBox();
  await page.mouse.move(level.x + level.width - 8, level.y + level.height / 2);
  await page.mouse.down();
  await page.mouse.move(level.x - 20, level.y + level.height / 2, {steps: 8});
  await page.mouse.up();
  assert.equal(await video.evaluate(v => v.volume), 0);
  await page.getByRole("button", {name: "Включить звук"}).click();
  assert.deepEqual(await video.evaluate(v => [v.muted, v.volume]), [false, 1]);
  // A recording that fails does not look like one that plays.
  await video.evaluate(v => { v.src = "/recordings/absent.mp4"; void v.play().catch(() => {}); });
  await page.waitForFunction(() => document.querySelector(".rec video").error);
  await page.getByRole("button", {name: "Смотреть", exact: true}).waitFor();
  assert.ok(await page.locator(".rec").evaluate(rec => rec.classList.contains("paused")));
  // The next press tries again.
  const again = page.waitForRequest("**/recordings/absent.mp4");
  await page.getByRole("button", {name: "Смотреть", exact: true}).click();
  await again;
});

for (const height of [900, 620]) test("studio the sidebar of a lesson keeps its chapter in sight at " + height, async t => {
  const { page, go, path } = await openCourse(t, {viewport: {width: 1280, height}});
  page.setDefaultTimeout(3000);
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => {
    const tall = document.createElement("style");
    tall.textContent = ".side .cpb .les.les {min-height: 340px}";
    document.head.append(tall);
  }));
  await go(path(4));
  const side = page.locator(".side");
  const head = side.locator("[data-chapter-toggle]");
  const here = side.locator('a[aria-current="page"]');
  const inside = target => target.evaluate(el => {
    const box = el.closest(".nc-tree").getBoundingClientRect();
    const at = el.getBoundingClientRect();
    return at.top >= box.top - 1 && at.bottom <= box.bottom + 1;
  });
  assert.match(await head.innerText(), /Глава 2 из 2/);
  assert.ok(await inside(head));
  assert.ok(await inside(here));
  // The end of the list leaves the name of the chapter in place.
  await side.locator(".nc-tree, .cpl:visible").evaluateAll(all => all.forEach(el => { el.scrollTop = el.scrollHeight; }));
  assert.ok(await inside(head));
  await head.click();
  await side.locator(".cpc").first().click();
  assert.match(await head.innerText(), /Вне глав/);
  assert.equal(await here.isVisible(), false);
  assert.ok(await inside(head));
  await side.getByRole("button", {name: "К текущему уроку"}).click();
  assert.match(await head.innerText(), /Глава 2 из 2/);
  // The row starts below the name of its chapter, not under it.
  const clear = () => page.evaluate(() => {
    const box = (s) => document.querySelector(".side " + s).getBoundingClientRect();
    const row = box('a[aria-current="page"]');
    return row.top < box(".nc-tree").bottom && row.bottom > box("[data-chapter-toggle]").bottom;
  });
  assert.ok(await clear());
  await head.click();
  await page.keyboard.press("Escape");
  assert.ok(await clear());
});

test("a phone keeps the mark named, the way back in the bar and no empty strip over the text", async t => {
  const { page, go, path, state } = await openCourse(t, {lessonCards: true, isMobile: true, hasTouch: true, viewport: {width: 390, height: 844}});
  const top = { top: 59, bottom: 34, left: 0, right: 0 };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: top });
  const box = (selector) => page.locator(selector).boundingBox();
  for (const to of [path(6), `/lessons/${id(401)}?from=%2Fcourses%2Flibrary`]) {
    await go(to);
    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      const word = await box(".acts:not(.end) [data-completed] .abl");
      const panel = await box(".acts:not(.end)");
      assert.ok(word.width > 45 && word.x + word.width < panel.x + panel.width, `${to} ${width}`);
    }
    const bar = await box(".lbar");
    assert.ok(bar.y >= top.top, "the bar clears the notch");
    assert.ok((await box(".acts:not(.end)")).y >= bar.y + bar.height, "the actions stand below the bar");
    const nav = await box(".nav");
    assert.ok(nav.y + nav.height <= 844 - top.bottom, "the tabs clear the home indicator");
    const scroll = (y) => page.locator(".view").evaluate((view, y) => view.scrollTo({ top: y, behavior: "instant" }), y);
    // The text takes the place of the bar on the way down, and the bar returns on the way up.
    const under = () => page.evaluate((y) => Boolean(document.elementFromPoint(200, y)?.closest(".view")), bar.y + 20);
    assert.equal(await under(), false);
    await scroll(400);
    await page.waitForFunction((y) => document.elementFromPoint(200, y)?.closest(".view"), bar.y + 20);
    await scroll(300);
    await page.waitForFunction((y) => document.elementFromPoint(24, y)?.closest(".lbk"), bar.y + 20);
  }
  // A session ahead has no reading progress, its bar leaves all the same.
  state.lives = [{ id: id(602), courseId: null, title: "Разбор выпуска", at: "2099-06-01T10:00:00Z", link: "https://example.test/live", version: 1, announced: true, started: false, materials: [], remind: false }];
  await page.setViewportSize({ width: 390, height: 360 });
  await go("/courses/live/" + id(602));
  await page.locator(".await").waitFor();
  assert.ok((await box(".lbar")).y >= top.top);
  await page.locator(".view").evaluate((view) => view.scrollTo({ top: 150, behavior: "instant" }));
  await page.locator(".lbar.hid").waitFor({ state: "attached" });
  // A short sheet keeps the height of its list.
  await page.setViewportSize({ width: 390, height: 844 });
  await go("/account?tab=notifications");
  await page.getByRole("button", { name: "Настроить уведомления" }).tap();
  const sheet = page.locator("#notifications");
  await sheet.waitFor();
  assert.equal(await sheet.evaluate((e) => e.scrollHeight - e.clientHeight), 0);
  await page.waitForFunction(() => document.querySelector("#notifications").getBoundingClientRect().top > 300);
});

test("the sticky bars of a page that scrolls as a document stay below the notch", async t => {
  const { page, web } = await open(t);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 59, bottom: 34, left: 0, right: 0 } });
  for (const [path, bar] of [["/author/courses/" + course, ".ebar"], ["/author/guides/" + guide, ".cbar"]]) {
    await page.goto(web.url + path);
    await page.evaluate(() => scrollTo({ top: 300, behavior: "instant" }));
    await page.waitForFunction(() => scrollY > 100);
    assert.ok((await page.locator(bar).boundingBox()).y >= 59, path);
    const tabs = page.locator(".vp > .nav");
    if (!(await tabs.count())) continue;
    const nav = await tabs.boundingBox();
    assert.ok(nav.y + nav.height <= page.viewportSize().height - 34, path);
  }
});

test("cards without a date keep the title clear of the bookmark and carry a badge", async t => {
  const { page, go } = await openCourse(t, {lessonCards: true, funnel: true, viewport: {width: 1320, height: 900}});
  for (const [path, card, title, save] of [["/courses/library", ".kc-item", ".kc-title", ".kc-save"]]) {
    await go(path);
    const cards = page.locator(card + ":visible");
    await cards.first().waitFor();
    const bad = await cards.evaluateAll((all, [title, save]) => all.filter((e) => {
      const button = e.querySelector(save);
      return !e.querySelector(".art-badge") ||
        (button && button.getBoundingClientRect().bottom > e.querySelector(title).getBoundingClientRect().top + 6);
    }).map((e) => e.textContent), [title, save]);
    assert.deepEqual(bad, [], path);
  }
});

test("studio the actions of a lesson stay in one row", async t => {
  const { page, go, path } = await openCourse(t, {lessonCards: true, viewport: {width: 390, height: 800}});
  // The first lesson leads to the next one, the last one to the programme.
  const texts = [];
  for (const n of [1, 6]) {
    await go(path(n));
    texts.push(await page.locator(".acts:not(.end) .go").innerText());
    for (const [from, to] of [[320, 440], [690, 710], [950, 1100], [1360, 1360]])
      for (let width = from; width <= to; width += 3) {
        await page.setViewportSize({width, height: 800});
        const rows = await page.locator(".acts:not(.end) .ab:visible").evaluateAll(all => new Set(all.map(e => {
          const box = e.getBoundingClientRect();
          return Math.round((box.top + box.bottom) / 2);
        })).size);
        assert.equal(rows, 1, `lesson ${n} at ${width}`);
      }
  }
  assert.deepEqual(texts, ["Дальше", "Программа"]);
});

test("studio standalone text lessons keep one centered status mark", async t => {
  const { page, go, programme, path } = await openCourse(t, {
    lessonCards: true, viewport: { width: 390, height: 1100 },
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

test("a member outside the community meets one small window a day in the middle of the screen", async t => {
  const chat = {id:id(552),kind:"group",title:"Сообщество",state:"preparing"};
  const community = {linked:false,introduction:null,rows:[chat]};
  const {page,go,path} = await openCourse(t,{lessonCards: true,membership:true,community,clubWindow:true});
  page.setDefaultTimeout(3000);
  const dialog = page.getByRole("dialog",{name:"Вступи в сообщество клуба"});
  const forget = () => page.evaluate(() => localStorage.removeItem("club-window"));
  await go("/");
  await dialog.waitFor();
  // No button is outlined before the reader has pressed a key.
  await page.waitForFunction(() => document.activeElement?.matches(".club-window"));
  await page.keyboard.press("Tab");
  assert.ok(await dialog.getByRole("link",{name:"Подключить Telegram"}).evaluate((link) => link === document.activeElement));
  assert.equal(await dialog.getByRole("link",{name:"Подключить Telegram"}).getAttribute("href"),"/account?connect=telegram#connect-telegram");
  for(const width of [320,390,1280]) {
    await page.setViewportSize({width,height:800});
    const box = await dialog.boundingBox();
    assert.ok(Math.abs(box.x + box.width / 2 - width / 2) <= 1 && Math.abs(box.y + box.height / 2 - 400) <= 1);
    assert.ok(box.width <= 400 && box.x >= 16 && box.height < 500);
    await dialog.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
    assert.equal(await dialog.evaluate((element) => getComputedStyle(element).opacity),"1");
    await page.screenshot({path:join(args.out,`club-window-${width}.png`)});
  }
  // A press on the window's own edge is not a press beside it.
  const box = await dialog.boundingBox();
  await page.mouse.click(box.x + 6,box.y + box.height / 2);
  assert.ok(await dialog.isVisible());
  await dialog.getByRole("button",{name:"Позже"}).click();
  await dialog.waitFor({state:"detached"});
  let asked = 0;
  page.on("request",(request) => { if(request.url().endsWith("/community/club/window")) asked++; });
  await go("/");
  await page.locator(".clubPanel").waitFor();
  assert.equal(asked,0);
  // A lesson is never interrupted.
  await forget();
  await go(path(1));
  await page.waitForLoadState("networkidle");
  assert.equal(asked,0);
  // Telegram is linked: the window asks for the invitation itself.
  community.linked = true;
  chat.state = "outside";
  await go("/");
  await dialog.waitFor();
  await page.route("**/api/v1/community/club/"+chat.id,(route) => route.fulfill({status:503}),{times:1});
  await dialog.getByRole("button",{name:"Вступить"}).click();
  await dialog.getByText("Не удалось получить приглашение").waitFor();
  // An answer that comes after the window is closed leads nowhere.
  let answered;
  const late = new Promise((resolve) => { answered = resolve; });
  await page.route("**/api/v1/community/club/"+chat.id,async (route) => { await late; await route.fulfill({json:{state:"outside",url:"https://t.me/+LateInvite"}}); },{times:1});
  await dialog.getByRole("button",{name:"Вступить"}).click();
  await dialog.getByRole("button",{name:"Позже"}).click();
  await dialog.waitFor({state:"detached"});
  const closed = page.waitForResponse((response) => response.url().endsWith(chat.id));
  answered();
  await closed;
  assert.equal(new URL(page.url()).pathname,"/");
  // The way back inside the site takes the window away: the document stays the same.
  await go("/courses");
  await page.evaluate(() => { window.sameDocument = true; });
  await forget();
  await page.locator('a[href="/"]:visible').first().click();
  await page.waitForURL((url) => url.pathname === "/");
  await dialog.waitFor();
  await page.goBack();
  await page.waitForURL((url) => url.pathname === "/courses");
  await dialog.waitFor({state:"detached"});
  assert.equal(await page.evaluate(() => window.sameDocument),true);
  await forget();
  await go("/");
  await dialog.waitFor();
  await page.route("https://t.me/**",(route) => route.fulfill({contentType:"text/html",body:"<p>Telegram"}));
  await page.route("**/api/v1/community/club/"+chat.id,(route) => route.fulfill({json:{state:"outside",url:"https://t.me/+PersonalInvite"}}));
  await dialog.getByRole("button",{name:"Вступить"}).click();
  await page.waitForURL("https://t.me/+PersonalInvite");
  chat.state = "member";
  await go("/");
  await forget();
  const answer = page.waitForResponse((response) => response.url().endsWith("/community/club/window"));
  await go("/");
  assert.equal((await answer).status(),204);
  await page.waitForLoadState("networkidle");
  assert.equal(await dialog.count(),0);
});

test("studio club shows only available steps and checks membership again on return", async t => {
  const chat = {id:id(552),kind:"group",title:"Сообщество",state:"preparing"};
  const community = {linked:false,introduction:null,rows:[chat]};
  const {page,go} = await openCourse(t,{lessonCards: true,membership:true,community});
  await go("/");
  page.setDefaultTimeout(3000);
  const panel = page.locator(".clubPanel");
  await panel.locator('a[href="/account?connect=telegram#connect-telegram"]').waitFor();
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

test("studio club gives the author the chat without claiming a subscription",async t=>{
  const community = {linked:true,introduction:null,rows:[]};
  const {page,go}=await openCourse(t,{lessonCards: true,authorChat:"-100123456",author:true,community,secondCourse:true});
  await go("/");
  const chat=page.locator(".hm-chat");
  assert.equal(await chat.getAttribute("href"),"https://t.me/c/123456/1");
  assert.equal(await page.locator(".clubPanel").count(),0);
  assert.doesNotMatch(await page.locator(".hm").innerText(),/Подписка|Бессрочный|Вступить/);
  for (const width of [390,768,1024,1440]) {
    await page.setViewportSize({width,height:900});
    await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:join(args.out,"overview-"+width+".png"),animations:"disabled"});
  }
  community.rows.push({id:id(552),kind:"group",title:"Группа клуба",state:"outside"});
  await go("/");
  assert.match(await chat.first().innerText(),/Группа клуба[^]*Вступить/);
});

test("studio club recovers after signing back in with the same role", async t => {
  const community = {linked:true,introduction:null,rows:[]};
  const {page,go}=await openCourse(t,{lessonCards: true,membership:true,community});
  await go("/");
  const panel=page.locator(".clubPanel");
  await panel.waitFor({timeout:3000});
  await page.route("**/community/club/steps", route => route.fulfill({status:401}), {times:1});
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await panel.waitFor({state:"hidden",timeout:3000});
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await panel.waitFor({timeout:3000});
  assert.match(await panel.innerText(),/Подключён/);
  // The community has a row before its chat is ready.
  assert.match(await panel.innerText(),/Сообщество\s+Готовим доступ/);
  await panel.getByRole("button",{name:"Проверить"}).waitFor();
});

test("studio club keeps a text-only introduction until the chat is joined", async t => {
  const chat = {id:id(552),kind:"group",title:"Сообщество",state:"outside"};
  const community = {linked:true,introduction:{text:"Добро пожаловать"},rows:[chat]};
  const {page,go}=await openCourse(t,{lessonCards: true,membership:true,community});
  await go("/");
  assert.match(await page.locator(".clubPanel").innerText(),/Добро пожаловать/);
  Object.assign(chat,{state:"member",url:"https://t.me/c/12345/1"});
  await go("/");
  await page.locator(".hm-chat").waitFor();
  assert.equal(await page.locator(".clubPanel").count(),0);
});

test("studio club leaves only the chat after the welcome step", async t => {
  const community = {linked:true,introduction:{video:"https://intro.example.test/lesson"},rows:[
    {id:id(552),kind:"group",title:"Сообщество",state:"member",url:"https://t.me/c/12345/1"}
  ]};
  const {page,go}=await openCourse(t,{lessonCards: true,membership:true,community});
  await page.context().route("https://intro.example.test/**", route => route.fulfill({body:"welcome"}));
  await page.setViewportSize({width:390,height:900});
  await go("/");
  page.setDefaultTimeout(3000);
  const panel=page.locator(".clubPanel");
  await panel.getByText("Знакомство с платформой").waitFor();
  await page.screenshot({path:join(args.out,"club-welcome.png")});
  await panel.locator("[data-welcome]").click();
  await panel.getByText("Просмотрено").waitFor();
  assert.match(await panel.innerText(),/Telegram.*Подключён.*Сообщество.*Открыть чат/s);
  await go("/");
  await page.locator('.hm-chat[href="https://t.me/c/12345/1"]').waitFor();
  assert.equal(await panel.count(),0);
});

test("studio club drops the author shortcut when the active account changes", async t => {
  const {page,go,state}=await openCourse(t,{lessonCards: true,author:true,authorChat:"-100123456",community:{linked:true,introduction:null,rows:[]}});
  await go("/");
  const link=page.locator('a[href="https://t.me/c/123456/1"]');
  await link.waitFor({timeout:3000});
  state.author=false;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await link.waitFor({state:"detached",timeout:3000});
  await page.locator('[data-home-role="reader-basic"]').waitFor({timeout:3000});
  state.membership=true;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.locator(".clubPanel").waitFor({timeout:3000});
  state.membership=false;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.locator('[data-home-role="reader-basic"]').waitFor({timeout:3000});
  assert.equal(await page.locator(".clubPanel").count(),0);
});

test("studio club keeps the author shortcut out of a course buyer's dashboard",async t=>{
  const {page,go}=await openCourse(t,{lessonCards: true,authorChat:"-100123456"});
  await go("/");
  assert.equal(await page.locator('.clubPanel,a[href="https://t.me/c/123456/1"]').count(),0);
});

test("studio home keeps one column until the course has room beside the news", async t => {
  const { page, go } = await openCourse(t, {lessonCards: true, secondCourse: true});
  await go("/");
  for (const [width, beside] of [[390, false], [700, false], [960, false], [1179, false], [1180, true], [1440, true]]) {
    await page.setViewportSize({width, height: 900});
    const state = await page.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const study = box(".hm-study"), latest = box(".hm-latest");
      return {
        beside: study.left >= latest.right,
        // In one column the course to continue comes first.
        first: study.top <= latest.top,
        cut: [...document.querySelectorAll(".hm-card")].flatMap(card => {
          const edge = card.getBoundingClientRect().right;
          return [...card.querySelectorAll("a,b,small,h2,h3")]
            .filter(e => e.getBoundingClientRect().right > edge + 1).map(e => e.textContent);
        }),
        wide: document.documentElement.scrollWidth > innerWidth,
      };
    });
    assert.deepEqual(state, {beside, first: true, cut: [], wide: false}, String(width));
  }
});

test("studio headings of groups keep one size and a focused row of Home shows its whole ring", async t => {
  const { page, go } = await openCourse(t, {lessonCards: true, secondCourse: true});
  for (const [width, size] of [[390, "19px"], [1440, "22px"]]) {
    await page.setViewportSize({width, height: 900});
    for (const path of ["/courses/library", "/account"]) {
      await go(path);
      const styles = await page.locator("main.view :is(.page, .lpad) h2.h2").evaluateAll(all => all.map(e => {
        const style = getComputedStyle(e);
        return style.fontSize + " " + style.fontWeight;
      }));
      assert.ok(styles.length, path);
      assert.deepEqual([...new Set(styles)], [size + " 600"], path + " " + width);
    }
    await go("/");
    await page.keyboard.press("Tab");
    await page.locator(".hm-latest .hm-row").first().focus();
    assert.equal(await page.locator(".hm-latest .hm-row").first().evaluate(e => getComputedStyle(e).outlineOffset), "-3px");
  }
});

test("studio home puts the first steps first and then gives their place to the chat", async t => {
  const community = {linked:false,introduction:null,rows:[]};
  const { page, go, state } = await openCourse(t, {lessonCards: true, membership: true, community, secondCourse: true});
  state.news = [{id:id(700), title:"Новый урок", text:"Урок открыт", link:null, pinned:true, publishedAt:"2026-01-04T10:00:00Z"}];
  state.lives = [{
    id:id(601), courseId:null, title:"Запись", at:"2026-01-01T10:00:00Z", link:"https://example.test/live",
    version:1, announced:true, started:true, materials:[id(401)], remind:false,
  }];
  const ordered = async names => {
    await go("/");
    await page.setViewportSize({width: 390, height: 900});
    const tops = await page.evaluate(names => names
      .map(name => document.querySelector(name).getBoundingClientRect().top), names);
    assert.deepEqual(tops, tops.toSorted((a, b) => a - b), names.join());
  };
  const rest = [".hm-latest", ".hm-pin", ".hm-air", ".hm .ccards"];
  await ordered([".clubPanel", ".hm-study", ...rest]);
  assert.match(await page.locator(".clubPanel").innerText(), /Telegram\s+Подключить\s+Сообщество\s+Откроется после Telegram\s+Вступить/);
  assert.equal(await page.locator(".hm-chat").count(), 0);
  // The line about unlimited access leads nowhere, yet looks like the rest of the panel.
  await page.setViewportSize({width: 1280, height: 900});
  assert.deepEqual(await page.locator(".railfoot > .term").evaluate(el => [el.tagName, getComputedStyle(el).display]), ["SPAN", "flex"]);
  community.linked = true;
  community.rows.push({id:id(552),kind:"group",title:"Чат клуба",state:"member",url:"https://t.me/c/12345/1"});
  const withChat = [".hm-study", ".hm-latest", ".hm-pin", ".hm-chat", ".hm-air", ".hm .ccards"];
  await ordered(withChat);
  assert.equal(await page.locator(".clubPanel").count(), 0);
  assert.equal(await page.locator(".hm-chat").getAttribute("href"), "https://t.me/c/12345/1");
  // A chat that cannot be checked right now does not bring the first steps back.
  Object.assign(community.rows[0], {state:"unavailable", url:undefined});
  await ordered(withChat);
  // A course buyer outside the club has the chat of the course there.
  state.membership = false;
  Object.assign(community.rows[0], {title:"Группа курса", state:"outside"});
  await ordered(withChat);
  assert.match(await page.locator(".hm-chat").innerText(), /Группа курса[^]*Вступить/);
});

test("studio covers and progress fit the responsive home", async t => {
  const { page, go } = await openCourse(t, {lessonCards: true,secondCourse:true});
  await go("/");
  for (const width of [1440, 1100, 960, 768, 390, 320]) {
    await page.setViewportSize({width,height:900});
    await page.screenshot({path:join(args.out,"home-courses-"+width+".png"),animations:"disabled"});
    const hero=page.locator(".hm-study");
    const cover=await hero.locator(".hm-cover").boundingBox();
    const svg=await hero.locator(".hm-cover svg").boundingBox();
    assert.ok(svg.width>cover.width-1 && svg.height>cover.height-1, width+" "+JSON.stringify({cover,svg}));
    assert.equal(await hero.getByRole("progressbar").getAttribute("aria-valuenow"), "1");
    assert.ok(await page.locator(width>=960 ? ".side" : "body > .nav").isVisible());
    // Home has no sections of its own.
    assert.equal(await page.locator(".section-tabs").count(), 0);
    assert.ok(await page.locator(".hm").evaluate(el=>el.scrollWidth<=el.clientWidth));
    const title=await hero.locator("h2").boundingBox();
    // On a tablet the lessons stand beside the cover, elsewhere below it.
    const lessons=await hero.locator(".hm-steps").boundingBox();
    if(width>=640 && width<1180) assert.ok(lessons.x>=cover.x+cover.width, String(width));
    else assert.ok(lessons.y>=cover.y+cover.height, String(width));
    if(width<640) assert.ok(title.x>=cover.x+cover.width, String(width));
    else assert.ok(title.y>=cover.y+cover.height, String(width));
    const go=await hero.locator(".hm-go").boundingBox();
    assert.ok(go.height>=44 && await hero.locator('[aria-current="step"]').isVisible(), String(width));
  }
});

test("studio themes filter publications without a duration cutoff", async t => {
  const {page,go,programme}=await openCourse(t,{lessonCards: true,withTopics:true,viewport:{width:1440,height:900}});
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

test("a library menu opens under its button in a window of any width", async t => {
  const {page, go} = await openCourse(t, {lessonCards: true, withTopics: true});
  page.setDefaultTimeout(3000);
  for (const width of [390, 1360, 2300, 2560, 3000, 3840]) {
    await page.setViewportSize({width, height: 1400});
    await go("/courses/library");
    for (const name of ["type", "topic", "order"]) {
      const button = page.locator(`[aria-controls="kf-${name}"]`);
      await button.click();
      // The menu takes its place when the browser reports it open.
      await page.locator(`[aria-controls="kf-${name}"][aria-expanded="true"]`).waitFor();
      const at = await button.boundingBox();
      const menu = await page.locator("#kf-" + name).boundingBox();
      const label = `${name} at ${width}`;
      const gap = menu.y - at.y - at.height;
      assert.ok(gap > 0 && gap < 20, `${label}: ${gap} below the button`);
      // Right edges meet unless the menu would leave a narrow window.
      const shift = menu.x + menu.width - at.x - at.width;
      assert.ok(Math.abs(shift) < 3 || menu.x < 12, `${label}: ${shift} aside`);
      assert.ok(menu.x >= 0 && menu.x + menu.width <= width, label + ": outside the window");
      await page.keyboard.press("Escape");
    }
  }
});

test("studio the courses of a material open over the cards below", async t => {
  const {page, go} = await openCourse(t, {lessonCards: true});
  page.setDefaultTimeout(3000);
  for (const width of [390, 1000, 1360]) {
    await page.setViewportSize({width, height: 900});
    await go("/courses/library");
    const card = page.locator(".kc-grid .kc-item").first();
    // The fixture has one course: the card gets the choice the server draws for two.
    await card.evaluate(item => {
      const article = document.createElement("article");
      const tile = item.querySelector(".kc");
      tile.before(article);
      article.append(tile);
      article.insertAdjacentHTML("beforeend", '<details class="kc-courses"><summary>Выбрать курс</summary><ul><li><a href="/courses">Первый</a></li><li><a href="/courses">Второй</a></li></ul></details>');
    });
    const summary = card.locator("summary");
    await summary.click();
    // A click reaches the link itself, not a card under the list.
    for (const link of await card.locator("li a").all()) await link.click({trial: true});
    await page.keyboard.press("Escape");
    assert.ok(await card.locator("ul").isHidden());
    assert.ok(await summary.evaluate(e => e === document.activeElement));
  }
});

test("studio standalone material stays in received and uses a full-width title",async t=>{
  const {page,go}=await openCourse(t,{lessonCards: true,funnel:true});
  const hash="#file-"+"a".repeat(64);
  await go("/courses/library"+hash);
  await page.waitForURL(u=>u.search==="?filter=received" && u.hash===hash,{timeout:3000});
  await page.locator(hash).waitFor({state:"visible",timeout:3000});
  await go("/");
  // What came from the bot is not news of the club.
  await page.locator(".hm-latest").waitFor({timeout:3000});
  assert.ok(!(await page.locator(".hm-latest").innerText()).includes(lessonTitles[0]));
  await go("/courses/library");
  await page.locator("#materials").waitFor({timeout:3000});
  assert.ok(!(await page.locator(".view").innerText()).includes(lessonTitles[0]));
  await go("/lessons/"+id(401)+"?from=%2F");
  await page.locator(".mhd").waitFor({timeout:3000});
  for(const width of [320,390,430]){
    await page.setViewportSize({width,height:844});
    const box=await page.locator(".mhd h1").boundingBox();
    assert.ok(box.width>=width-40);
    if(width>=390) assert.ok(box.height<62);
    assert.ok((await page.locator(".acts:not(.end)").boundingBox()).width>=width-32);
    assert.doesNotMatch(await page.locator("article").innerText(),/Получен в боте/);
    await page.screenshot({path:join(args.out,"reader-"+width+".png")});
  }
  await page.locator("article [data-bookmark]").click();
  await page.locator('article [data-bookmark][aria-pressed=true]').waitFor({timeout:3000});
});

for(const width of [390,1280]) test("club dependency context at "+width,async t=>{
  const {page,go,state}=await openCourse(t,{membership:true,hasTouch:width===390});
  page.setDefaultTimeout(3500);
  await page.setViewportSize({width,height:640});
  const source=JSON.parse(await readFile("tests/fixtures/club-library.json","utf8"));
  source.guideComponentId="notes";
  source.components.find(c=>c.id==="review").optional.push("notes");
  const overview=b=>({...b,components:b.components.map(({files,...c})=>c)});
  state.bundles=[overview(source)];
  // Known /files responses for this fixture, independent of the product build.
  const requiredByTarget={
    reading:["notes","summary","review"],review:["notes","summary","review"],
    summary:["notes","summary"],notes:["notes"],chart:["chart","scale"],
  };
  state.libraryFiles=({componentId,collectionId,whole})=>{
    const required=requiredByTarget[componentId??collectionId];
    const edition=whole?source:{
      ...source,required,optional:[],
      introComponentId:required.includes(source.introComponentId)?source.introComponentId:undefined,
      guideComponentId:required.includes(source.guideComponentId)?source.guideComponentId:undefined,
      collections:collectionId?source.collections.filter(c=>c.id===collectionId):undefined,
      components:source.components.filter(c=>required.includes(c.id)).map(c=>({...c,
        optional:c.id==="review"?["notes"]:[],
      })),
    };
    return {bundle:overview(edition),files:edition.components.flatMap(c=>c.files.map(({data,...f})=>f))};
  };
  const filter="?q=weekly&expanded=1&group=skills";
  const set="/club-library/set/weekly/";
  const address="/club-library/collection/weekly/1.2.0/reading"+filter;
  await go(set+"review");
  const extras=page.locator("[data-included] h3").filter({hasText:"Дополнения вне выдачи"}).locator("+ p");
  assert.deepEqual(await extras.locator("a").allTextContents(),["Диаграмма"]);
  await go(address);
  const dependency=page.locator('[data-included] li > a[href*="/summary"]');
  await dependency.scrollIntoViewIfNeeded();
  const top=()=>page.locator(".main > .view").evaluate(el=>el.scrollTop);
  const before=await top();
  assert.ok(before>0);
  await dependency.click();
  await page.waitForURL(u=>u.pathname===set+"summary");
  assert.equal(new URL(page.url()).searchParams.get("fromCollection"),"reading");
  assert.equal(await page.locator('[data-included] a[href*="/review"]').count(),0);
  assert.equal(await page.locator('[data-included] a[href*="/notes?"]').first().evaluate(a=>new URL(a.href).searchParams.get("fromCollection")),"reading");
  await page.locator("a[data-back]").click();
  await page.waitForURL(u=>u.pathname+u.search===address);
  assert.ok(Math.abs((await top())-before)<4);
  const guide=page.getByRole("link",{name:/Памятка комплекта/});
  await guide.scrollIntoViewIfNeeded();
  const guideTop=await top();
  assert.ok(guideTop>0);
  await guide.click();
  const context=filter+"&fromCollection=reading&edition=1.2.0";
  assert.equal(new URL(page.url()).pathname+new URL(page.url()).search,set+"notes"+context);
  const target=()=>page.locator("[data-target]").evaluate(el=>JSON.parse(el.dataset.target));
  assert.deepEqual(await target(),{id:"weekly",version:"1.2.0",componentId:"notes"});
  await page.locator("a[data-back]").click();
  await page.waitForURL(u=>u.pathname+u.search===address);
  assert.ok(Math.abs((await top())-guideTop)<4);
  const bundle=page.getByRole("link",{name:/Комплект «Итоги недели»/});
  await bundle.click();
  assert.equal(new URL(page.url()).search,context);
  assert.deepEqual(await target(),{id:"weekly",version:"1.2.0",whole:true});
  assert.equal(await guide.getAttribute("href"),set+"notes"+context);
  assert.equal(await page.locator('[data-included] a[href*="/chart"]').getAttribute("href"),set+"chart"+filter);
  await page.locator("a[data-back]").click();
  await page.waitForURL(u=>u.pathname+u.search===address);
  await page.locator("a[data-return]").click();
  await page.waitForURL(u=>u.pathname+u.search==="/courses/resources"+filter);
  await go(set+"chart?fromCollection=reading&edition=1.2.0");
  assert.equal(await page.locator("a[data-return]").getAttribute("href"),"/courses/resources");
  await go(set+"notes"+filter+"&fromCollection=reading&edition=1.1.0");
  assert.equal(await page.locator("a[data-return]").getAttribute("href"),"/courses/resources"+filter);

  // Both roots are already in the reading projection. The guide remains a dependency.
  source.collections[0].components=["review","summary"];
  state.bundles=[overview(source)];
  await go(address);
  const cards=page.locator("[data-included] .rs-card h3 a");
  assert.deepEqual(await cards.allTextContents(),["Разбор","Сводка"]);
  await cards.filter({hasText:"Сводка"}).click();
  await page.waitForURL(u=>u.pathname+u.search===set+"summary"+context);
  assert.deepEqual(await target(),{id:"weekly",version:"1.2.0",componentId:"summary"});
  await page.getByRole("link",{name:"Назад: Разбор заметок"}).click();
  await page.waitForURL(u=>u.pathname+u.search===address);
});

async function showcase(t,options={}) {
  const {page,go,state}=await openCourse(t,{membership:true,...options});
  page.setDefaultTimeout(3500);
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(()=>Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>window.copied=text}}));
  const source=JSON.parse(await readFile("tests/fixtures/tools-edition.json","utf8"));
  const {showcase,components,...rest}=source;
  const bundle={...rest,components:components.map(({files,...part})=>part)};
  state.bundles=[{...bundle,showcase:{...showcase,images:showcase.images.map(({data,...image})=>image)}}];
  const file=components.find(c=>c.id==="agenda-file").files[0];
  state.libraryFile=({target,path})=>components.find(c=>c.id===target.componentId)?.files.find(f=>f.path===path);
  return {page,go,state,bundle,file,set:"/club-library/set/sample-week/"};
}

test("showcase diagram and nested bookmarks stay independent",async t=>{
  const {page,go,state,set}=await showcase(t);
  const sent=[];
  await page.route("**/club-library/bookmark",route=>{
    const command=route.request().postDataJSON();
    sent.push(command.componentId);
    return route.fulfill({json:{saved:command.saved}});
  });
  await go(set+"report");
  await page.locator('[data-node="check-facts"]').click();
  await page.locator('[data-pane="check-facts"]:visible').waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const own=page.locator('.object-heading [data-rs="save"]');
  await own.click();
  await page.locator('.object-heading [aria-pressed=true]').waitFor();
  assert.equal(await page.locator(".tl-card [aria-pressed=false]").count(),1);
  state.libraryMarks=[{id:"sample-week",version:"2.0.0",componentId:"old-table"}];
  await go(set+"old-table");
  await own.click();
  await own.waitFor({state:"detached"});
  assert.equal(await page.locator(".tl-card [aria-pressed=false]").count(),1);
  assert.deepEqual(sent,["report","old-table"]);
});

test("showcase lets a member remove a whole bookmark after the system is gone",async t=>{
  const {page,go,state,bundle}=await showcase(t);
  const {showcase:view}=state.bundles[0];
  view.entries[0]={id:"week",kind:"service"};
  view.featured.home=["report"];
  delete view.retired[0].parts;
  const target={id:bundle.id,version:bundle.version,whole:true};
  state.libraryMarks=[target];
  state.libraryFiles=()=>({bundle,files:[{path:"notes.txt",sha256:"a".repeat(64)}]});
  await go("/courses/resources?filter=saved");
  await page.locator("[data-tool-list] .tl-card h3 a").click();
  const mark=page.locator('.object-heading [data-rs="save"]');
  assert.equal(await mark.getAttribute("aria-pressed"),"true");
  let sent;
  await page.route("**/club-library/bookmark",route=>{
    sent=route.request().postDataJSON();
    return route.fulfill({json:{saved:false}});
  });
  await mark.click();
  await page.locator('.object-heading [aria-pressed=false]').waitFor();
  assert.deepEqual(sent,{...target,saved:false});
});

test("showcase copies the actual instructions, including changes and both program tabs",async t=>{
  const {page,go,set}=await showcase(t);
  const check=async id=>{
    const scope=page.locator("#"+id);
    const text=await scope.locator("[data-copy-source]").textContent();
    assert.ok(text.trim());
    await page.evaluate(()=>window.copied=null);
    await scope.locator("[data-copy-text]").click();
    await page.waitForFunction(()=>window.copied!==null);
    assert.equal(await page.evaluate(()=>window.copied),text);
    return text;
  };
  await go(set+"week");
  const original=await check("by-agent");
  await page.locator('[data-node="language"]').click();
  await page.locator('[data-switch="language"]').click();
  const changed=await check("by-agent");
  assert.notEqual(changed,original);
  await page.reload();
  assert.equal(await check("by-agent"),changed);
  for(const id of ["report","report-lead","spelling","sheet-viewer"]){
    await go(set+id);
    await check("by-agent");
  }
  await page.getByRole("tab",{name:"Терминал"}).click();
  assert.match(await check("by-terminal"),/^git clone .*\ncd sheet-viewer$/);
  await go(set+"week");
  await page.locator(".tl-rows [data-copy-text]").first().click();
  await page.waitForFunction(()=>window.copied!==undefined);
  assert.equal(await page.evaluate(()=>window.copied),"Подготовь отчёт за неделю");
});

test("showcase refuses instructions and requests after revocation or a change of edition",async t=>{
  const {page,go,set,state}=await showcase(t);
  const [active]=state.bundles;
  for(const [id,control] of [
    ["week",".tl-rows [data-copy-text]"],["week","#by-agent button"],
    ["sheet-viewer","#by-terminal button"],
  ]){
    state.bundles=[active];
    await go(set+id);
    if(id==="sheet-viewer")await page.getByRole("tab",{name:"Терминал"}).click();
    await page.evaluate(()=>{
      window.copied=null;
      window.messages=[];
      document.addEventListener("cabinet-toast",event=>window.messages.push(event.detail));
    });
    await page.route("**/club-library/set/**",route=>route.fulfill({status:403,body:""}),{times:1});
    for(const next of [[active],[],[{...active,version:"2.0.1"}]]){
      state.bundles=next;
      await page.locator(control).first().click();
      await page.waitForFunction(()=>window.messages.length);
      assert.equal(await page.evaluate(()=>window.copied),null);
      assert.match(await page.evaluate(()=>window.messages.shift()),/Обнови страницу/);
    }
  }
});

test("showcase ignores late access checks after a change with or without a new copy",async t=>{
  const {page,go,set}=await showcase(t);
  for(const [status,again] of [[200,true],[403,true],[200,false],[403,false]]){
    await go(set+"week");
    const button=page.locator("#by-agent button");
    await page.evaluate(status=>{
      window.messages=[];
      window.writes=[];
      document.addEventListener("cabinet-toast",event=>window.messages.push(event.detail));
      navigator.clipboard.writeText=async text=>window.writes.push(text);
      const send=window.fetch;
      window.fetch=async(...args)=>{
        window.fetch=send;
        const body=await (await send(...args)).text();
        return new Promise(resolve=>window.finish=()=>resolve(new Response(body,{status})));
      };
    },status);
    await button.click();
    await page.waitForFunction(()=>window.finish);
    await page.locator('[data-node="language"]').click();
    await page.locator('[data-switch="language"]').click();
    const text=await page.locator("#by-agent [data-copy-source]").textContent();
    if(again){
      await button.click();
      await page.waitForFunction(()=>window.messages.length);
    }
    await page.evaluate(()=>window.finish());
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
    assert.deepEqual(await page.evaluate(()=>window.writes),again?[text]:[]);
    assert.deepEqual(await page.evaluate(()=>window.messages),again?["Скопировано"]:[]);
  }
});

test("showcase never copies a previous choice while the approval request is pending",async t=>{
  const {page,go,set,bundle}=await showcase(t);
  await go(set+"week");
  const endpoint="**/club-library/select";
  const proceed=Promise.withResolvers();
  const button=page.locator("#cl-choice button[type=submit]");
  await page.locator(".tl-hand summary").click();
  await page.route(endpoint,async route=>{
    await proceed.promise;
    await route.fulfill({json:{bundle,selectionId:"sel_example",expiresAt:"2030-01-01T10:00:00.000Z"}});
  },{times:1});
  await page.evaluate(()=>window.copied=null);
  try{
    await Promise.all([page.waitForRequest(endpoint),button.click()]);
    await page.locator('[data-node="language"]').click();
    await page.locator('[data-switch="language"]').click();
    assert.ok(await button.isDisabled());
    await page.locator('[data-switch="language"]').click();
  }finally{proceed.resolve();}
  await page.waitForFunction(()=>!document.querySelector("#cl-choice button").disabled);
  assert.equal(await page.locator(".tl-hand [role=status]").textContent(),"");
  assert.equal(await page.evaluate(()=>window.copied),null);
});

test("showcase one-time copy and preview reject revoked access and stale editions",async t=>{
  const {page,go,set,bundle,file}=await showcase(t);
  await go(set+"week");
  await page.locator(".tl-hand summary").click();
  const status=page.locator(".tl-hand [role=status]");
  const old={...bundle,version:"2.0.1"};
  for(const code of [403,409,200]){
    await page.route("**/club-library/select",route=>route.fulfill({status:code,json:{
      bundle:old,selectionId:"sel_example",expiresAt:"2030-01-01T10:00:00.000Z",
    }}),{times:1});
    await page.locator("#cl-choice button[type=submit]").click();
    await status.filter({hasText:/Доступ закрыт|Состав изменился|Обнови страницу/}).waitFor();
    assert.equal(await page.evaluate(()=>window.copied),undefined);
    assert.ok(await page.locator(".tl-hand textarea").isHidden());
    await page.route("**/club-library/files",route=>route.fulfill({status:code,json:{
      bundle:old,files:[{path:file.path,sha256:file.sha256}],
    }}),{times:1});
    await page.locator("#cl-choice [data-preview]").click();
    await status.filter({hasText:"Не удалось подтвердить доступ"}).waitFor();
    assert.ok(await page.locator(".rs-preview").isHidden());
  }
});

async function changingChoice(t){
  const {page,go,set,bundle}=await showcase(t);
  await page.route("**/club-library/select", route=>route.fulfill({json:{
    bundle,selectionId:"sel_example",expiresAt:"2030-01-01T10:00:00.000Z",
  }}));
  await go(set+"week");
  await page.locator('[data-node="language"]').click();
  await page.locator(".tl-hand summary").click();
  const submit=page.locator("#cl-choice button[type=submit]");
  const toggle=page.locator('[data-switch="language"]');
  const manual=page.locator(".tl-hand [data-copy]");
  const status=page.locator(".tl-hand [role=status]");
  const cleared=async()=>{
    assert.ok(await manual.isHidden());
    assert.equal(await manual.inputValue(),"");
    assert.equal(await status.textContent(),"");
  };
  return {page,submit,toggle,manual,status,cleared};
}

test("showcase clears the manual command and previous success when changing parts",async t=>{
  const {page,submit,toggle,manual,status,cleared}=await changingChoice(t);
  await page.evaluate(()=>{
    document.execCommand=()=>false;
    navigator.clipboard.writeText=async()=>{throw new Error()};
  });
  await submit.click();
  await manual.waitFor();
  assert.match(await manual.inputValue(),/--component=spelling/);
  await toggle.click();
  await cleared();
  await submit.click();
  await manual.waitFor();
  assert.doesNotMatch(await manual.inputValue(),/--component=spelling/);
  await page.evaluate(()=>navigator.clipboard.writeText=async text=>window.copied=text);
  await submit.click();
  await status.filter({hasText:"Скопировано"}).waitFor();
  await toggle.click();
  await cleared();
});

test("showcase ignores late clipboard completions and never retries a stale command",async t=>{
  const {page,submit,toggle,cleared}=await changingChoice(t);
  await page.evaluate(()=>document.addEventListener("cabinet-toast",event=>window.messages.push(event.detail)));
  for(const button of [submit,page.locator("#by-agent button")]){
    for(const outcome of ["reject","resolve"]){
      await page.evaluate(()=>{
        window.attempts=0;
        window.messages=[];
        document.execCommand=()=>{window.attempts++;return true};
        window.pending=null;
        navigator.clipboard.writeText=()=>new Promise((resolve,reject)=>window.pending={resolve,reject});
      });
      await button.click();
      await page.waitForFunction(()=>window.pending);
      await toggle.click();
      await page.evaluate(async outcome=>{
        window.pending[outcome]();
        await new Promise(resolve=>requestAnimationFrame(()=>resolve()));
      },outcome);
      assert.equal(await page.evaluate(()=>window.attempts),0);
      assert.deepEqual(await page.evaluate(()=>window.messages),[]);
      await cleared();
    }
  }
});

test("showcase selection recovers after reloading an empty system",async t=>{
  const {page,go,set,bundle}=await showcase(t);
  await page.route("**/club-library/select", route=>route.fulfill({json:{
    bundle,selectionId:"sel_example",expiresAt:"2030-01-01T10:00:00.000Z",
  }}));
  await go(set+"week");
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const toggle=async id=>{
    await page.locator('[data-node="'+id+'"]').click();
    await page.locator('[data-switch="'+id+'"]').press("Space");
  };
  for(const id of ["language","notes","weekly-report"])await toggle(id);
  await page.reload();
  const submit=page.locator("#cl-choice button[type=submit]");
  assert.ok(await submit.isDisabled());
  assert.ok(await page.locator("#by-agent button").isDisabled());
  await toggle("language");
  assert.ok(await page.locator("#by-agent button").isEnabled());
  await page.locator(".tl-hand summary").click();
  await submit.click();
  await page.waitForFunction(()=>window.copied);
  const text=await page.evaluate(()=>window.copied);
  assert.match(text,/--component=spelling/);
  assert.doesNotMatch(text,/--whole|--component=report/);
});

test("showcase file buttons recheck access for each copy and download",async t=>{
  const {page,go,set,state,file}=await showcase(t);
  file.data=file.data.replaceAll("\n","\r\n")+"\t  & < >\r\n";
  file.sha256=(await import("node:crypto")).createHash("sha256").update(file.data).digest("hex");
  await go(set+"agenda-file");
  await page.locator("[data-copy-file]").click();
  await page.waitForFunction(()=>window.copied);
  assert.equal(await page.evaluate(()=>window.copied),file.data);
  await page.evaluate(()=>window.copied=null);
  await page.locator(".tl-tp [data-copy-text]").click();
  await page.waitForFunction(()=>window.copied);
  assert.equal(await page.evaluate(()=>window.copied),file.data);
  const downloads=[];
  page.on("download",d=>downloads.push(d));
  const [download]=await Promise.all([page.waitForEvent("download"),page.locator("[data-save-file]").click()]);
  assert.equal(await readFile(await download.path(),"utf8"),file.data);
  await page.evaluate(()=>window.copied=null);
  state.libraryFile=()=>({...file,data:"Changed",sha256:"f".repeat(64)});
  await page.evaluate(()=>document.addEventListener("cabinet-toast",event=>window.message=event.detail));
  await page.locator("[data-copy-file]").click();
  await page.waitForFunction(()=>window.message);
  assert.equal(await page.evaluate(()=>window.copied),null);
  state.libraryFile=()=>null;
  for(const status of [403,409]){
    if(status===409)await page.route("**/club-library/file",route=>route.fulfill({status,json:{}}));
    for(const button of ["[data-copy-file]",".tl-tp [data-copy-text]","[data-save-file]"]){
      const checked=page.waitForResponse(r=>r.url().endsWith("/club-library/file")&&r.status()===status);
      await page.locator(button).click();
      const request=(await checked).request().postDataJSON();
      assert.equal(request.target.version,"2.0.0");
    }
  }
  assert.equal(await page.evaluate(()=>window.copied),null);
  assert.equal(downloads.length,1);
});

for(const width of [390,1280,1440]) test("the list of tools leads to a page, a kind, a search and a bookmark at "+width, async t=>{
  const {page,go,state}=await openCourse(t,{membership:true,hasTouch:width===390});
  page.setDefaultTimeout(3500);
  await page.setViewportSize({width,height:844});
  await page.addInitScript(()=>Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>window.copied=text}}));
  const bundle=JSON.parse((await import("node:fs")).readFileSync("tests/fixtures/club-library.json","utf8"));
  // Legacy v1 without role metadata still lists every distinct title.
  delete bundle.collections;
  delete bundle.guideComponentId;
  delete bundle.introComponentId;
  for (const c of bundle.components) delete c.files;
  bundle.components[0].overview={
    summary:"Наблюдения за днём",diagram:{kind:"layers",nodes:["Итог","События","Наблюдение"],caption:"Уровни заметки"},
    repository:"https://example.org/repository",website:"https://example.org/docs"
  };
  state.bundles=[bundle];
  await go("/courses/resources");
  const list=page.locator("[data-tool-list]");
  const cards=list.locator("article:visible");
  const card=cards.filter({hasText:"Студия света"});
  await card.waitFor();
  assert.equal(await cards.count(),9);
  assert.doesNotMatch(await list.innerText(),/клуб|Скопировать|набор|шаблон/i);
  await list.getByRole("link",{name:"Заметки",exact:true}).click();
  await page.getByRole("heading",{level:1,name:/^Заметки/}).waitFor();
  await page.getByText("Уровни заметки",{exact:true}).waitFor();
  assert.equal(await page.getByRole("link",{name:/Репозиторий/}).getAttribute("href"),"https://example.org/repository");
  assert.equal(await page.getByRole("link",{name:/Сайт/}).getAttribute("href"),"https://example.org/docs");
  await page.getByRole("button",{name:"Скачать всё",exact:true}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.getByRole("link",{name:/Назад/}).click();
  await page.waitForURL(/courses\/resources$/);
  const menu=page.locator(width===390?".section-tabs":".side");
  await menu.getByRole("link",{name:/^Программы/}).first().click();
  await page.waitForURL(/kind=program/);
  assert.equal(await page.getByRole("heading",{level:1}).innerText(),"Программы");
  assert.equal(await cards.count(),2);
  await menu.getByRole("link",{name:/^Все/}).first().click();
  await page.waitForURL(/courses\/resources$/);
  const field=page.getByRole("searchbox",{name:"Поиск инструментов"});
  await field.fill("свет");
  await page.waitForURL(u=>u.searchParams.get("q")==="свет");
  await page.waitForFunction(()=>document.querySelectorAll("[data-tool-list] article").length===1);
  await card.getByRole("link").focus();
  await page.keyboard.press("Enter");
  await page.waitForURL(u=>u.pathname==="/courses/resources/"+id(890));
  assert.equal(await page.locator("dialog[open]").count(),0);
  await page.getByText("Проверь свет.",{exact:true}).first().waitFor();
  await page.getByRole("button",{name:/Скопировать для агента/}).click();
  await page.waitForFunction(()=>window.copied);
  const copied=await page.evaluate(()=>window.copied);
  assert.match(copied,/https:\/\/example.test\/lamp/);
  assert.match(copied,/Проверь свет/);
  const more=page.getByRole("button",{name:"Ещё действия"});
  assert.equal(await more.count(),1);
  assert.equal(await page.locator(".rs-detail details").count(),0);
  assert.ok(await page.locator(".rs-lead").evaluate(el=>el.getBoundingClientRect().top<document.querySelector(".rs-toolbar").getBoundingClientRect().top));
  await more.press("Enter");
  await page.keyboard.press("Enter");
  const preview=page.getByRole("dialog",{name:"Текст для агента"});
  await preview.waitFor();
  assert.equal(await preview.locator("[data-agent]").innerText(),copied);
  await page.keyboard.press("Escape");
  assert.ok(await more.evaluate(el=>el===document.activeElement));
  assert.equal(await page.getByRole("link",{name:/Сайт/}).getAttribute("href"),"https://example.test/lamp");
  await page.getByRole("button",{name:"Только ссылку"}).click();
  await page.waitForFunction(()=>window.copied==="https://example.test/lamp");
  await page.getByRole("link",{name:/Назад/}).click();
  // «Назад» brings the same search, and the bookmark counts at once.
  await page.waitForURL(u=>u.pathname==="/courses/resources"&&u.searchParams.get("q")==="свет");
  assert.equal(await field.inputValue(),"свет");
  await card.getByRole("button",{name:/^В закладки/}).click();
  await card.getByRole("button",{name:/^Убрать из закладок/}).waitFor();
  await page.reload();
  await page.locator('a[href="/courses/resources?filter=saved"]:visible').first().click();
  await page.waitForURL(/filter=saved/);
  await card.waitFor();
  assert.equal(await cards.count(),1);
  // The whole card leads to its page.
  await card.click({position:{x:18,y:70}});
  await page.waitForURL(u=>u.pathname==="/courses/resources/"+id(890));
});
for (const width of [390,1280]) test("resource links in preview and clipboard at "+width,async t=>{
  const {state,go,path,page}=await openCourse(t,{membership:true});
  page.setDefaultTimeout(4000);
  await page.setViewportSize({width,height:844});
  await page.addInitScript(()=>Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>window.copied=text}}));
  const command="import auth from './auth/config.js';\ncp src/auth/config.ts dist/auth/config.ts";
  const url="https://example.org/search?keyword=club&author=Ivan";
  const link="[Получить](?delivery=00000000-0000-4000-8000-000000000001)";
  state.lessonResources=[{id:id(890),title:"Поиск",description:"Открыть результаты",topics:["Дизайн"],type:"Шаблон",url,example:command,instruction:link}];
  state.lessonBlocks=[{id:id(510),version:1,alternatives:[],body:{kind:"resource",resourceId:id(890),text:"Сверь результаты"}}];
  await go(path(1));
  await page.getByRole("link",{name:"Поиск",exact:true}).click();
  const button=name=>page.getByRole("button",{name,exact:true});
  await button("Только ссылку").click();
  await page.waitForFunction(value=>window.copied===value,url);
  await button("Скопировать пример").click();
  await page.waitForFunction(value=>window.copied===value,command);
  await button("Ещё действия").click();
  await button("Текст для агента").click();
  await page.locator("dialog[open]").waitFor();
  const preview=await page.locator("[data-agent]").innerText();
  assert.ok(preview.includes(command)&&preview.includes(url));
  assert.doesNotMatch(await page.locator(".rs-detail").innerText(),/delivery=|00000000-0000-4000-8000-000000000001/);
  await page.keyboard.press("Escape");
  await button("Скопировать для агента").click();
  await page.waitForFunction(value=>window.copied===value,preview);
});

for (const width of [390,1280]) test("lesson resources copy the example and all steps at "+width,async t=>{
  const {state,go,path,page}=await openCourse(t,{membership:true});
  page.setDefaultTimeout(4000);
  await page.setViewportSize({width,height:844});
  await page.addInitScript(()=>Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>window.copied=text}}));
  const example="//#region\n// runDemo()\n"+"Задача <цель>\n".repeat(400)+"Итог";
  state.lessonResources=[
    {id:id(890),title:"План",description:"Настроить проект",topics:["Дизайн"],type:"Шаблон",example,instruction:"Уточни цель. https://example.org/doc(v1)?token=private date +%Y/%m/%d",url:"https://example.org/O'Reilly?token=synthetic"},
    {id:id(891),title:"Макет",description:"Собрать макет",topics:["Дизайн"],type:"CLI",url:"https://example.test/layout"},
  ];
  state.lessonResources[0].overview={
    summary:"Собери этапы и ответственных в одном документе.",
    diagram:{kind:"flow",nodes:["Задача","План","Срок"],caption:"Шаги планирования"},
    website:"https://example.org/plan"
  };
  state.lessonBlocks=state.lessonResources.map(({id:resourceId},i)=>({
    id:id(510+i),version:1,alternatives:[],body:{kind:"resource",resourceId,text:i?"Затем макет":"Сначала план"}
  }));
  await go(path(1));
  await page.getByRole("link",{name:"План",exact:true}).click();
  await page.waitForURL(u=>u.pathname==="/courses/resources/"+id(890));
  await page.reload();
  await page.getByRole("heading",{level:1,name:"План"}).waitFor();
  await page.getByText("Шаги планирования",{exact:true}).waitFor();
  assert.equal(await page.locator("figure li").count(),3);
  assert.equal(await page.getByRole("link",{name:/Сайт/}).getAttribute("href"),"https://example.org/plan");
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const forged=await page.request.get(page.url().replace(id(890),id(891)));
  assert.equal(forged.status(),404);
  assert.doesNotMatch(await forged.text(),/Сначала план|Затем макет|Настроить проект/);
  await page.getByRole("button",{name:"Скопировать для агента"}).click();
  await page.waitForFunction(()=>window.copied?.includes("Сначала план"));
  const task=await page.evaluate(()=>window.copied);
  assert.ok(task.includes(example) && !task.includes("Затем макет"));
  assert.ok(!task.includes("?token=") && task.includes("date +%Y/%m/%d"));
  assert.equal(await page.locator("[data-link]").count(),0);
  assert.match(task,/разрешение на чтение проекта/);
  assert.equal(await page.locator("[data-example]").textContent(),example);
  assert.match(await page.locator("main").innerText(),/Уточни цель/);
  await page.getByRole("button",{name:"Скопировать пример"}).click();
  await page.waitForFunction(text=>window.copied===text,example);
  const download=page.waitForEvent("download");
  await page.getByRole("button",{name:/Скачать/}).click();
  const exported=await (await download).createReadStream();
  let content="";
  exported.setEncoding("utf8");
  for await (const chunk of exported) content+=chunk;
  assert.ok(content.includes(example) && content.includes("Сначала план") && !content.includes("Затем макет"));
  assert.ok(!content.includes("?token=") && content.includes("date +%Y/%m/%d"));
  assert.ok(content.includes("https://example.org/plan") && content.includes("Шаги планирования"));
  await page.getByRole("link",{name:/Назад/}).click();
  await page.waitForURL(u=>u.pathname===path(1));
  const copyAll=page.getByRole("button",{name:"Всё для агента"});
  const check=page.waitForRequest(r=>r.headers()["x-resource-bundle"]==="1");
  await copyAll.click();
  await check;
  await page.waitForFunction(()=>window.copied?.includes("Затем макет"));
  const text=await page.evaluate(()=>window.copied);
  assert.ok(text.includes(example));
  assert.equal(text.split("разрешение на чтение проекта").length,2);
  assert.ok(!text.includes("?token=") && text.includes("date +%Y/%m/%d"));
  state.lessonResources[1].title="Правка после открытия";
  await page.evaluate(()=>window.copied=null);
  await copyAll.click();
  await page.getByText(/Не удалось подтвердить доступ и актуальность/).waitFor();
  assert.equal(await page.evaluate(()=>window.copied),null);
  assert.doesNotMatch(text,/Проверь запуск|помоги установить/);
  assert.match(text,/Уточни цель/);
  assert.match(text,/Сначала план[\s\S]*Итог[\s\S]*Затем макет[\s\S]*example.test\/layout/);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
});

test("lesson resources retain a replacement after clearing search and report catalogue outages",async t=>{
  const {state,go,page}=await openCourse(t,{author:true});
  page.setDefaultTimeout(3500);
  state.cards=["Первый","Второй"].map((title,i)=>{
    const draft={title,type:"Шаблон",description:"Задача",topics:["Дизайн"],example:"Образец"};
    return {id:id(890+i),draft,published:draft,version:2};
  });
  state.draft={id:id(401),title:"Практика",blocks:[{id:id(505),version:1,alternatives:[],body:{kind:"resource",text:"Начни здесь",resourceId:id(890)}}]};
  const path="/author/materials/"+state.draft.id;
  await go(path);
  await page.locator('[data-toggle="edit-'+id(505)+'"]').first().click();
  const form=page.locator('form.blockform[data-block="'+id(505)+'"]');
  await form.locator("[data-resource-search]").fill("Втор");
  await form.locator("[name=resourceId]").selectOption(id(891));
  await form.locator("[data-resource-search]").fill("");
  await Promise.all([page.waitForEvent("domcontentloaded"),page.locator("[data-save-draft]").first().click()]);
  assert.equal(state.draft.blocks[0].body.resourceId,id(891));
  state.catalogueDown=true;
  for(const url of [path,path+"?preview=1"]){
    assert.equal((await go(url)).status(),503);
    assert.match(await page.locator("body").innerText(),/загрузить инструменты/);
  }
});
test("author retains instructions while editing a template with an example",async t=>{
  const {state,page,web}=await open(t,{desktop:true});
  page.setDefaultTimeout(3500);
  const draft={title:"Схема",type:"Шаблон",description:"Задача",topics:["Дизайн"],url:"https://example.test/plan",instruction:"Сохрани",example:"  Пример\n"};
  state.resources=[{id:id(890),version:2,published:null,draft}];
  await page.goto(web.url+"/author/resources?id="+id(890));
  await page.getByText("Обзор и схема",{exact:true}).click();
  await page.getByLabel("Описание для страницы").fill("Краткий обзор");
  await page.getByLabel("Вид схемы").selectOption("hub");
  for (const [i,text] of ["Главная","Список","План"].entries())
    await page.getByLabel("Блок "+(i+1)).fill(text);
  await page.getByLabel("Подпись под схемой").fill("Страницы");
  await page.getByLabel("Открытый репозиторий").fill("https://example.org/demo");
  await page.getByLabel("Название",{exact:true}).fill("Другая схема");
  await Promise.all([page.waitForEvent("domcontentloaded"),page.getByRole("button",{name:"Сохранить черновик"}).click()]);
  assert.equal(state.resources[0].draft.instruction,draft.instruction);
  assert.equal(state.resources[0].draft.example,draft.example);
  assert.deepEqual(state.resources[0].draft.overview,{
    summary:"Краткий обзор",diagram:{kind:"hub",nodes:["Главная","Список","План"],caption:"Страницы"},
    repository:"https://example.org/demo"
  });
  await page.getByText("Обзор и схема",{exact:true}).click();
  assert.equal(await page.getByLabel("Блок 2").inputValue(),"Список");
  await page.getByLabel("Удалить обзор").check();
  await Promise.all([page.waitForEvent("domcontentloaded"),page.getByRole("button",{name:"Сохранить черновик"}).click()]);
  assert.equal(state.resourceCommand.clearOverview,true);
  assert.equal(state.resources[0].draft.overview,undefined);
});
test("author manages resources and explicitly publishes a saved version",async t=>{
 const {web,page}=await open(t,{desktop:true});
 page.setDefaultTimeout(2800);
 await page.goto(web.url+"/author/resources");
 await page.getByLabel("Название",{exact:true}).fill("Свет");
 await page.getByLabel("Ссылка",{exact:true}).fill("https://example.test/lamp");
 await page.getByLabel("Краткое описание").fill("Настроить свет.");
 await page.getByLabel("Дизайн",{exact:true}).check();
 await page.getByRole("button",{name:"Сохранить черновик"}).click();
 await page.getByRole("button",{name:"Опубликовать",exact:true}).click();
 await page.getByRole("button",{name:"Снять с публикации"}).click();
 await page.getByRole("button",{name:"Опубликовать",exact:true}).waitFor();
});
for (const width of [390, 1440]) test("a card of the CRM opens over its list and returns the focus at " + width, async (t) => {
  const { web, page } = await open(t, { desktop: true });
  page.setDefaultTimeout(4000);
  await page.setViewportSize({ width, height: 850 });
  await page.goto(web.url + "/author/bot/people?filter=account");
  // The menu of the window leads to every section of the bot.
  const menu = page.getByRole("navigation", { name: width < 1200 ? "Telegram-бот" : "Основная навигация" });
  for (const name of ["Сводка", "Воронки", "Подписчики", "Рассылки"])
    assert.ok(await menu.getByRole("link", { name }).isVisible(), name);
  assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0);
  await page.evaluate(() => (window.same = true));
  const person = page.locator("[data-person]").nth(3);
  const name = await person.innerText();
  // A hurried double click still opens one card and leaves one step in the history.
  await person.dblclick();
  const card = page.getByRole("dialog");
  await card.waitFor();
  assert.equal(await card.getByRole("heading", { level: 2 }).innerText(), name);
  assert.match(page.url(), /filter=account&person=/);
  // The keyboard stays inside the card.
  for (let step = 0; step < 6; step++) {
    assert.ok(await card.evaluate((el) => el.contains(document.activeElement)), "focus " + step);
    await page.keyboard.press("Tab");
  }
  await page.keyboard.press("Escape");
  await card.waitFor({ state: "detached" });
  await page.waitForURL((url) => !url.searchParams.has("person"));
  assert.ok(await person.evaluate((el) => el === document.activeElement));
  await page.goForward();
  await card.waitFor();
  await page.goBack();
  await card.waitFor({ state: "detached" });
  assert.ok(await page.evaluate(() => window.same), "the list was not loaded again");
  // An address sent from another place opens the card and closes to the same list.
  await page.goto(web.url + "/author/bot/people?filter=account&person=" + id(103));
  await card.getByRole("link", { name: "Закрыть карточку" }).click();
  await card.waitFor({ state: "detached" });
  assert.match(page.url(), /people\?filter=account$/);
  assert.ok(await page.evaluate(() => document.activeElement.matches("[data-person]")));
  // An anchor of the page is not a card: the focus stays. A payment leads both to its person and order.
  await page.goto(web.url + "/author/payments");
  await page.locator('a[href="#tariff"]').click();
  assert.ok(await page.evaluate(() => !document.activeElement.matches("[data-person]")));
  const order = page.getByRole("link", { name: "Клуб <на месяц>" }).first();
  const address = await order.getAttribute("href");
  await order.click();
  await page.waitForURL((url) => url.pathname === address);
});
