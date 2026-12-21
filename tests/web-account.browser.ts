import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import {
  accountFixture,
  json,
  readJson,
  startWebFixture,
} from "./web-auth.fixture.js";

const exec = promisify(execFile);

async function mobileBrowser(t: TestContext) {
  const { stdout } = await exec("agent-browser", [
    "session",
    "id",
    "--scope",
    "worktree",
    "--prefix",
    "author-platform",
  ]);
  const flags = ["--namespace", "kirill-agents", "--session", stdout.trim()];
  const browser = async (...args: string[]) => {
    const result = await exec("agent-browser", [...flags, ...args], {
      timeout: 15000,
    });
    return result.stdout.trim();
  };
  t.after(() => browser("close"));
  await browser("set", "device", "iPhone 12");
  return browser;
}

await test("a buyer changes email on mobile with codes for the current and new addresses", async (t) => {
  const account = {
    accountId: "fixture-buyer",
    email: "buyer@example.test",
    role: "buyer",
  };
  const email = "updated@example.test";
  const id = "11111111-1111-4111-8111-111111111111";
  const web = await startWebFixture(async (req, res) => {
    switch (req.url) {
      case "/api/v1/account":
        return json(res, 200, account);
      case "/api/v1/auth/telegram/link":
        return json(res, 200, { telegramId: null });
      case "/api/v1/account/contact/begin":
        assert.deepEqual(await readJson(req), {
          kind: "email",
          current: "email",
          email,
        });
        return json(res, 200, { id, state: "current" });
      case "/api/v1/account/contact/current": {
        const body = await readJson(req);
        if (JSON.stringify(body) === JSON.stringify({ id, code: "111111" })) {
          return json(res, 400, { error: "invalid_code" });
        }
        assert.deepEqual(body, { id, code: "012345" });
        return json(res, 200, { id, state: "next" });
      }
      case "/api/v1/account/contact/next":
        assert.deepEqual(await readJson(req), { id, code: "654321" });
        account.email = email;
        return json(res, 200, { id, state: "done" });
      default:
        return json(res, 404, { error: "not_found" });
    }
  });
  t.after(() => web.close());
  const browser = await mobileBrowser(t);
  const click = (name: string) =>
    browser("find", "role", "button", "click", "--name", name);
  const wait = (value: string) => browser("wait", "--text", value);

  await browser("open", `${web.url}/account`);
  await wait(account.email);
  await click("Изменить почту");
  await browser("fill", "#contact-email", email);
  await click("Продолжить");
  await wait("Введи код");
  assert.equal(
    await browser(
      "eval",
      "innerWidth < 450 && document.documentElement.scrollWidth === innerWidth",
    ),
    "true",
  );
  await browser("fill", "#contact-code", "111111");
  await click("Подтвердить");
  await wait("Код не подошёл");
  await browser("fill", "#contact-code", "012345");
  await click("Подтвердить");
  await wait(email);
  await browser("fill", "#contact-code", "654321");
  await click("Подтвердить");
  await wait("Почта изменена");
  await wait(email);
});

await test("Telegram replacement waits for the bot and recovers a lost confirmation on mobile", async (t) => {
  const id = "11111111-1111-4111-8111-111111111111";
  const previous = "1234567890";
  const replacement = "9876543210";
  let telegramId = previous;
  let approved = false;
  const web = await startWebFixture(async (req, res) => {
    switch (req.url) {
      case "/api/v1/account":
        return json(res, 200, {
          accountId: "fixture-buyer",
          email: "buyer@example.test",
          role: "buyer",
        });
      case "/api/v1/auth/telegram/link":
        return json(res, 200, { telegramId });
      case "/api/v1/account/contact/begin":
        assert.deepEqual(await readJson(req), {
          kind: "telegram",
          current: "email",
        });
        return json(res, 200, { id, state: "current" });
      case "/api/v1/account/contact/current":
        assert.deepEqual(await readJson(req), { id, code: "012345" });
        return json(res, 200, {
          id,
          state: "next",
          botUrl: "https://t.me/example_test_bot?start=synthetic",
          confirmationCode: "d7e8f900",
        });
      case "/api/v1/account/contact/next":
        assert.deepEqual(await readJson(req), { id });
        if (!approved) return json(res, 409, { error: "pending" });
        telegramId = replacement;
        return req.socket.destroy();
      case "/api/v1/account/contact/status":
        assert.deepEqual(await readJson(req), { id });
        assert.equal(telegramId, replacement);
        return json(res, 200, { id, state: "done" });
      default:
        return json(res, 404, { error: "not_found" });
    }
  });
  t.after(() => web.close());
  const browser = await mobileBrowser(t);
  const click = (name: string) =>
    browser("find", "role", "button", "click", "--name", name);
  const wait = (value: string) => browser("wait", "--text", value);
  await browser("open", `${web.url}/account`);
  await wait("Подключён");
  await click("Отвязать Telegram");
  await click("Подключить другой Telegram");
  await wait("закрытых чатов");
  await click("Продолжить");
  await wait("Введи код");
  await browser("fill", "#contact-code", "012345");
  await click("Подтвердить");
  await wait("d7e8f900");
  assert.match(await browser("snapshot", "-i"), /Открыть Telegram/);
  await click("Я подтвердил в Telegram");
  await wait("Подтверждение в Telegram пока не получено");
  assert.equal(telegramId, previous);
  approved = true;
  await click("Я подтвердил в Telegram");
  await wait("Не удалось получить результат");
  await click("Проверить состояние запроса");
  await wait("Telegram заменён");
  assert.equal(telegramId, replacement);
});

await test("Telegram replacement restores the bot link on mobile after losing the email confirmation reply", async (t) => {
  const id = "11111111-1111-4111-8111-111111111111";
  const previous = "1234567890";
  const replacement = "9876543210";
  const botUrl = "https://t.me/example_test_bot?start=synthetic";
  let telegramId = previous;
  let emailConfirmed = false;
  let approved = false;
  const web = await startWebFixture(async (req, res) => {
    switch (req.url) {
      case "/api/v1/account":
        return json(res, 200, {
          accountId: "fixture-buyer",
          email: "buyer@example.test",
          role: "buyer",
        });
      case "/api/v1/auth/telegram/link":
        return json(res, 200, { telegramId });
      case "/api/v1/account/contact/begin":
        assert.deepEqual(await readJson(req), {
          kind: "telegram",
          current: "email",
        });
        return json(res, 200, { id, state: "current" });
      case "/api/v1/account/contact/current":
        assert.deepEqual(await readJson(req), { id, code: "012345" });
        assert.equal(emailConfirmed, false);
        emailConfirmed = true;
        return req.socket.destroy();
      case "/api/v1/account/contact/status":
        assert.deepEqual(await readJson(req), { id });
        assert.equal(emailConfirmed, true);
        return json(res, 200, {
          id,
          state: "next",
          botUrl,
          confirmationCode: "d7e8f900",
        });
      case "/api/v1/account/contact/next":
        assert.deepEqual(await readJson(req), { id });
        assert.equal(approved, true);
        telegramId = replacement;
        return json(res, 200, { id, state: "done" });
      default:
        return json(res, 404, { error: "not_found" });
    }
  });
  t.after(() => web.close());
  const browser = await mobileBrowser(t);
  const click = (name: string) =>
    browser("find", "role", "button", "click", "--name", name);
  const wait = (value: string) => browser("wait", "--text", value);

  await browser("open", `${web.url}/account`);
  await wait("Подключён");
  await click("Отвязать Telegram");
  await click("Подключить другой Telegram");
  await click("Продолжить");
  await wait("Введи код");
  await browser("fill", "#contact-code", "012345");
  await click("Подтвердить");
  await wait("Не удалось получить результат");
  await click("Проверить состояние запроса");
  await wait("d7e8f900");
  assert.match(await browser("snapshot", "-i"), /Открыть Telegram/);
  assert.equal(await browser("get", "attr", "#contact-bot", "href"), botUrl);
  assert.equal(telegramId, previous);
  approved = true;
  await click("Я подтвердил в Telegram");
  await wait("Telegram заменён");
  assert.equal(telegramId, replacement);
});

for (const originalEmail of ["buyer@example.test", null]) {
  await test(
    originalEmail
      ? "old Telegram approval confirms the current contact when changing email"
      : "a Telegram buyer adds an email without a previous address",
    async (t) => {
      const id = "11111111-1111-4111-8111-111111111111";
      const account = {
        accountId: "fixture-buyer",
        email: originalEmail,
        role: "buyer",
      };
      const email = "updated@example.test";
      const web = await startWebFixture(async (req, res) => {
        switch (req.url) {
          case "/api/v1/account":
            return json(res, 200, account);
          case "/api/v1/auth/telegram/link":
            return json(res, 200, { telegramId: "1234567890" });
          case "/api/v1/account/contact/begin":
            assert.deepEqual(await readJson(req), {
              kind: "email",
              current: "telegram",
              email,
            });
            return json(res, 200, {
              id,
              state: "current",
              botUrl: "https://telegram.invalid/?start=existing",
              confirmationCode: "d7e8f900",
            });
          case "/api/v1/account/contact/current":
            assert.deepEqual(await readJson(req), { id });
            return json(res, 200, { id, state: "next" });
          case "/api/v1/account/contact/next":
            assert.deepEqual(await readJson(req), { id, code: "654321" });
            account.email = email;
            return json(res, 200, { id, state: "done" });
          default:
            return json(res, 404, { error: "not_found" });
        }
      });
      t.after(() => web.close());
      const browser = await mobileBrowser(t);
      const click = (name: string) =>
        browser("find", "role", "button", "click", "--name", name);
      const wait = (value: string) => browser("wait", "--text", value);

      await browser("open", `${web.url}/account`);
      await wait("Подключён");
      if (!originalEmail) {
        assert.equal(await browser("get", "count", "#unlink-telegram"), "0");
        assert.equal(await browser("get", "count", "#change-email"), "1");
      }
      await click(originalEmail ? "Изменить почту" : "Добавить почту");
      await browser("fill", "#contact-email", email);
      if (originalEmail) await browser("select", "#contact-method", "telegram");
      else assert.equal(await browser("get", "count", "#contact-method"), "0");
      await click("Продолжить");
      await wait("/start existing");
      await wait("привязанного аккаунта Telegram");
      await click("Я подтвердил в Telegram");
      await wait(email);
      await browser("fill", "#contact-code", "654321");
      await click("Подтвердить");
      await wait(originalEmail ? "Почта изменена" : "Почта добавлена");
      await wait(email);
    },
  );
}

await test("a buyer can cancel unlinking, then use an email code to unlink Telegram", async (t) => {
  const ids = [
    "11111111-1111-4111-8111-111111111111",
    "22222222-2222-4222-8222-222222222222",
  ];
  let attempts = 0;
  let linked = true;
  const web = await startWebFixture(async (req, res) => {
    switch (req.url) {
      case "/api/v1/account":
        return json(res, 200, {
          accountId: "fixture-buyer",
          email: "buyer@example.test",
          role: "buyer",
        });
      case "/api/v1/auth/telegram/link":
        return json(res, 200, { telegramId: linked ? "1234567890" : null });
      case "/api/v1/account/contact/begin":
        assert.deepEqual(await readJson(req), {
          kind: "unlink",
          current: "email",
        });
        return json(res, 200, { id: ids[attempts++], state: "current" });
      case "/api/v1/account/contact/cancel":
        assert.deepEqual(await readJson(req), { id: ids[0] });
        return json(res, 200, { id: ids[0], state: "cancelled" });
      case "/api/v1/account/contact/current":
        assert.deepEqual(await readJson(req), { id: ids[1], code: "012345" });
        linked = false;
        return json(res, 200, { id: ids[1], state: "done" });
      default:
        return json(res, 404, { error: "not_found" });
    }
  });
  t.after(() => web.close());
  const browser = await mobileBrowser(t);
  const click = (name: string) =>
    browser("find", "role", "button", "click", "--name", name);
  const wait = (value: string) => browser("wait", "--text", value);

  await browser("open", `${web.url}/account`);
  await wait("Подключён");
  await click("Отвязать Telegram");
  await wait("закрытых чатов");
  await click("Продолжить");
  await wait("Введи код");
  await click("Отменить");
  await wait("Запрос отменён");
  await wait("Подключён");
  await click("Отвязать Telegram");
  await click("Продолжить");
  await wait("Введи код");
  await browser("fill", "#contact-code", "012345");
  await click("Подтвердить");
  await wait("Telegram отвязан");
  await browser("wait", "#telegram-link");
  assert.doesNotMatch(await browser("snapshot", "-i"), /Отвязать Telegram/);
});

for (const preview of [true, false])
  await test(
    "a guest can sign in at the root on a phone, preview " + preview,
    async (t) => {
      const web = await startWebFixture(
        (req, res) => {
          if (req.url === "/api/v1/stand") {
            return json(res, 200, {
              version: 1,
              revision: "0".repeat(40),
              sample: "Пробный урок",
            });
          }
          return json(res, 401, { error: "unauthorized" });
        },
        { STAND_SERVER_PREVIEW: preview ? "1" : "0" },
      );
      t.after(() => web.close());
      const browser = await mobileBrowser(t);
      const centered = async (selector: string) => {
        await browser(
          "wait",
          "--fn",
          "document.querySelector('.view').getAnimations().length === 0",
        );
        const delta = await browser(
          "eval",
          `(() => {
        const rect = document.querySelector('${selector}').getBoundingClientRect();
        return Math.abs((rect.top + rect.bottom - innerHeight) / 2);
      })()`,
        );
        assert.ok(Number(delta) <= 2, `${selector} off center by ${delta}px`);
      };
      await browser("open", web.url);
      await browser("wait", "#telegram-login");
      if (preview) await centered("#entry-step .authw");
      assert.match(await browser("snapshot", "-i"), /Войти через Telegram/);
      await browser("click", "#email-login");
      await browser("wait", "#email");
      if (preview) await centered("#email-form");
      assert.equal(await browser("get", "url"), `${web.url}/`);
      const snapshot = await browser("snapshot", "-i");
      assert.match(snapshot, /Почта/);
      assert.match(snapshot, /Получить код/);
      const fits = await browser(
        "eval",
        "innerWidth < 450 && document.documentElement.scrollWidth === innerWidth",
      );
      assert.equal(fits, "true");
    },
  );

await test("the browser keeps the email form open when requesting a code returns 200 without confirmation", async (t) => {
  const web = await startWebFixture(accountFixture());
  t.after(() => web.close());
  const browser = await mobileBrowser(t);
  await browser("open", `${web.url}/account`);
  await browser("click", "#email-login");
  await browser("wait", "#email");
  await browser(
    "network",
    "route",
    `${web.url}/api/v1/auth/request-code`,
    "--body",
    "{}",
  );
  await browser("find", "label", "Почта", "fill", "buyer@example.test");
  await browser("find", "role", "button", "click", "--name", "Получить код");
  await browser(
    "wait",
    "--fn",
    "!document.querySelector('#email-form button').disabled",
  );

  const snapshot = await browser("snapshot");
  assert.match(snapshot, /Получить код/);
  assert.doesNotMatch(snapshot, /Введи код/);
  assert.match(snapshot, /Сервис временно недоступен/);
});

await test("a buyer can correct the address, resend after network failure and return to the same account", async (t) => {
  const web = await startWebFixture(accountFixture());
  t.after(() => web.close());
  const browser = await mobileBrowser(t);
  const click = (name: string) =>
    browser("find", "role", "button", "click", "--name", name);
  const fill = (label: string, value: string) =>
    browser("find", "label", label, "fill", value);
  const wait = (text: string) => browser("wait", "--text", text);

  await browser("open", `${web.url}/account`);
  await browser("click", "#email-login");
  await wait("Получить код");
  await fill("Почта", "typo@example.test");
  await click("Получить код");
  await wait("typo@example.test");
  await click("Изменить почту");
  await wait("Получить код");
  assert.equal(await browser("get", "value", "#email"), "typo@example.test");
  await fill("Почта", "buyer@example.test");
  await click("Получить код");
  await wait("Введи код");

  await browser("set", "offline", "on");
  // A minute later the code can be sent again.
  await browser("eval", "Date.now = ((now) => () => now() + 61000)(Date.now)");
  await browser("wait", "#resend[aria-disabled=false]");
  await click("Отправить ещё раз");
  await wait("Нет связи");
  await browser("set", "offline", "off");
  await click("Повторить");
  await wait("Новый код отправлен");
  await fill("Код из письма", "012345");
  await wait("Код не подошёл");
  await fill("Код из письма", "654321");
  await wait("Мои покупки");
  assert.doesNotMatch(await browser("snapshot", "-i"), /Раздел автора/);
  const cookieCheck = Buffer.from("document.cookie === ''").toString("base64");
  assert.equal(await browser("eval", "-b", cookieCheck), "true");

  await browser("reload");
  await wait("buyer@example.test");
  await browser("open", `${web.url}/author`);
  await wait("Доступ закрыт");
  await browser("open", `${web.url}/account`);
  await wait("Мои покупки");
  await click("Выйти");
  await wait("Получить код по почте");
  await browser("reload");
  await wait("Получить код по почте");
});

await test("an author can recover from a failed load and leave the author area after session revocation", async (t) => {
  const fixture = accountFixture();
  let releaseDelivery!: () => void;
  const delivery = new Promise<void>((resolve) => {
    releaseDelivery = resolve;
  });
  let loadingFailed = false;
  let revoked = false;
  const web = await startWebFixture(async (req, res) => {
    if (revoked) return json(res, 401, { error: "unauthorized" });
    if (req.url === "/api/v1/account" && !loadingFailed) {
      loadingFailed = true;
      return json(res, 503, { error: "unavailable" });
    }
    if (req.url === "/api/v1/auth/request-code") {
      await delivery;
    }
    return fixture(req, res);
  });
  t.after(() => web.close());
  const browser = await mobileBrowser(t);
  const click = (name: string) =>
    browser("find", "role", "button", "click", "--name", name);
  const fill = (label: string, value: string) =>
    browser("find", "label", label, "fill", value);
  const wait = (text: string) => browser("wait", "--text", text);

  await browser("open", `${web.url}/author`);
  await wait("Войди в кабинет");
  await browser("find", "role", "link", "click", "--name", "Личный кабинет");
  await wait("Не удалось загрузить страницу");
  await click("Попробовать снова");
  await browser("click", "#email-login");
  await wait("Получить код");

  await fill("Почта", "author@example.test");
  try {
    await click("Получить код");
    const pending = await browser("snapshot", "-i");
    assert.match(pending, /Получить код.*disabled/);
  } finally {
    releaseDelivery();
  }
  await wait("Введи код");
  await fill("Код из письма", "012345");
  await wait("Мои покупки");
  await browser("find", "role", "link", "click", "--name", "Раздел автора");
  await wait("Требует внимания");
  assert.equal(await browser("get", "url"), `${web.url}/author`);
  revoked = true;
  await browser("reload");
  await wait("Войди в кабинет");
});

await test("the original mobile tab returns to the lesson on bot approval without an email", async (t) => {
  const material = "44444444-4444-4444-8444-444444444444";
  const path = "/lessons/" + material;
  const anchor = "#video-55555555-5555-4555-8555-555555555555";
  const entry = "/account?returnTo=" + encodeURIComponent(path + anchor);
  const proof = {
    attemptId: "11111111-1111-4111-8111-111111111111",
    browserSecret: "A".repeat(43),
  };
  const telegramId = "1234567890";
  let state = "pending";
  let completed = false;
  const web = await startWebFixture(async (req, res) => {
    switch (req.url) {
      case "/api/v1" + path:
        return req.headers.cookie === "session=fixture"
          ? json(res, 200, {
              material: { id: material, title: "Траектория", blocks: [] },
              author: false,
              completed: false,
            })
          : json(res, 401, { error: "course_required" });
      case "/api/v1/account":
        return req.headers.cookie === "session=fixture"
          ? json(res, 200, {
              accountId: "fixture-buyer",
              email: "buyer@example.test",
              role: "buyer",
            })
          : json(res, 401, { error: "unauthorized" });
      case "/api/v1/auth/telegram/begin":
        assert.deepEqual(await readJson(req), {
          purpose: "login",
        });
        return json(res, 200, {
          ...proof,
          botUrl: "https://telegram.invalid/?start=synthetic",
          confirmationCode: "d7e8f900",
        });
      case "/api/v1/auth/telegram/link":
        return json(res, 200, { telegramId });
      case "/api/v1/auth/telegram/status":
        assert.deepEqual(await readJson(req), proof);
        return json(res, 200, {
          state,
          telegramId: state === "approved" ? telegramId : null,
        });
      case "/api/v1/auth/telegram/complete":
        assert.deepEqual(await readJson(req), proof);
        assert.equal(state, "approved");
        completed = true;
        return json(
          res,
          200,
          { ok: true },
          {
            "Set-Cookie": "session=fixture; Path=/; HttpOnly",
          },
        );
      default:
        return json(res, 404, { error: "not_found" });
    }
  });
  t.after(() => web.close());
  const browser = await mobileBrowser(t);
  const click = (name: string) =>
    browser("find", "role", "button", "click", "--name", name);

  await browser("open", web.url + path + anchor);
  assert.equal(
    await browser(
      "eval",
      "document.querySelector('.gcab')?.getAttribute('href')",
    ),
    JSON.stringify(entry),
  );
  await browser("click", "[data-learning-sign-in]");
  await browser("wait", "#telegram-login");
  await click("Войти через Telegram");
  await browser("wait", "--text", "/start synthetic");
  assert.match(await browser("snapshot"), /d7e8f900/);
  assert.doesNotMatch(await browser("snapshot", "-i"), /Подтвердить вход/);

  assert.equal(completed, false);
  assert.equal(await browser("get", "url"), web.url + entry);
  assert.equal(
    await browser(
      "eval",
      `Object.keys(localStorage).length === 0 &&
       Object.keys(sessionStorage).every(k => k === 'cabinet-places') &&
       !JSON.stringify(sessionStorage).includes('${proof.browserSecret}')`,
    ),
    "true",
  );
  assert.doesNotMatch(
    await browser("snapshot"),
    new RegExp(proof.browserSecret),
  );
  state = "approved";
  await browser("wait", "--text", "Траектория");
  assert.equal(await browser("get", "url"), web.url + path + anchor);
  assert.equal(completed, true);
});

for (const preview of [true, false])
  await test(
    "a signed-in buyer can cancel linking and then explicitly confirm a different attempt, preview " +
      preview,
    async (t) => {
      const telegramId = "9876543210";
      const ids = [
        "11111111-1111-4111-8111-111111111111",
        "22222222-2222-4222-8222-222222222222",
        "33333333-3333-4333-8333-333333333333",
      ];
      const browserSecret = "B".repeat(43);
      let attempt = 0;
      let cancelled: unknown;
      let linked = false;
      let interrupted = false;
      let linkLookupFailed = false;
      const web = await startWebFixture(
        async (req, res) => {
          const proof = { attemptId: ids[attempt - 1], browserSecret };
          switch (req.url) {
            case "/api/v1/account":
              return json(res, 200, {
                accountId: "fixture-buyer",
                email: "buyer@example.test",
                role: "buyer",
              });
            case "/api/v1/auth/telegram/link":
              if (!linkLookupFailed) {
                linkLookupFailed = true;
                return json(res, 503, { error: "unavailable" });
              }
              return json(res, 200, { telegramId: linked ? telegramId : null });
            case "/api/v1/auth/telegram/begin":
              assert.deepEqual(await readJson(req), { purpose: "link" });
              return json(res, 200, {
                attemptId: ids[attempt++],
                browserSecret,
                botUrl: "https://t.me/example_test_bot?start=synthetic",
                confirmationCode: "d7e8f900",
              });
            case "/api/v1/auth/telegram/status":
              assert.deepEqual(await readJson(req), proof);
              if (attempt === 3 && !interrupted) {
                interrupted = true;
                return json(res, 503, { error: "unavailable" });
              }
              return json(
                res,
                200,
                attempt < 3
                  ? { state: "pending", telegramId: null }
                  : { state: "approved", telegramId },
              );
            case "/api/v1/auth/telegram/cancel":
              cancelled = await readJson(req);
              assert.deepEqual(cancelled, proof);
              if (attempt === 2) return json(res, 409, { error: "expired" });
              return json(res, 200, { ok: true });
            case "/api/v1/auth/telegram/complete":
              assert.deepEqual(await readJson(req), proof);
              assert.equal(attempt, 3);
              linked = true;
              return json(res, 200, { ok: true });
            default:
              return json(res, 404, { error: "not_found" });
          }
        },
        { STAND_SERVER_PREVIEW: preview ? "1" : "0" },
      );
      t.after(() => web.close());
      const browser = await mobileBrowser(t);
      const click = (name: string) =>
        browser("find", "role", "button", "click", "--name", name);

      await browser("open", `${web.url}/account`);
      await browser("wait", "--text", "Мои покупки");
      await browser("wait", "--text", "Не удалось проверить");
      assert.match(await browser("snapshot", "-i"), /Выйти/);
      await click("Проверить привязку Telegram ещё раз");
      await browser("wait", "#telegram-link");
      await click("Подключить Telegram");
      await browser("wait", "--text", "Открыть Telegram");
      await click("Отменить");
      await browser("wait", "--text", "Запрос отменён");
      assert.deepEqual(cancelled, { attemptId: ids[0], browserSecret });
      await browser("wait", "#telegram-link");
      await click("Подключить Telegram");
      await browser("wait", "--text", "Открыть Telegram");
      await click("Отменить");
      await browser("wait", "--text", "Запрос устарел");
      await click("Начать заново");
      await browser("wait", "#telegram-complete");
      assert.doesNotMatch(await browser("snapshot"), /Нет связи/);
      if (preview)
        assert.doesNotMatch(await browser("snapshot"), /Мои покупки/);
      await browser("wait", "--text", telegramId);
      assert.equal(interrupted, true);
      assert.equal(linked, false);
      await click("Подтвердить привязку");
      await browser("wait", "--text", "Подключён");
      await browser("reload");
      await browser("wait", "--text", "Подключён");
      assert.doesNotMatch(
        await browser("snapshot", "-i"),
        /Подключить Telegram/,
      );
    },
  );

await test("two verified buyers see the merge result on mobile before a separate confirmation", async (t) => {
  const id = "11111111-1111-4111-8111-111111111111";
  const confirmation = "22222222-2222-4222-8222-222222222222";
  const email = "other@example.test";
  const preview = {
    email,
    telegramId: "7212345678",
    purchases: 2,
    payments: 3,
    rights: 4,
    lessons: 5,
    bookmarks: 6,
    renewals: 1,
  };
  let merges = 0;
  let cancelled = 0;
  const web = await startWebFixture(async (req, res) => {
    switch (req.url) {
      case "/api/v1/account":
        return json(res, 200, {
          accountId: "fixture-telegram",
          role: "buyer",
          email: null,
        });
      case "/api/v1/auth/telegram/link":
        return json(res, 200, { telegramId: preview.telegramId });
      case "/api/v1/account/contact/begin":
        return json(res, 200, {
          id,
          state: "current",
          botUrl: "https://telegram.invalid/?start=fresh",
          confirmationCode: "1100abcd",
        });
      case "/api/v1/account/contact/current":
        return json(res, 200, { id, state: "next" });
      case "/api/v1/account/contact/next":
        assert.deepEqual(await readJson(req), { id, code: "123456" });
        return json(res, 200, { id, state: "review", confirmation, preview });
      case "/api/v1/account/contact/cancel":
        assert.deepEqual(await readJson(req), { id });
        cancelled++;
        return json(res, 200, { id, state: "cancelled" });
      case "/api/v1/account/contact/merge":
        assert.deepEqual(await readJson(req), {
          id,
          confirmation,
          agree: true,
        });
        merges++;
        return json(res, 200, { id, state: "merged" });
      default:
        return json(res, 404, { error: "not_found" });
    }
  });
  t.after(web.close);
  const browser = await mobileBrowser(t);
  const click = (name: string) =>
    browser("find", "role", "button", "click", "--name", name);
  const wait = (text: string) => browser("wait", "--text", text);
  for (const cancel of [true, false]) {
    await browser("open", web.url + "/account");
    await click("Добавить почту");
    await browser("fill", "#contact-email", email);
    await click("Продолжить");
    await wait("/start fresh");
    await click("Я подтвердил в Telegram");
    await wait(email);
    await browser("fill", "#contact-code", "123456");
    await click("Подтвердить");
    await wait("Объединить кабинеты");
    assert.equal(
      await browser(
        "eval",
        "document.documentElement.scrollWidth <= window.innerWidth",
      ),
      "true",
    );
    const result = (await browser("get", "text", "#contact-review")).replace(
      /\s+/g,
      " ",
    );
    for (const text of [
      email,
      preview.telegramId,
      "Покупок 2",
      "Платежей 3",
      "Прав доступа 4",
      "Пройдено уроков 5",
      "Закладок 6",
      "Автопродлений 1",
      "войти заново",
    ])
      assert.ok(result.includes(text), text + " in " + result);
    assert.equal(merges, 0);
    if (cancel) {
      await click("Оставить отдельно");
      await wait("Запрос отменён");
      assert.equal(cancelled, 1);
    } else {
      await click("Объединить кабинеты");
      await wait("Кабинеты объединены");
      await wait("Войти заново");
      assert.equal(merges, 1);
    }
  }
});

await test("a visible delivery reports opening and copies only the released Markdown", async (t) => {
  const id = crypto.randomUUID(),
    token = crypto.randomUUID(),
    path = "/lessons/" + id;
  let opens = 0;
  const web = await startWebFixture((req, res) => {
    if (req.headers.cookie !== "publication_delivery=" + token)
      return json(res, 403, {});
    if (req.url === "/api/v1" + path + "/opened" && req.method === "POST") {
      opens++;
      return json(res, 200, {});
    }
    if (req.url !== "/api/v1" + path) return json(res, 404, {});
    return json(res, 200, {
      material: {
        id,
        title: "Рецепт",
        blocks: [
          {
            id: crypto.randomUUID(),
            version: 1,
            alternatives: [],
            body: {
              kind: "text",
              style: "markdown",
              text: "## Тест\n\n[Файл](https://example.test/data?X-Amz-Signature=secret)",
            },
          },
        ],
      },
    });
  });
  t.after(web.close);
  const browser = await mobileBrowser(t);
  for (const width of ["390", "1440"]) {
    await browser("set", "viewport", width, "850");
    await browser("open", web.url + path + "?delivery=" + token);
    await browser("wait", "#copy");
    await browser(
      "eval",
      'Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async text=>{window.copied=text}}});true',
    );
    await browser("click", "#copy");
    await browser("wait", "--text", "Скопировано");
    assert.equal(
      await browser(
        "eval",
        'window.copied.startsWith("# Рецепт\\n\\n## Тест")&&!window.copied.includes("secret")',
      ),
      "true",
    );
    await browser(
      "eval",
      "navigator.clipboard.writeText=async()=>{throw Error()};true",
    );
    await browser("click", "#copy");
    await browser("wait", "textarea");
    assert.equal(
      await browser(
        "eval",
        'document.querySelector("textarea").selectionEnd===window.copied.length',
      ),
      "true",
    );
  }
  assert.equal(opens, 2);
});
