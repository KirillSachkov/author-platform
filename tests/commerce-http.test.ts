import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { serveCommerce } from "../apps/web/commerce-page.js";
import { json, startWebFixture } from "./web-auth.fixture.js";

await test("the publication route forwards a full Unicode offer", async () => {
  const title = "界".repeat(200);
  const body = JSON.stringify({
    title,
    amount: 100,
    parts: Array.from({ length: 50 }, () => ({
      kind: "community",
      title,
      id: randomUUID(),
      days: null,
    })),
  });
  const upstream = createServer((req, res) => {
    req.pipe(res);
  });
  const web = createServer((req, res) => {
    serveCommerce(req, res).catch(() => res.destroy());
  });
  const previous = process.env.API_URL;
  try {
    const address = async (server: typeof web) => {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const addr = server.address();
      assert(addr && typeof addr === "object");
      return "http://127.0.0.1:" + addr.port;
    };
    process.env.API_URL = await address(upstream);
    const origin = await address(web);
    const response = await fetch(origin + "/api/v1/commerce/offers", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body,
    });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), body);
  } finally {
    if (previous === undefined) delete process.env.API_URL;
    else process.env.API_URL = previous;
    web.close();
    upstream.close();
  }
});

await test("an unpaid order opens a course already included in the buyer's club", async (t) => {
  const course = randomUUID();
  const order = randomUUID();
  const web = await startWebFixture((req, res) =>
    req.url === "/api/v1/commerce/orders"
      ? json(res, 200, [
          {
            id: order,
            title: "Курс",
            amount: 100,
            currency: "RUB",
            parts: [{ kind: "course", id: course, title: "Курс", days: null }],
            methods: [],
            openCourse: course,
            issued: false,
            paid: false,
            payments: 0,
            state: "awaiting",
          },
        ])
      : json(res, 200, { offers: [], methods: ["test"] }),
  );
  t.after(web.close);
  const html = await (await fetch(web.url + "/orders/" + order)).text();
  assert.ok(html.includes('href="/courses/' + course + '?published=1"'));
  assert.doesNotMatch(html, /data-order=/);
});

await test("checkout shows only methods available for that offer", async (t) => {
  const id = randomUUID();
  const web = await startWebFixture((_req, res) =>
    json(res, 200, {
      offers: [
        {
          id,
          title: "Курс",
          amount: 100,
          currency: "RUB",
          parts: [
            { kind: "course", id: randomUUID(), title: "Курс", days: null },
          ],
          methods: ["test"],
        },
      ],
      methods: ["tbank", "test"],
    }),
  );
  t.after(web.close);
  const html = await (await fetch(web.url + "/offers/" + id)).text();
  assert.match(html, /option value="test"/);
  assert.doesNotMatch(html, /option value="tbank"/);
});

await test("the club explains a renewal under reconciliation", async (t) => {
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/commerce/subscription")
      return json(res, 200, {
        id: randomUUID(),
        state: "active",
        reconciling: true,
        amount: 100,
        next_due: "2026-10-10T12:00:00.000Z",
      });
    if (req.url === "/api/v1/commerce/offers")
      return json(res, 200, { offers: [], methods: [] });
    return json(res, 401, {});
  });
  t.after(web.close);
  const html = await (await fetch(web.url + "/club")).text();
  assert.match(html, /Уточняем результат списания в банке/);
  assert.doesNotMatch(html, /Следующее списание/);
});
