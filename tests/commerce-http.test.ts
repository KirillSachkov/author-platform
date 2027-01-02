import assert from "node:assert/strict";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { serveCommerce } from "../apps/web/commerce-page.js";
import { connectTelegramRoute } from "../packages/contracts/telegram.js";
import {
  asBuyer,
  json,
  startBuyerFixture,
  startWebFixture,
} from "./web-auth.fixture.js";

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
    req.url === "/api/v1/commerce/orders?enrollment=1"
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
  const web = await startBuyerFixture((_req, res) =>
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
  const html = await (await fetch(web.url + "/offers/" + id, asBuyer)).text();
  assert.match(html, /name="method" value="test"/);
  assert.doesNotMatch(html, /value="tbank"/);
});

await test("an old offer with no payment methods still lets a guest sign in to check access", async (t) => {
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
          methods: [],
        },
      ],
      methods: [],
    }),
  );
  t.after(web.close);
  const html = await (await fetch(web.url + "/offers/" + id)).text();
  assert.match(html, /data-telegram-login/);
  assert.doesNotMatch(html, /Оплатить \d/);
});

await test("an issued historical course reports missing acceptance evidence", async (t) => {
  const id = randomUUID();
  const web = await startWebFixture((_req, res) =>
    json(res, 200, [
      {
        id,
        title: "Тестовый курс",
        amount: 100,
        currency: "RUB",
        parts: [
          { kind: "course", id: randomUUID(), title: "Курс", days: null },
        ],
        methods: [],
        issued: true,
        paid: true,
        payments: 1,
        state: "issued",
      },
    ]),
  );
  t.after(web.close);
  const html = await (await fetch(web.url + "/orders/" + id)).text();
  assert.match(html, /Сведения о принятии оферты не сохранены/);
  assert.doesNotMatch(html, /name="purchaseAcceptance"/);
});

await test("the club explains a renewal under reconciliation", async (t) => {
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/commerce/subscription?paid=1&resume=1")
      return json(res, 200, {
        id: randomUUID(),
        state: "active",
        reconciling: true,
        amount: 100,
        next_due: "2026-10-10T12:00:00.000Z",
      });
    if (req.url === "/api/v1/commerce/offers?enrollment=1")
      return json(res, 200, { offers: [], methods: [] });
    return json(res, 401, {});
  });
  t.after(web.close);
  const html = await (await fetch(web.url + "/club")).text();
  assert.match(html, /Уточняем результат списания в банке/);
  assert.doesNotMatch(html, /спишем/);
});

await test("payment return opens one issued course and keeps its order in purchase history", async (t) => {
  const id = randomUUID();
  const course = randomUUID();
  const group = randomUUID();
  const parts = [
    { kind: "course", id: course, title: "Свет", days: null },
    { kind: "community", id: group, title: "Практика", days: null },
  ];
  let state = "unknown";
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/commerce/orders?enrollment=1")
      return json(res, 200, [
        {
          id,
          title: "Практикум",
          amount: 120000,
          currency: "RUB",
          parts,
          methods: ["test"],
          paid: ["paid", "issued", "refunded"].includes(state),
          issued: state === "issued",
          payments: state === "issued" ? 1 : 0,
          state,
        },
      ]);
    return json(res, 200, { offers: [], methods: ["test"] });
  });
  t.after(web.close);
  const history = web.url + "/orders/" + id;
  const returned = history + "?return=payment";
  const programme = "/courses/" + course + "?published=1";
  const load = () => fetch(returned, { redirect: "manual" });
  const unknown = await load();
  assert.equal(unknown.status, 200);
  const checking = await unknown.text();
  assert.match(checking, /Проверяем оплату/);
  assert.match(checking, /Проверить статус/);
  assert.doesNotMatch(checking, /data-order=/);
  state = "failed";
  const failed = await load();
  assert.equal(failed.status, 200);
  assert.match(await failed.text(), /Попробовать ещё раз/);
  state = "paid";
  const preparing = await load();
  assert.equal(preparing.status, 200);
  assert.match(await preparing.text(), /Открываем доступ/);
  state = "issued";
  const issued = await load();
  assert.equal(issued.status, 303);
  assert.equal(issued.headers.get("location"), programme);
  const details = await fetch(history, { redirect: "manual" });
  assert.equal(details.status, 200);
  const html = await details.text();
  assert.ok(html.includes(programme));
  assert.ok(html.includes("/communities/" + group));
  parts.push({ kind: "course", id: randomUUID(), title: "Цвет", days: null });
  const bundle = await load();
  assert.equal(bundle.status, 200);
  assert.match(await bundle.text(), /Курсы твои/);
  // Before the payment the courses are named, and their pages are still closed.
  state = "failed";
  const unpaid = await (await load()).text();
  assert.match(unpaid, /rtitle">Свет<[\s\S]*rtitle">Цвет</);
  assert.doesNotMatch(unpaid, /href="\/courses\/[0-9a-f-]{36}/);
  state = "refunded";
  const returnedMoney = await load();
  assert.equal(returnedMoney.status, 200);
  // What was bought is still named, and nothing leads to a closed door.
  const closed = await returnedMoney.text();
  assert.match(closed, /rtitle">Свет<[\s\S]*rtitle">Цвет</);
  assert.doesNotMatch(closed, /href="\/(?:courses|communities)\/[0-9a-f-]{36}/);
});

await test("historical orders and saved community links open the same target", async (t) => {
  const id = randomUUID();
  const group = "abc123de-3456-4567-89ab-cdef12345678";
  const old = group.toUpperCase();
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/commerce/orders?enrollment=1")
      return json(res, 200, [
        {
          id,
          title: "Клуб рисунка",
          amount: 100,
          currency: "RUB",
          parts: [{ kind: "community", id: old, title: "Группа", days: null }],
          methods: [],
          paid: true,
          issued: true,
          payments: 1,
          state: "issued",
        },
      ]);
    if (req.headers.cookie && req.url === "/api/v1/courses/cabinet")
      return json(res, 200, {
        email: null,
        author: false,
        club: { expires: null, previous: null },
        mine: 0,
        lives: false,
        navigator: false,
        courses: [],
      });
    return json(res, 401, {});
  });
  t.after(web.close);
  const html = await (await fetch(web.url + "/orders/" + id)).text();
  assert.ok(html.includes('href="/communities/' + group + '"'));
  for (const uuid of [group, old]) {
    const response = await fetch(web.url + "/communities/" + uuid, {
      headers: { cookie: "session=reader" },
    });
    assert.equal(response.status, 200);
    const page = await response.text();
    assert.ok(page.includes('data-community="target-' + group + '"'));
    assert.ok(page.includes('src="/community.js'));
  }
  // A letter leads here too, and the reader may be signed out.
  const guest = await fetch(web.url + "/communities/" + group);
  assert.equal(guest.status, 401);
  assert.ok(
    (await guest.text()).includes(
      'href="/account?returnTo=%2Fcommunities%2F' + group + '"',
    ),
  );
  const entry = await fetch(
    web.url +
      "/account?returnTo=" +
      encodeURIComponent("/communities/" + group),
  );
  assert.ok((await entry.text()).includes('href="/communities/' + group + '"'));
  assert.equal(
    (await fetch(web.url + "/communities/" + "-".repeat(36))).status,
    404,
  );
});

await test("a bank return without a session offers sign-in for the same order", async (t) => {
  const id = randomUUID();
  const web = await startWebFixture((_req, res) => json(res, 401, {}));
  t.after(web.close);
  const path = "/orders/" + id + "?return=payment";
  const response = await fetch(web.url + path);
  assert.equal(response.status, 401);
  assert.ok(
    (await response.text()).includes(
      "/account?returnTo=" + encodeURIComponent(path),
    ),
  );
});

await test("course onboarding offers Telegram connection and support in the applicable states", async (t) => {
  const course = randomUUID();
  const target = randomUUID();
  let linked = false;
  const web = await startWebFixture(
    (_req, res) =>
      json(res, 200, {
        linked,
        introduction: null,
        rows: [
          {
            id: target,
            title: "Практикум",
            kind: "group",
            state: linked ? "restricted" : "preparing",
          },
        ],
      }),
    { BUYER_SUPPORT_URL: "https://example.test/help" },
  );
  t.after(web.close);
  const steps = web.url + "/api/v1/community/" + course + "/steps";
  const unlinked = await (await fetch(steps)).text();
  assert.match(unlinked, /Подключить Telegram/);
  assert.doesNotMatch(unlinked, /data-invite/);
  linked = true;
  const restricted = await (await fetch(steps)).text();
  assert.match(restricted, /Подключён/);
  assert.match(restricted, /href="https:\/\/example\.test\/help"/);
});

await test("the payment status endpoint sends only the current authenticated order status", async (t) => {
  const id = randomUUID();
  const path = "/api/v1/commerce/orders/" + id + "/status";
  const web = await startWebFixture((req, res) => {
    assert.equal(req.url, path);
    if (!req.headers.cookie) return json(res, 401, {});
    if (req.headers.cookie !== "session=buyer") return json(res, 404, {});
    return json(res, 200, { state: "paid" });
  });
  t.after(web.close);
  const get = (cookie?: string) =>
    fetch(web.url + path, cookie ? { headers: { cookie } } : {});
  assert.equal((await get()).status, 401);
  assert.equal((await get("session=other")).status, 404);
  const result = await get("session=buyer");
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { state: "paid" });
});

await test("guest club checkout directs to the current edition without accepting a different product by payment", async (t) => {
  const id = randomUUID();
  const api = (_req: IncomingMessage, res: ServerResponse) =>
    json(res, 200, {
      offers: [
        {
          id,
          title: "Курс",
          amount: 100,
          currency: "RUB",
          parts: [
            {
              kind: "club",
              id: "00000000-0000-4000-8000-000000000040",
              title: "Клуб",
              days: null,
              months: 6,
            },
          ],
          methods: ["test"],
        },
      ],
      methods: ["test"],
    });
  for (const configured of [
    "https://example.test/terms",
    "",
    "javascript:alert(1)",
  ]) {
    const web = await startWebFixture(api, {
      BUYER_OFFER_TERMS_URL: configured,
    });
    t.after(web.close);
    const html = await (await fetch(web.url + "/offers/" + id)).text();

    assert.ok(html.includes('href="/club-terms"'));
    assert.ok(!html.includes('href="https://example.test/terms"'));
    assert.doesNotMatch(html, /Оплачивая|javascript:alert/);
  }
});

await test("Home reminds only about a recent purchase without a result", async () => {
  const { homePurchases } = await import("../apps/web/orders.js");
  const paymentStrip = (
    orders: Parameters<typeof homePurchases>[0],
    at: number,
  ) => homePurchases(orders, at).payment;
  const now = Date.parse("2026-12-01T12:00:00Z");
  const order = {
    id: randomUUID(),
    offer: randomUUID(),
    title: "Свет",
    amount: 100,
    currency: "RUB" as const,
    parts: [],
    methods: [],
    paid: false,
    issued: false,
    payments: 0,
    state: "awaiting" as const,
    placed: "2026-12-01T11:00:00.000Z",
  };
  // Nobody is working on a payment left at the bank, so nothing turns.
  const left = paymentStrip([{ ...order, formOpen: "tbank" }], now);
  assert.match(left, /Оплата не завершена/);
  assert.doesNotMatch(left, /pspin|return=payment/);
  assert.match(paymentStrip([order], now), /Заказ не оплачен/);
  assert.match(
    paymentStrip([{ ...order, state: "failed", expired: true }], now),
    /Время на оплату вышло/,
  );
  assert.match(
    paymentStrip([{ ...order, state: "failed" }], now),
    /pstrip bad.*Оплата не прошла/,
  );
  assert.equal(
    paymentStrip([{ ...order, placed: "2026-11-01T11:00:00.000Z" }], now),
    "",
  );
  const paid = {
    ...order,
    id: randomUUID(),
    paid: true,
    issued: true,
    state: "issued" as const,
    paidAt: "2026-12-01T11:30:00.000Z",
  };
  assert.equal(paymentStrip([paid, order], now), "");
  assert.equal(paymentStrip(null, now), "");
});

await test("only a club order on its way takes the place of the club on Home", async () => {
  const { homePurchases } = await import("../apps/web/orders.js");
  const order = {
    id: randomUUID(),
    offer: randomUUID(),
    title: "Свет",
    amount: 100,
    currency: "RUB" as const,
    parts: [],
    methods: [],
    paid: false,
    issued: false,
    payments: 0,
    state: "awaiting" as const,
    formOpen: "tbank" as const,
  };
  const club = {
    ...order,
    parts: [
      {
        kind: "club" as const,
        id: "00000000-0000-4000-8000-000000000040" as const,
        title: "Клуб",
        days: null,
        months: 1 as const,
        recurring: false,
      },
    ],
  };
  assert.equal(homePurchases([club]).clubOrder, true);
  assert.equal(homePurchases([order]).clubOrder, false);
  const declined = {
    ...club,
    state: "failed" as const,
    placed: new Date().toISOString(),
  };
  assert.match(homePurchases([declined]).payment, /Оплата не прошла/);
  assert.equal(homePurchases([declined]).clubOrder, false);
  const closed = {
    ...declined,
    formOpen: undefined,
    formEnd: "closed" as const,
  };
  assert.match(homePurchases([closed]).payment, /Заказ не оплачен/);
  assert.equal(homePurchases([closed]).clubOrder, true);
  assert.equal(homePurchases([club]).purchased, false);
  assert.equal(homePurchases([{ ...order, paid: true }]).purchased, true);
  assert.equal(homePurchases(null).clubOrder, false);
});

await test("a buyer with only the course can open it and ask about the group from either link", async (t) => {
  const id = randomUUID();
  const course = randomUUID();
  const item = {
    id,
    title: "Курс с группой",
    amount: 100,
    currency: "RUB",
    methods: ["test"],
    parts: [
      { kind: "course", id: course, title: "Свет", days: null },
      { kind: "community", id: randomUUID(), title: "Группа", days: 30 },
    ],
    openCourse: course,
    groupSupport: true,
  };
  const web = await startWebFixture(
    (req, res) =>
      json(
        res,
        200,
        req.url?.endsWith("/orders?enrollment=1")
          ? [
              {
                ...item,
                issued: false,
                paid: false,
                payments: 0,
                state: "awaiting",
              },
            ]
          : { offers: [item], methods: ["test"] },
      ),
    { BUYER_SUPPORT_URL: "https://support.example.test/personal" },
  );
  t.after(web.close);
  for (const prefix of ["/offers/", "/orders/"]) {
    const response = await fetch(web.url + prefix + id, { redirect: "manual" });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /Курс уже твой/);
    assert.ok(html.includes('href="/courses/' + course + '?published=1"'));
    assert.match(html, /href="https:\/\/support.example.test\/personal"/);
    assert.doesNotMatch(html, /data-(order|offer)=/);
  }
});

await test("six month checkout distinguishes initial payment, next amount and cadence", async (t) => {
  const id = randomUUID();
  const web = await startWebFixture((_req, res) =>
    json(res, 200, {
      offers: [
        {
          id,
          title: "Полгода",
          amount: 47000,
          currency: "RUB",
          parts: [
            {
              kind: "club",
              id: "00000000-0000-4000-8000-000000000040",
              title: "Клуб",
              days: null,
              months: 6,
              recurring: true,
              discount: { regularAmount: 65000, periods: 1 },
            },
          ],
          nextDate: "2028-07-14",
          nextAmount: 65000,
          methods: ["tbank"],
        },
      ],
      methods: ["tbank"],
    }),
  );
  t.after(web.close);
  const html = await (await fetch(web.url + "/offers/" + id)).text();
  assert.ok(html.includes('href="/club-terms"'));
  assert.ok(!html.includes('name="consent"'));
  assert.match(
    html,
    /Первый платёж – 470\s₽, затем по 650\s₽ каждые 6 месяцев/,
  );
  // A guest signs in here first: there is nothing to fill in or to pay before that.
  assert.match(html, /Вход<[\s\S]*Клуб на 6 месяцев[\s\S]*470\s₽/);
  assert.ok(html.indexOf("telegram-login") < html.indexOf("email-login"));
  assert.match(html, /470\s₽/);
  assert.doesNotMatch(html, /Оплатить|receiptContact|data-offer=/);
});

for (const periods of [null, 2])
  await test(`the club separates the agreed schedule from the author's proposed price (periods: ${periods})`, async (t) => {
    const id = randomUUID(),
      proposal = randomUUID();
    const web = await startWebFixture((req, res) => {
      if (req.url === "/api/v1/commerce/subscription?paid=1&resume=1")
        return json(res, 200, {
          id,
          state: "active",
          months: 6,
          amount: 65000,
          reconciling: false,
          next_due: "2028-07-14T00:00:00.000Z",
          proposal: {
            id: proposal,
            amount: 52000,
            months: 6,
            recurring: true,
            notify: true,
            discount: { periods, regularAmount: 70000 },
          },
        });
      if (req.url === "/api/v1/commerce/offers?enrollment=1")
        return json(res, 200, { offers: [], methods: [] });
      return json(res, 401, {});
    });
    t.after(web.close);
    const html = await (await fetch(web.url + "/club")).text();
    assert.match(html, /650\s₽ спишем 14 июля 2028/);
    if (periods === null) assert.match(html, /520\s₽ каждые 6 месяцев/);
    else {
      assert.doesNotMatch(html, /520\s₽ каждые 6 месяцев/);
      assert.match(
        html,
        /2 платежа по 520\s₽, затем по 700\s₽ каждые 6 месяцев/,
      );
    }
    assert.match(html, /Условия оплаты пока недоступны/);
    assert.doesNotMatch(html, /Принять новые условия/);
    assert.ok(!html.includes(proposal));
  });

await test("the buyer confirms a proposed tariff through the public web endpoint", async (t) => {
  const web = await startWebFixture((req, res) =>
    json(res, 200, { path: req.url }),
  );
  t.after(web.close);
  const path = "/api/v1/commerce/subscription/accept";
  const reply = await fetch(web.url + path, {
    method: "POST",
    headers: { origin: web.url, "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(reply.status, 200);
  assert.deepEqual(await reply.json(), { path });
});

await test("the club keeps the UTC date agreed at checkout across Moscow midnight", async (t) => {
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/commerce/subscription?paid=1&resume=1")
      return json(res, 200, {
        id: randomUUID(),
        state: "active",
        months: 12,
        amount: 65000,
        reconciling: false,
        next_due: "2028-07-14T23:10:00.000Z",
      });
    if (req.url === "/api/v1/commerce/offers?enrollment=1")
      return json(res, 200, { offers: [], methods: [] });
    return json(res, 401, {});
  });
  t.after(web.close);
  const html = await (await fetch(web.url + "/club")).text();
  assert.match(html, /650\s₽ спишем 15 июля 2028/);
});

async function clubWithLastDiscount(reconciling: boolean) {
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/courses/club")
      return json(res, 200, {
        author: false,
        expires: "2028-07-14T23:10:00.000Z",
        items: [],
      });
    if (req.url === "/api/v1/commerce/subscription?paid=1&resume=1")
      return json(res, 200, {
        id: randomUUID(),
        state: "active",
        months: 6,
        amount: 47000,
        regular_amount: 65000,
        discounted_remaining: 1,
        reconciling,
        next_due: "2028-07-14T23:10:00.000Z",
      });
    if (req.url === "/api/v1/commerce/offers?enrollment=1")
      return json(res, 200, { offers: [], methods: [] });
    return json(res, 401, {});
  });
  return web;
}

await test("the club hides the remaining discount while the bank checks the last discounted payment", async (t) => {
  const web = await clubWithLastDiscount(true);
  t.after(web.close);
  const html = await (await fetch(web.url + "/club")).text();
  assert.match(html, /Уточняем результат списания в банке/);
  assert.doesNotMatch(
    html,
    /Ещё 1 платёж|Осталось платежей|до прерывания подписки|470\s₽|650\s₽/,
  );
});

await test("before the discount ends the club shows how many discounted renewals remain", async (t) => {
  const web = await clubWithLastDiscount(false);
  t.after(web.close);
  const html = await (await fetch(web.url + "/club")).text();
  assert.doesNotMatch(html, /470\s₽ каждые 6 месяцев/);
  assert.match(
    html,
    /Ещё 1 платёж со скидкой – 470\s₽, затем по 650\s₽ каждые 6 месяцев/,
  );
});

await test("an unpaid club order goes on from the order, the club and another plan", async (t) => {
  const id = randomUUID();
  const club = {
    kind: "club",
    id: "00000000-0000-4000-8000-000000000040",
    title: "Клуб",
    days: null,
    months: 1,
    recurring: true,
  };
  const order = {
    id,
    title: "Клуб на месяц",
    amount: 47100,
    currency: "RUB",
    parts: [club],
    methods: ["tbank"],
    editLocked: true,
    paid: false,
    issued: false,
    payments: 0,
  };
  let change: object = {};
  let another: object[] = [];
  const web = await startBuyerFixture((req, res) => {
    if (req.url?.startsWith("/api/v1/commerce/orders"))
      return json(res, 200, [{ ...order, ...change }, ...another]);
    if (req.url === "/api/v1/courses/club")
      return json(res, 200, { author: false, expires: null, items: [] });
    // The page asks for a paid subscription only, and there is none yet.
    if (req.url === "/api/v1/commerce/subscription?paid=1&resume=1")
      return json(res, 200, null);
    if (req.url?.startsWith("/api/v1/commerce/offers"))
      return json(res, 200, { offers: [], methods: [] });
    return json(res, 409, {});
  });
  t.after(web.close);
  const page = async (path = "/orders/" + id) =>
    (await fetch(web.url + path, asBuyer)).text();

  change = { state: "awaiting", formOpen: "tbank", formState: "once" };
  const once = await page();
  assert.match(
    once,
    /Оплата не завершена[\s\S]*Спишем 471\s₽ один раз, автопродление не включится[\s\S]*data-resume data-once[\s\S]*Продолжить оплату/,
  );
  assert.doesNotMatch(once, /type="checkbox"|pring (?:spin|wait)|cur run/);
  // Back from the bank: its answer comes first, then the way on.
  assert.match(
    await page("/orders/" + id + "?return=payment"),
    /data-payment-view="state">[\s\S]*Проверяем оплату[\s\S]*data-payment-view="slow" hidden>[\s\S]*Продолжить оплату/,
  );
  const membership = await page("/club");
  assert.ok(membership.includes(`href="/orders/${id}"`));
  assert.doesNotMatch(membership, /data-stop-renewal|Автопродление/);

  change = {
    state: "awaiting",
    formOpen: "tbank",
    formState: "agreed",
    nextAmount: 47100,
    // Past midnight in Moscow, the evening before in UTC: the buyer agreed to the 15th.
    nextDate: "2028-07-14",
    clubExpiry: "2028-07-14T22:10:00.000Z",
  };
  const agreed = await page();
  assert.match(agreed, /471\s₽ спишем 15 июля 2028/);
  assert.doesNotMatch(agreed, /data-once|автопродление не включится/);
  // A plan paid once says so too: the page of the bank does not.
  const single = [{ ...club, recurring: false }];
  change = {
    state: "awaiting",
    formOpen: "tbank",
    formState: "agreed",
    parts: single,
  };
  const paidOnce = await page();
  assert.match(
    paidOnce,
    /Спишем 471\s₽ один раз, автопродление не включится[\s\S]*Продолжить оплату/,
  );
  assert.doesNotMatch(paidOnce, /data-once|Следующее списание/);
  change = { state: "awaiting", formOpen: "tbank", formState: "stale" };
  const stale = await page();
  assert.match(stale, /Заказ закрывается[\s\S]*можно будет оплатить заново/);
  assert.doesNotMatch(stale, /data-order=|data-close-form/);
  // The new edition has no terms for this plan, so the form closes for good.
  change = { ...change, methods: [] };
  const ending = await page();
  assert.match(ending, /Заказ закрывается[\s\S]*она закроется сама/);
  assert.doesNotMatch(ending, /оплатить заново/);
  assert.doesNotMatch(once, /data-close-form/);
  // The bank can close the form: the same order is paid by a new agreement.
  const closable = { state: "awaiting", formOpen: "tbank", closable: true };
  change = { ...closable, formState: "once" };
  const choice = await page();
  assert.match(
    choice,
    /Продолжить оплату[\s\S]*data-close-form=[\s\S]*Оформить с автопродлением/,
  );
  const asked = await fetch(
    web.url + `/api/v1/commerce/orders/${id}/close-form?plans=3`,
    {
      method: "POST",
      headers: {
        ...asBuyer.headers,
        origin: web.url,
        "content-type": "application/json",
      },
      body: "{}",
    },
  );
  assert.equal(asked.status, 200, "the request reaches the API");
  change = { ...closable, formState: "stale" };
  const changed = await page();
  assert.match(changed, /Условия изменились[\s\S]*data-close-form=/);
  assert.doesNotMatch(changed, /data-order=|закроется сама/);
  change = { state: "failed", formEnd: "closed" };
  const given = await page();
  assert.match(given, /Заказ не оплачен[\s\S]*Прежняя форма банка закрыта/);
  assert.doesNotMatch(given, /Банк отклонил|Время на оплату/);
  change = { state: "failed", formEnd: "lapsed" };
  const lapsed = await page();
  assert.match(lapsed, /Заказ не оплачен[\s\S]*не плати второй раз/);
  assert.doesNotMatch(lapsed, /Банк отклонил|деньги не списаны/);
  // Whoever has only a foreign card does not choose it again.
  change = {
    ...change,
    parts: [{ kind: "course", id: randomUUID(), title: "Курс", days: null }],
    methods: ["tbank", "prodamus"],
  };
  assert.match(await page(), /value="prodamus" checked/);
  change = { state: "unknown", formOpen: "prodamus" };
  assert.match(
    await page(),
    /Уточняем оплату[\s\S]*не плати второй раз[\s\S]*напиши в поддержку/,
  );
  change = { state: "failed", formEnd: "returned" };
  const back = await page();
  assert.match(back, /Заказ не оплачен[\s\S]*Прошлый платёж банк вернул/);
  assert.doesNotMatch(back, /деньги не списаны/);
  // A sale or an enrollment closed meanwhile does not call to a payment that cannot go on.
  for (const closed of [
    { methods: [], saleClosed: true },
    { enrollment: { revision: 1, mode: "closed", waiting: false } },
  ]) {
    change = {
      state: "awaiting",
      formOpen: "tbank",
      formState: "agreed",
      ...closed,
    };
    const ended = await page();
    assert.match(ended, /Заказ закрывается/);
    assert.doesNotMatch(ended, /data-order=|Оплата не завершена/);
  }
  change = { state: "unknown" };
  assert.match(await page("/club"), /Проверяем оплату[\s\S]*К заказу/);
  change = { state: "failed", expired: true };
  const over = await page();
  assert.match(over, /Время на оплату вышло[\s\S]*Деньги не списаны/);
  // Without the terms of the club there is nothing to pay by, so nothing is promised.
  assert.match(over, /Условия оплаты пока недоступны/);
  assert.doesNotMatch(over, /можно оформить заново/);
  assert.doesNotMatch(over, /Банк отклонил|Уже начата оплата/);
  change = { state: "failed", expired: true, saleClosed: true, methods: [] };
  assert.doesNotMatch(await page(), /можно оформить заново/);
  // The order of one plan names the payment begun for another.
  const begun = randomUUID();
  another = [
    {
      ...order,
      id: begun,
      amount: 98000,
      parts: [{ ...club, months: 6, recurring: false }],
      state: "awaiting",
      formOpen: "tbank",
      formState: "agreed",
    },
  ];
  change = {
    state: "awaiting",
    formOpen: "tbank",
    formState: "agreed",
    parts: single,
  };
  const second = await page();
  assert.match(
    second,
    /Уже начата оплата «Клуб · 6 месяцев» за 980\s₽. Здесь – отдельная покупка/,
  );
  assert.ok(second.includes(`href="/orders/${begun}"`));
});

for (const [renewalBlocked, notice, paymentOrder] of [
  ["active", /Сначала отключи прежнее автопродление/],
  ["pending", /Ждём подтверждения оплаты/],
  ["binding_missing", /Банк пока не подтвердил привязку карты/],
  ["pending", /неоплаченный заказ клуба/, randomUUID()],
  ["reconciling", /Уточняем результат списания в банке/],
  ["reconciling", /Проверить статус заказа/, randomUUID()],
  ["lifetime", /бессрочный доступ/],
] as const)
  await test(`annual checkout explains why a new renewal is blocked: ${renewalBlocked}${paymentOrder ? " with its order" : ""}`, async (t) => {
    const id = randomUUID();
    const web = await startWebFixture((_req, res) =>
      json(res, 200, {
        offers: [
          {
            id,
            title: "Год",
            amount: 60000,
            currency: "RUB",
            parts: [
              {
                kind: "club",
                id: "00000000-0000-4000-8000-000000000040",
                title: "Клуб",
                days: null,
                months: 12,
                recurring: true,
              },
            ],
            methods: ["tbank"],
            nextAmount: 60000,
            nextDate: "2028-07-14",
            renewalBlocked,
            paymentOrder,
          },
        ],
        methods: ["tbank"],
      }),
    );
    t.after(web.close);
    const html = await (await fetch(web.url + "/offers/" + id)).text();
    assert.match(html, notice);
    if (paymentOrder) {
      assert.ok(html.includes(`href="/orders/${paymentOrder}"`));
      assert.doesNotMatch(html, /href="\/club#renewal-name"/);
    } else
      assert.match(
        html,
        renewalBlocked === "lifetime"
          ? /href="\/club"/
          : /href="\/club#renewal-name"/,
      );
    assert.doesNotMatch(html, /Оплатить \d|data-offer=/);
  });

await test("changing club term retains the placement through a direct visit", async (t) => {
  const id = randomUUID(),
    annual = randomUUID();
  const web = await startWebFixture((_req, res) =>
    json(res, 200, {
      offers: [id, annual].map((offer, index) => ({
        id: offer,
        title: "Клуб",
        amount: 60000,
        currency: "RUB",
        parts: [
          {
            kind: "club",
            id: "00000000-0000-4000-8000-000000000040",
            title: "Клуб",
            days: null,
            months: index ? 12 : 6,
          },
        ],
        methods: ["test"],
      })),
      methods: ["test"],
    }),
  );
  t.after(web.close);
  const html = await (
    await fetch(web.url + "/offers/" + id + "?source=partner_128&unexpected=1")
  ).text();
  assert.ok(html.includes('href="/offers/' + annual + '?source=partner_128"'));
});

await test("Prodamus webhook proxy preserves signed form data without sending browser credentials", async (t) => {
  const web = await startWebFixture(async (req, res) => {
    assert.equal(req.url, "/integrations/payments/prodamus");
    assert.equal(req.headers.sign, "synthetic-signature");
    assert.equal(req.headers.cookie, undefined);
    assert.equal(
      req.headers["content-type"],
      "application/x-www-form-urlencoded",
    );
    const chunks: Buffer[] = [];
    for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk);
    res.end(Buffer.concat(chunks));
  });
  t.after(web.close);
  const body = "order_num=1&products%5B0%5D%5Bname%5D=Test+%2F+123";
  const send = (data: string) =>
    fetch(web.url + "/integrations/payments/prodamus", {
      method: "POST",
      headers: {
        sign: "synthetic-signature",
        cookie: "local=hidden",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: data,
    });
  assert.equal(await (await send(body)).text(), body);
  assert.equal((await send("x".repeat(65537))).status, 413);
});

await test("a closed personal link explains itself without a price", async (t) => {
  const own = randomUUID();
  const closed = [
    [{ state: "busy" }, "По ссылке уже идёт оплата"],
    [{ state: "used" }, "Ссылка уже использована"],
    [{ state: "expired" }, "Срок ссылки закончился"],
    [{ state: "disabled" }, "Ссылка отключена"],
    [{ state: "busy", order: own }, "Твоя оплата уже идёт"],
    [{ state: "used", order: own }, "Ссылка уже оплачена"],
  ] as const;
  for (const [link, title] of closed) {
    const web = await startWebFixture((_req, res) =>
      json(res, 200, { offers: [], methods: [], link }),
    );
    t.after(web.close);
    const page = await fetch(web.url + "/offers/" + randomUUID());
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.match(html, new RegExp("<h1[^>]*>" + title));
    assert.doesNotMatch(html, /₽|data-offer=|data-club-waitlist/);
    assert.equal(html.includes("/orders/" + own), "order" in link);
  }
});

await test("an open personal link shows one plan and never asks for the catalogue", async (t) => {
  const id = randomUUID();
  const asked: (string | undefined)[] = [];
  const web = await startWebFixture((req, res) => {
    asked.push(req.url);
    json(res, 200, {
      offers: [
        {
          id,
          title: "Клуб на 6 месяцев",
          amount: 28300,
          currency: "RUB",
          parts: [
            {
              kind: "club",
              id: "00000000-0000-4000-8000-000000000040",
              title: "Членство в клубе",
              days: null,
              months: 6,
              recurring: false,
            },
          ],
          methods: ["test"],
        },
      ],
      methods: ["test"],
      link: { state: "open" },
    });
  });
  t.after(web.close);
  const html = await (await fetch(web.url + "/offers/" + id)).text();
  assert.match(html, /Вступить в клуб/);
  assert.match(html, /283/);
  assert.doesNotMatch(html, /class="pper"/);
  assert.ok(!asked.some((url) => url?.startsWith("/api/v1/commerce/offers?")));
});

await test("a personal link to a course asks for the terms, and its closed order says why", async (t) => {
  const id = randomUUID(),
    course = randomUUID(),
    order = randomUUID();
  const offer = {
    id,
    title: "Ритм",
    amount: 28300,
    currency: "RUB",
    parts: [{ kind: "course", id: course, title: "Ритм", days: null }],
    methods: ["test"],
    purchaseQuote: {
      url: "https://example.test/legal/purchase/v1",
      text: "Синтетическая редакция",
      label: "Принимаю тестовую оферту",
      summary: "Доступ после оплаты",
      baseAmount: 30000,
      materialsAmount: 28300,
      supportAmount: 0,
      edition: 1,
      digest: "a".repeat(64),
      token: "b".repeat(64),
    },
  };
  let answer: unknown = {
    offers: [offer],
    methods: ["test"],
    link: { state: "open" },
  };
  let editLocked = true;
  const web = await startBuyerFixture((req, res) =>
    json(
      res,
      200,
      req.url?.startsWith("/api/v1/commerce/orders")
        ? [
            {
              ...offer,
              id: order,
              offer: id,
              methods: [],
              saleClosed: true,
              ...(editLocked ? { editLocked } : {}),
              link: { state: "disabled" },
              state: "awaiting",
              paid: false,
              issued: false,
              payments: 0,
            },
          ]
        : answer,
    ),
  );
  t.after(web.close);
  const page = async (path: string) =>
    (await fetch(web.url + path, { ...asBuyer, redirect: "manual" })).text();
  const open = await page("/offers/" + id);
  assert.match(open, /Купить курс[\s\S]*Принимаю тестовую оферту/);
  assert.ok(open.includes(`value="${"b".repeat(64)}"`));

  // A form opened at the bank before the author disabled the link can still be paid.
  const waiting = await page("/orders/" + order);
  assert.match(waiting, /Ждём ответ банка/);
  assert.match(waiting, /data-payment-state="awaiting">Проверить статус/);
  assert.doesNotMatch(waiting, /Ссылка отключена/);
  editLocked = false;
  const closed = await page("/orders/" + order);
  assert.match(closed, /Заказ не оплачен[\s\S]*Ссылка отключена/);
  assert.doesNotMatch(closed, /data-order=/);

  // The owner of the course goes there, even by a link that is over.
  answer = {
    offers: [],
    methods: [],
    link: { state: "used" },
    openCourse: course,
  };
  const reply = await fetch(web.url + "/offers/" + id, { redirect: "manual" });
  assert.equal(reply.status, 303);
  assert.equal(reply.headers.get("location"), `/courses/${course}?published=1`);
});

await test("a link for one person tells the others neither what it sells nor to whom", async (t) => {
  const id = randomUUID();
  const own = randomUUID();
  const page = async (link: object) => {
    const web = await startWebFixture((_req, res) =>
      json(res, 200, { offers: [], methods: [], link }),
    );
    t.after(web.close);
    const reply = await fetch(web.url + "/offers/" + id);
    assert.equal(reply.status, 200);
    const html = await reply.text();
    assert.doesNotMatch(html, /₽|клуб\S* на |data-offer=/i);
    return html;
  };
  const guest = await page({ state: "sign_in" });
  assert.match(guest, /<h1[^>]*>Войди, чтобы открыть предложение/);
  assert.match(guest, /data-telegram-login/);
  const other = await page({ state: "other_account" });
  assert.match(other, /<h1[^>]*>Ссылка не для этого кабинета/);
  assert.ok(!other.includes("/orders/"));
  const payer = await page({ state: "other_account", order: own });
  assert.ok(payer.includes("/orders/" + own));
});

await test("a buyer hears before paying for the club that it may already be free", async (t) => {
  const id = randomUUID();
  const bot = "https://t.me/synthetic_example_bot?start=transfer";
  let free: object | undefined;
  const club = {
    id,
    title: "Клуб",
    amount: 21000,
    currency: "RUB",
    parts: [
      {
        kind: "club",
        id: "00000000-0000-4000-8000-000000000040",
        title: "Клуб",
        days: null,
        months: 3,
      },
    ],
    methods: ["test"],
  };
  const web = await startWebFixture((req, res) =>
    req.url === "/api/v1/commerce/orders?enrollment=1"
      ? json(res, 200, [
          {
            ...club,
            freeClub: free,
            issued: false,
            paid: false,
            payments: 0,
            state: "awaiting",
          },
        ])
      : req.url === "/api/v1/courses/cabinet"
        ? json(res, 200, {
            email: "buyer@example.test",
            author: false,
            club: { expires: null, previous: null },
            mine: 0,
            lives: false,
            navigator: false,
            courses: [],
          })
        : json(res, 200, {
            offers: [club],
            methods: ["test"],
            freeClub: free,
          }),
  );
  t.after(web.close);
  const page = async () =>
    (
      await fetch(web.url + "/offers/" + id, {
        headers: { cookie: "session=buyer" },
      })
    ).text();
  assert.doesNotMatch(await page(), /data-free-club/);

  free = { state: "place", linked: true, waits: null, bot };
  const known = await page();
  assert.match(known, /Клуб уже твой, платить не нужно/);
  assert.ok(known.includes(`href="${bot}"`));
  // The warning comes before the payment and does not take it away.
  assert.ok(known.indexOf("data-free-club") < known.indexOf("receiptContact"));
  assert.match(known, /<form class="pform" data-offer=/);
  assert.doesNotMatch(known, /автопродление/);
  free = { ...free, waits: "renewal" };
  assert.match(
    await page(),
    /Сначала отключи автопродление\. Потом открой бота/,
  );
  free = { ...free, waits: "payment" };
  const paying = await page();
  assert.match(paying, /Начатую оплату клуба не завершай.* Потом открой бота/);
  assert.doesNotMatch(paying, /автопродление/);

  // The place is known only by a linked Telegram, and every cabinet can link one, with the site or without.
  free = { state: "ask", linked: false, waits: null, bot };
  const reader = await page();
  assert.match(reader, /Проверь до оплаты/);
  assert.ok(reader.includes(`href="${connectTelegramRoute}"`));
  assert.ok(!reader.includes(bot));
  // An order placed earlier says the same above its payment.
  const order = await (
    await fetch(web.url + "/orders/" + id, {
      headers: { cookie: "session=buyer" },
    })
  ).text();
  assert.match(order, /data-free-club="ask"/);
});

await test("a payment already begun shows one way back to the bank and asks for nothing again", async (t) => {
  const id = randomUUID();
  const quote = {
    url: "https://example.test/legal/purchase/v1",
    text: "Синтетическая редакция",
    label: "Принимаю тестовую оферту",
    summary: "Доступ после оплаты",
    baseAmount: 30000,
    materialsAmount: 28300,
    supportAmount: 0,
    edition: 1,
    digest: "a".repeat(64),
    token: "b".repeat(64),
  };
  const order = {
    id,
    title: "Ритм",
    amount: 28300,
    currency: "RUB",
    parts: [{ kind: "course", id: randomUUID(), title: "Ритм", days: null }],
    methods: ["test"],
    purchaseQuote: quote,
    acceptedTerms: [{ ...quote, acceptedAt: "2026-03-01T10:00:00.000Z" }],
    clubControls: {
      bindings: [{ parent: randomUUID(), prohibited: false, last4: null }],
    },
    state: "awaiting",
    paid: false,
    issued: false,
    payments: 0,
  };
  let begun = "test";
  let offered = ["test"];
  let closed = false;
  const web = await startBuyerFixture(
    (_req, res) =>
      json(res, 200, [
        {
          ...order,
          editLocked: true,
          methods: offered,
          ...(begun ? { formOpen: begun } : {}),
          ...(closed ? { methods: [], saleClosed: true } : {}),
        },
      ]),
    { BUYER_SUPPORT_URL: "https://support.example.test/personal" },
  );
  t.after(web.close);
  const page = async () => (await fetch(web.url + "/orders/" + id)).text();
  const waiting = await page();
  assert.match(
    waiting,
    /Оплата не завершена[\s\S]*data-resume[\s\S]*Продолжить оплату/,
  );
  assert.doesNotMatch(
    waiting,
    /type="checkbox"|Заказ [\da-f]{8}-|Принятие оферты|Отвязать|Изменить заказ|support\.example/,
  );
  // Nothing can be paid: the way out is support.
  closed = true;
  const over = await page();
  assert.match(over, /снято с продажи[\s\S]*support\.example\.test/);
  assert.doesNotMatch(over, /data-order=/);
  closed = false;
  // Another method on offer changes nothing: the button leads to the form already open.
  offered = ["test", "tbank"];
  begun = "tbank";
  const chosen = await page();
  assert.match(chosen, /data-resume[\s\S]*name="method" value="tbank"/);
  assert.doesNotMatch(chosen, /type="(?:checkbox|radio)"|<select/);
  // The form belongs to a method no longer offered: choose and accept again.
  offered = ["test"];
  assert.doesNotMatch(await page(), /data-resume/);
  // There is no bank form to return to: the terms have to be accepted first.
  begun = "";
  const fresh = await page();
  assert.match(fresh, /name="purchaseAcceptance"/);
  assert.doesNotMatch(fresh, /data-resume/);
});
