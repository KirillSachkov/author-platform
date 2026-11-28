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
  const page = async (path: string) => {
    const response = await fetch(new URL(path, web.url), { headers: author });
    assert.equal(response.status, 200);
    return response.text();
  };
  const follow = (html: string, label: RegExp, scope = "main") => {
    const links =
      scope === "main"
        ? html.split("<main>")[1]?.split("</main>")[0]
        : html.split('<nav class="switcher"')[1]?.split("</nav>")[0];
    assert(links, "Missing navigation scope");
    const link = Array.from(
      links.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g),
    ).find(([element]) => label.test(element));
    assert(link?.[1], `Missing link ${label}`);
    return page(link[1].replaceAll("&amp;", "&"));
  };

  const variants = {
    dock: "Нижняя панель",
    tabs: "Верхние вкладки",
    context: "Переходы по ходу",
  };
  const layouts = Object.entries(variants);
  for (const [index, [variant, name]] of layouts.entries()) {
    const programme = await page(route + `?variant=${variant}`);
    assert.match(programme, /<h1>Надёжные фоновые задачи<\/h1>/);
    assert.match(programme, new RegExp(`<strong>${name}</strong>`));

    const lesson = await follow(programme, />Безопасный повтор</);
    assert.match(lesson, /<h1>Безопасный повтор<\/h1>/);
    assert.match(
      await follow(lesson, />Редактировать урок</),
      /Показать предпросмотр/,
    );

    const checkout = await follow(programme, />Купить курс/);
    assert.match(checkout, /Бессрочный/);
    const waiting = await follow(checkout, />Имитировать оплату</);
    assert.match(waiting, /Повторная оплата сейчас не нужна/);

    const bot = await follow(
      waiting,
      />Подтвердить оплату и открыть учебного бота</,
    );
    const telegram = await follow(bot, />Подтвердить и вернуться в браузер</);
    assert.match(telegram, /Telegram подтвердил запрос/);
    assert.match(
      await follow(telegram, />Продолжить урок</),
      /<h1>Безопасный повтор<\/h1>/,
    );

    const failure = await follow(waiting, />Показать отказ банка</);
    assert.match(failure, /role="alert"/);
    assert.match(
      await follow(failure, />Вернуться к оплате</),
      /<h1>Оплата курса<\/h1>/,
    );

    const switched = await follow(failure, /rel="next"/, "switcher");
    const next = layouts.at((index + 1) % layouts.length);
    assert(next);
    assert.match(switched, new RegExp(`<strong>${next[1]}</strong>`));
    assert.match(switched, /<h1>Оплата отклонена<\/h1>/);
  }
});
