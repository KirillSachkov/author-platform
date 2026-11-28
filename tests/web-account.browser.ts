import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { accountFixture, json, startWebFixture } from "./web-auth.fixture.js";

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

await test("a guest can open the account from home on a phone", async (t) => {
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/stand") {
      return json(res, 200, {
        version: 1,
        revision: "0".repeat(40),
        sample: "Пробный урок",
      });
    }
    return json(res, 401, { error: "unauthorized" });
  });
  t.after(() => web.close());
  const browser = await mobileBrowser(t);
  await browser("open", web.url);
  await browser("find", "role", "link", "click", "--name", "Личный кабинет");
  await browser("wait", "--text", "Вход по почте");
  assert.equal(await browser("get", "url"), `${web.url}/account`);
  const snapshot = await browser("snapshot", "-i");
  assert.match(snapshot, /Адрес почты/);
  assert.match(snapshot, /Получить код/);
  const fits = await browser(
    "eval",
    "innerWidth < 450 && document.documentElement.scrollWidth === innerWidth",
  );
  assert.equal(fits, "true");
});

await test("the browser keeps the email form open when requesting a code returns 200 without confirmation", async (t) => {
  const web = await startWebFixture(accountFixture());
  t.after(() => web.close());
  const browser = await mobileBrowser(t);
  await browser("open", `${web.url}/account`);
  await browser("wait", "--text", "Вход по почте");
  await browser(
    "network",
    "route",
    `${web.url}/api/v1/auth/request-code`,
    "--body",
    "{}",
  );
  await browser("find", "label", "Адрес почты", "fill", "buyer@example.test");
  await browser("find", "role", "button", "click", "--name", "Получить код");
  await browser(
    "wait",
    "--fn",
    "!document.querySelector('#email-form button').disabled",
  );

  const snapshot = await browser("snapshot");
  assert.match(snapshot, /Вход по почте/);
  assert.doesNotMatch(snapshot, /Введи код из письма/);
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
  await wait("Вход по почте");
  await fill("Адрес почты", "typo@example.test");
  await click("Получить код");
  await wait("Код отправлен на typo@example.test");
  await click("Изменить адрес");
  await wait("Вход по почте");
  assert.equal(await browser("get", "value", "#email"), "typo@example.test");
  await fill("Адрес почты", "buyer@example.test");
  await click("Получить код");
  await wait("Код отправлен на buyer@example.test");

  await browser("set", "offline", "on");
  await click("Отправить код ещё раз");
  await wait("Проверь подключение к интернету");
  await browser("set", "offline", "off");
  await click("Отправить код ещё раз");
  await wait("Отправили новый код");
  await fill("Код из письма", "012345");
  await click("Войти");
  await wait("Код неверный или больше не действует");
  await fill("Код из письма", "654321");
  await click("Войти");
  await wait("Ты вошёл в кабинет");
  await wait("Покупатель");
  assert.doesNotMatch(await browser("snapshot", "-i"), /Раздел автора/);
  const cookieCheck = Buffer.from("document.cookie === ''").toString("base64");
  assert.equal(await browser("eval", "-b", cookieCheck), "true");

  await browser("reload");
  await wait("buyer@example.test");
  await browser("open", `${web.url}/author`);
  await wait("Доступ закрыт");
  await browser("open", `${web.url}/account`);
  await wait("Ты вошёл в кабинет");
  await click("Выйти");
  await wait("Вход по почте");
  await browser("reload");
  await wait("Вход по почте");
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
  await wait("Вход по почте");

  await fill("Адрес почты", "author@example.test");
  try {
    await click("Получить код");
    await wait("Отправляем код");
    const pending = await browser("snapshot", "-i");
    assert.match(pending, /Получить код.*disabled/);
  } finally {
    releaseDelivery();
  }
  await wait("Код отправлен на author@example.test");
  await fill("Код из письма", "012345");
  await click("Войти");
  await wait("Ты вошёл в кабинет");
  await browser("find", "role", "link", "click", "--name", "Раздел автора");
  await wait("Доступ автора подтверждён");
  await wait("author@example.test");
  assert.equal(await browser("get", "url"), `${web.url}/author`);
  revoked = true;
  await click("Выйти");
  await wait("Войди в кабинет");
  await browser("reload");
  await wait("Войди в кабинет");
});
