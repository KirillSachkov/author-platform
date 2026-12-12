import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";

await test("a club member can open first or explicitly buy lifetime access from the list, link and old order", async (t) => {
  const course = randomUUID(),
    id = randomUUID(),
    order = randomUUID();
  const sale = {
    id,
    title: "Ритм",
    amount: 15000,
    currency: "RUB",
    parts: [{ kind: "course", title: "Ритм", id: course, days: null }],
    methods: ["test"],
    openCourse: course,
    lifetimePurchase: true,
  };
  const web = await startWebFixture((req, res) =>
    json(
      res,
      200,
      req.url === "/api/v1/commerce/orders"
        ? [
            {
              ...sale,
              id: order,
              offer: id,
              state: "awaiting",
              paid: false,
              issued: false,
              payments: 0,
            },
          ]
        : { offers: [sale], methods: ["test"] },
    ),
  );
  t.after(web.close);
  for (const path of ["/offers", "/offers/" + id, "/orders/" + order]) {
    const response = await fetch(web.url + path, { redirect: "manual" });
    assert.equal(response.status, 200, path);
    const html = await response.text();
    assert.ok(
      html.includes('href="/courses/' + course + '?published=1"'),
      path,
    );
    assert.match(html, /Открыть курс[\s\S]*Купить навсегда/);
    if (path !== "/offers") {
      assert.match(html, /по клубу/);
      assert.match(html, /после окончания членства/);
      assert.ok(
        html.includes(
          path.startsWith("/orders")
            ? 'data-order="' + order + '"'
            : 'data-offer="' + id + '"',
        ),
      );
    }
  }
});
