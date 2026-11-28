import assert from "node:assert/strict";
import { test } from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";

const route = "/author/verification/mobile-prototype";
const author = { Cookie: "session=author" };
const api: Parameters<typeof startWebFixture>[0] = (req, res) => {
  assert.equal(req.url, "/api/v1/author");
  return req.headers.cookie === author.Cookie
    ? json(res, 200, {
        accountId: "fixture",
        email: "author@example.test",
        role: "author",
      })
    : json(res, 403, { error: "forbidden" });
};

await test("the verification registry links to a prototype available only to a local author", async (t) => {
  const local = await startWebFixture(api, { PLATFORM_VERIFICATION: "local" });
  t.after(local.close);
  const publicWeb = await startWebFixture(api);
  t.after(publicWeb.close);

  const page = await fetch(local.url + route, { headers: author });
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.match(await page.text(), /Мобильные прототипы/);

  const registry = await fetch(local.url + "/author/verification", {
    headers: author,
  });
  assert.equal(registry.status, 200);
  assert.match(await registry.text(), new RegExp('href="' + route + '"'));

  assert.equal((await fetch(local.url + route)).status, 401);
  assert.equal(
    (
      await fetch(local.url + route, {
        headers: { Cookie: "session=buyer" },
      })
    ).status,
    403,
  );
  assert.equal(
    (await fetch(publicWeb.url + route, { headers: author })).status,
    404,
  );
});

await test("each navigation variant can reach the same purchase and Telegram outcomes", async (t) => {
  const web = await startWebFixture(api, { PLATFORM_VERIFICATION: "local" });
  t.after(web.close);
  const page = async (variant: string, screen: string) => {
    const response = await fetch(
      web.url + route + `?variant=${variant}&screen=${screen}`,
      { headers: author },
    );
    assert.equal(response.status, 200);
    return response.text();
  };

  for (const variant of ["dock", "tabs", "context"]) {
    assert.match(await page(variant, "programme"), /Надёжные фоновые задачи/);
    assert.match(await page(variant, "lesson"), /Безопасный повтор/);
    assert.match(await page(variant, "edit"), /Показать предпросмотр/);
    assert.match(await page(variant, "checkout"), /Бессрочный/);
    const waiting = await page(variant, "pending");
    assert.match(waiting, /Повторная оплата сейчас не нужна/);
    assert.match(waiting, new RegExp(`variant=${variant}&amp;screen=bot`));
    const bot = await page(variant, "bot");
    assert.match(bot, /Подтвердить и вернуться в браузер/);
    assert.match(bot, new RegExp(`variant=${variant}&amp;screen=telegram`));
    assert.match(await page(variant, "telegram"), /Продолжить урок/);
    const failure = await page(variant, "error");
    assert.match(failure, /role="alert"/);
    assert.match(failure, /Вернуться к оплате/);
    assert.match(failure, /rel="next"/);
  }
});
