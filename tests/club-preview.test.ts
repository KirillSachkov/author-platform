import assert from "node:assert/strict";
import test from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";

const terms = {
  edition: 3,
  acceptance: "separate",
  plans: [{ months: 1, recurring: true }],
  offer: "Учебная оферта",
  renewal: "Повторные платежи",
  seller: "Условный продавец",
  composition: "Лекции клуба",
  telegram: "Обсуждения в Telegram",
  limitations: "Без передачи доступа",
  refund: "Как вернуть деньги",
  support: "club@example.test",
};

await test("only the author sees the buyer's path while sales are closed, and it sends nothing to commerce", async (t) => {
  const calls: string[] = [];
  const web = await startWebFixture((req, res) => {
    calls.push(`${req.method} ${req.url}`);
    if (req.url === "/api/v1/author")
      return json(
        res,
        req.headers.cookie === "session=author" ? 200 : 403,
        req.headers.cookie === "session=author"
          ? {
              accountId: crypto.randomUUID(),
              email: "author@example.test",
              role: "author",
            }
          : { error: "forbidden" },
      );
    if (req.url === "/api/v1/commerce/club-terms/current")
      return json(res, 200, terms);
    return json(res, 404, {});
  });
  t.after(web.close);
  const page = (step: string, cookie?: string) =>
    fetch(`${web.url}/club/preview/${step}?price=700`, {
      headers: cookie ? { cookie } : {},
    });
  assert.equal((await page("order")).status, 404);
  assert.equal((await page("order", "session=reader")).status, 404);

  const expected = {
    order: [
      "Вступить в клуб",
      'name="clubAcceptance"',
      'name="consent"',
      "списывать 700",
      "каждый месяц",
      "/club/preview/paid?price=700",
    ],
    paid: ["Ты в клубе", "Доступ до", "Детали заказа"],
    subscription: ["Следующее списание 700", "/club/preview/stopped?price=700"],
    stopped: ["Отключено"],
  };
  for (const [step, parts] of Object.entries(expected)) {
    const reply = await page(step, "session=author");
    assert.equal(reply.status, 200, step);
    const html = (await reply.text()).replaceAll("&amp;", "&");
    for (const part of parts) assert.ok(html.includes(part), step + part);
    assert.ok(!html.includes("data-stop-renewal"), step);
  }
  assert.ok(
    calls.every(
      (call) =>
        call === "GET /api/v1/author" ||
        call === "GET /api/v1/commerce/club-terms/current",
    ),
    calls.join(),
  );
});
