import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";
import { clubId } from "../packages/contracts/club-id.js";
import {
  renewalCalendar,
  renewalPermission,
  acceptanceFor,
  reminderDisclosure,
  type ClubEdition,
} from "../packages/contracts/club-agreement.js";

const cabinet = {
  email: null,
  author: false,
  club: { expires: null, previous: null },
  mine: 0,
  lives: false,
  navigator: false,
  courses: [],
};
const doc: ClubEdition = {
  edition: 1,
  acceptance: "separate",
  plans: [
    { months: 6, recurring: true },
    { months: null, recurring: false },
  ],
  offer: "Учебная оферта <script>test()</script>",
  renewal: "Согласие на сохранение способа оплаты",
  seller: "Условный продавец",
  composition: "Лекции клуба",
  telegram: "Обсуждения в Telegram",
  limitations: "Без передачи доступа",
  refund: "Как обратиться за возвратом",
  support: "club@example.test",
};
const id = randomUUID();
const club = {
  kind: "club",
  id: clubId,
  title: "Клуб",
  days: null,
  months: 6,
  recurring: true,
  discount: { regularAmount: 73000, periods: 2 },
} as const;
const expiry = "2028-07-14T21:00:00.000Z";
const sale = {
  id,
  title: "Абонемент",
  currency: "RUB",
  amount: 57000,
  parts: [club],
  methods: ["tbank"],
  nextDate: expiry.slice(0, 10),
  clubExpiry: expiry,
  nextAmount: 57000,
};
function shown(document: ClubEdition) {
  const calendar = renewalCalendar(club, sale.amount, sale.nextDate);
  assert.ok(calendar);
  return {
    id: randomUUID(),
    digest: "1".repeat(64),
    edition: document.edition,
    offer: id,
    title: sale.title,
    amount: sale.amount,
    currency: "RUB",
    parts: sale.parts,
    restoration: null,
    expires: expiry,
    change: null,
    calendar,
    statement: acceptanceFor(document).statement,
    permission: renewalPermission(club, calendar, expiry),
    reminder: { channel: "telegram", text: reminderDisclosure("telegram") },
    document,
  };
}
const get = { headers: { cookie: "session=buyer" } };
await test("only a matching presentation can enable club checkout and the exact edition opens without a session", async (t) => {
  let view: unknown = null;
  const web = await startWebFixture(
    (req, res) => {
      if (req.url === "/api/v1/courses/cabinet") return json(res, 200, cabinet);
      if (req.url?.startsWith("/api/v1/commerce/offers"))
        return json(res, 200, { offers: [sale], methods: ["tbank"] });
      if (
        req.url === "/api/v1/commerce/club-presentation" &&
        req.method === "POST" &&
        req.headers.cookie === "session=buyer"
      )
        return json(res, view ? 200 : 409, view);
      if (req.url?.split("?")[0] === "/api/v1/commerce/club-terms/1")
        return json(res, 200, doc);
      return json(res, 404, {});
    },
    { BUYER_OFFER_TERMS_URL: "https://example.test/other" },
  );
  t.after(web.close);
  const page = async () => (await fetch(web.url + "/offers/" + id, get)).text();
  for (view of [
    null,
    { ...shown(doc), amount: 1 },
    { ...shown(doc), expires: "2028-07-14T20:59:59.000Z" },
    { ...shown(doc), parts: [{ ...club, months: 1 }] },
    { ...shown(doc), offer: randomUUID() },
  ]) {
    const html = await page();
    assert.ok(html.includes("Условия оплаты пока недоступны"));
    assert.ok(!html.includes("Оплатить"));
  }
  view = shown(doc);
  const before = await page();
  for (const part of [
    'name="clubAcceptance"',
    'name="consent"',
    "/club-terms/1#offer",
    "/club-terms/1#renewal",
    "Разрешаю сохранить карту",
    // The same moment is 14 July in the recorded mandate and 15 July in Moscow.
    'data-date="2028-07-14"',
    "15 июля 2028 – 570\u00a0₽, с 15 января 2029 – 730\u00a0₽ каждые 6 месяцев",
    "Почта для чека",
    // The limits of the consent open beside it, before the payment.
    'popovertarget="renewal-more">Подробнее',
    "Согласие действует только для этой подписки и карты, которой ты сейчас платишь",
    "Отключить автопродление или отвязать карту можно в кабинете",
    "Напомним за три дня до списания в Telegram",
    "data-club-proof",
  ])
    assert.ok(before.includes(part), part);
  assert.ok(
    before.indexOf("/club-terms/1#offer") < before.indexOf("Оплатить 5"),
  );
  assert.ok(!before.includes("data-refusal-notice"));
  const again = { ...shown(doc), refusedAt: "2028-01-09T11:05:00.000Z" };
  view = again;
  const refused = await page();
  // The refusal is named before the payment, but not as one more line of the form.
  assert.match(
    refused,
    /popover [\s\S]*data-refusal-notice>Карта отвязана 9 января 2028[\s\S]*14:05[\s\S]*Другие подписки не возобновятся/,
  );
  assert.ok(
    refused.indexOf("data-refusal-notice") < refused.indexOf("Оплатить 5"),
  );
  assert.ok(!refused.includes(" checked"));
  // The full terms stay one tap away, in the offer.
  for (const part of [
    doc.composition,
    doc.telegram,
    doc.limitations,
    "Редакция",
    "UTC",
  ])
    assert.ok(!before.includes(part), part);
  assert.ok(!before.includes("https://example.test/other"));
  assert.ok(!before.includes(" checked"));
  view = shown({ ...doc, edition: 2, acceptance: "payment" });
  const after = await page();
  assert.ok(!after.includes('name="clubAcceptance"'));
  assert.ok(
    after.includes("Оплачивая, принимаю") &&
      after.includes("/club-terms/2#offer") &&
      after.includes('name="consent"'),
  );
  const document = await fetch(web.url + "/club-terms/1");
  assert.equal(document.status, 200);
  const historical = await document.text();
  for (const part of [
    "Учебная оферта &lt;script&gt;",
    doc.support,
    doc.refund,
    doc.seller,
    doc.renewal!,
    doc.composition,
    doc.limitations,
    doc.telegram,
  ])
    assert.ok(historical.includes(part), part);
  assert.ok(!historical.includes("<script>test()"));
  assert.equal((await fetch(web.url + "/club-terms/3")).status, 404);
});

await test("the lifetime club summary stays together through sign-in, acceptance stays in the payment form", async (t) => {
  const parts = [
    { ...club, months: null, recurring: false, discount: undefined },
  ];
  const lifetime = {
    ...sale,
    parts,
    clubExpiry: undefined,
    nextDate: undefined,
    nextAmount: undefined,
  };
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/courses/cabinet") return json(res, 200, cabinet);
    if (req.url?.startsWith("/api/v1/commerce/offers"))
      return json(res, 200, { offers: [lifetime], methods: ["tbank"] });
    if (req.url === "/api/v1/commerce/club-presentation")
      return json(res, 200, {
        ...shown(doc),
        parts,
        expires: null,
        calendar: null,
        permission: null,
        reminder: null,
      });
    return json(res, 404, {});
  });
  t.after(web.close);
  for (const session of [undefined, get]) {
    const html = await (await fetch(web.url + "/offers/" + id, session)).text();
    const summary = html.match(
      /<aside [^>]*aria-label="Заказ"[^>]*>(.*?)<\/aside>/s,
    )?.[1];
    assert.ok(summary);
    assert.match(
      summary,
      /Клуб навсегда.*570\s₽.*Разовая оплата.*без автоматических списаний/s,
    );
    assert.ok(
      summary.includes(
        `href="/club-terms${session ? "/1" : ""}">Условия клуба</a>`,
      ),
    );
    assert.equal(html.split("Разовая оплата.").length, 2);
    assert.equal(html.split(">Условия клуба</a>").length, 2);
    if (session) {
      assert.ok(html.indexOf(summary) < html.indexOf('name="receiptContact"'));
      assert.match(
        html,
        /<form [^>]*data-offer=.*name="clubAcceptance".*\/club-terms\/1#offer.*Оплатить 570.*<\/form>/s,
      );
    } else {
      assert.doesNotMatch(html, /name="clubAcceptance"/);
      assert.ok(html.indexOf('id="code-form"') > 0);
      assert.ok(html.indexOf('id="code-form"') < html.indexOf(summary));
    }
  }
});

await test("a discounted one-time purchase shows both the total and the regular price before acceptance", async (t) => {
  const part = {
    ...club,
    recurring: false,
    discount: { ...club.discount, periods: 1 },
  };
  const oneTime = {
    ...sale,
    parts: [part],
    nextDate: undefined,
    nextAmount: undefined,
  };
  const document = {
    ...doc,
    plans: [{ months: 6 as const, recurring: false }],
  };
  const display = {
    ...shown(document),
    parts: oneTime.parts,
    calendar: null,
    permission: null,
    reminder: null,
  };
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/courses/cabinet") return json(res, 200, cabinet);
    if (req.url?.startsWith("/api/v1/commerce/offers"))
      return json(res, 200, { offers: [oneTime], methods: ["tbank"] });
    if (req.url === "/api/v1/commerce/club-presentation")
      return json(res, 200, display);
    return json(res, 404, {});
  });
  t.after(web.close);
  const html = await (await fetch(web.url + "/offers/" + id, get)).text();
  assert.ok(
    html.includes('name="clubAcceptance"') && !html.includes('name="consent"'),
  );
  assert.ok(html.includes("Клуб до 15 июля 2028"));
  assert.ok(html.includes("Оплатить 570"));
  assert.ok(html.includes("Обычная цена – 730"));
});

await test("a proposed future charge needs a fresh presentation and a separate decision even for payment acceptance", async (t) => {
  const parent = randomUUID();
  const proposal = {
    id,
    amount: sale.amount,
    months: 6,
    recurring: true,
    notify: true,
    discount: club.discount,
  };
  let visible = false;
  const amendment = {
    ...shown({ ...doc, edition: 2, acceptance: "payment" }),
    change: { parent, due: expiry },
    expires: null,
    calendar: renewalCalendar(club, sale.amount, sale.nextDate, true),
    statement: "Принимаю новый график и оферту клуба",
  };
  assert.ok(amendment.calendar);
  amendment.permission = renewalPermission(
    club,
    amendment.calendar,
    expiry,
    true,
  );
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/courses/cabinet") return json(res, 200, cabinet);
    if (
      req.url === "/api/v1/commerce/subscription?paid=1&resume=1" &&
      req.headers["x-club-agreements"] === "1"
    )
      return json(res, 200, {
        id: parent,
        state: "active",
        months: 6,
        amount: 65000,
        proposal,
        reconciling: false,
        next_due: expiry,
        last4: "0123",
        prohibited: false,
        notice: {
          outcome: "unknown",
          channel: "telegram",
          message: "Скоро продление клуба",
        },
      });
    if (req.url?.startsWith("/api/v1/commerce/offers"))
      return json(res, 200, { offers: [], methods: [] });
    if (req.url === "/api/v1/commerce/club-presentation")
      return json(res, visible ? 200 : 409, amendment);
    return json(res, 401, {});
  });
  t.after(web.close);
  const page = async () => (await fetch(web.url + "/club", get)).text();
  const disabled = await page();
  assert.ok(!disabled.includes("data-accept-tariff"));
  assert.ok(disabled.includes("Условия оплаты пока недоступны"));
  visible = true;
  const enabled = await page();
  for (const part of [
    "Скоро продление клуба",
    "Доставку",
    'href="/club/card"',
    "Карта •••• 0123",
    'href="/club/renewal"',
    "data-accept-tariff",
    "Принимаю новый график",
    'name="clubAcceptance"',
    'name="consent"',
    "15 июля 2028",
    "15 июля 2029",
  ])
    assert.ok(enabled.includes(part), part);
  assert.ok(!enabled.includes(" checked"));
});

await test("a paid order contains the actual version, binding and support contact without a refund form", async (t) => {
  const order = randomUUID();
  const parent = randomUUID();
  const presentation = shown(doc);
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/courses/cabinet") return json(res, 200, cabinet);
    if (
      req.url?.startsWith("/api/v1/commerce/orders?") &&
      req.headers["x-club-agreements"] === "1"
    )
      return json(res, 200, [
        {
          ...sale,
          id: order,
          offer: id,
          state: "paid",
          paid: true,
          issued: false,
          payments: 1,
          methods: [],
          clubControls: {
            bindings: [{ parent, last4: "0123", prohibited: true }],
          },
        },
      ]);
    if (
      req.url?.split("?")[0] ===
      "/api/v1/commerce/orders/" + order + "/club-agreement"
    )
      return json(res, 200, {
        presentation,
        action: "accept",
        shownAt: expiry,
        actedAt: expiry,
        paidAt: expiry,
        consent: {
          mode: "recurring-card",
          offer: id,
          amount: 57000,
          nextDate: sale.nextDate,
        },
      });
    return json(res, 401, {});
  });
  t.after(web.close);
  const html = await (await fetch(web.url + "/orders/" + order, get)).text();
  for (const part of [
    "/club-terms/1#offer",
    "0123",
    "Карта •••• 0123 отвязана",
    "Для возврата напиши на",
    "укажи номер заказа",
    "Абонемент · 6 месяцев",
    "Цена при согласии · 570",
    doc.support,
    "с 15 января 2029",
    "Напомним за три дня",
    "Условия приняты 15 июля 2028",
    "Оплата подтверждена 15 июля 2028",
  ])
    assert.ok(html.includes(part), part);
  assert.doesNotMatch(
    html,
    /data-request-refund|Запросить возврат|Отправить запрос на возврат|refund-request/,
  );
});

await test("public commerce reads forward only an explicit agreement opt-in", async (t) => {
  const web = await startWebFixture((req, res) => {
    const endpoint = new URL(req.url ?? "/", "http://api.test");
    if (
      endpoint.pathname === "/api/v1/commerce/orders" ||
      endpoint.pathname === "/api/v1/commerce/subscription"
    )
      return json(res, 200, {
        agreements: endpoint.searchParams.get("agreements"),
        plans: endpoint.searchParams.get("plans"),
      });
    return json(res, 404, {});
  });
  t.after(web.close);
  for (const path of ["orders", "subscription"]) {
    const read = async (
      suffix: string,
      headers: Record<string, string> = {},
    ) => {
      const r = await fetch(web.url + "/api/v1/commerce/" + path + suffix, {
        headers: { ...get.headers, ...headers },
      });
      assert.equal(r.status, 200);
      return r.json() as Promise<unknown>;
    };
    assert.deepEqual(await read("?plans=2"), { plans: "2", agreements: null });
    assert.deepEqual(await read("?plans=2", { "X-Club-Agreements": "1" }), {
      plans: "2",
      agreements: "1",
    });
    assert.deepEqual(await read("?plans=3"), { plans: "3", agreements: null });
    assert.deepEqual(await read("?agreements=1"), {
      plans: null,
      agreements: "1",
    });
    assert.deepEqual(
      await read("?agreements=0", { "X-Club-Agreements": "2" }),
      { plans: null, agreements: null },
    );
  }
});

await test("a payment offered anew has its terms, and a plan paid once says so before the bank", async (t) => {
  const order = randomUUID();
  const begun = randomUUID();
  const single = {
    kind: "club",
    id: clubId,
    title: "Клуб",
    days: null,
    months: 6,
    recurring: false,
  } as const;
  const document: ClubEdition = {
    ...doc,
    plans: [...doc.plans, { months: 6, recurring: false }],
  };
  const plan = {
    id,
    title: sale.title,
    currency: "RUB",
    amount: sale.amount,
    parts: [single],
    methods: ["tbank"],
    clubExpiry: expiry,
  };
  const unpaid = { paid: false, issued: false, payments: 0 };
  const state = { state: "failed", expired: true };
  const view = {
    ...shown(document),
    parts: [single],
    calendar: null,
    permission: null,
    reminder: null,
  };
  let held = false;
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/courses/cabinet") return json(res, 200, cabinet);
    if (req.url?.startsWith("/api/v1/commerce/orders"))
      return json(res, 200, [
        { ...plan, ...unpaid, ...state, id: order, offer: id },
        {
          ...plan,
          ...unpaid,
          id: begun,
          offer: randomUUID(),
          amount: 98000,
          state: "awaiting",
          formOpen: "tbank",
          formState: "agreed",
          ...(held ? { methods: [], renewalBlocked: "pending" } : {}),
        },
      ]);
    if (req.url?.startsWith("/api/v1/commerce/offers"))
      return json(res, 200, { offers: [plan], methods: ["tbank"] });
    if (req.url === "/api/v1/commerce/club-presentation")
      return json(res, 200, view);
    return json(res, 404, {});
  });
  t.after(web.close);
  const page = async (path: string) =>
    (await fetch(web.url + path, get)).text();
  const once = /Спишем 570\s₽ один раз, автопродление не включится/;
  const other =
    /Уже начата оплата «Клуб · 6 месяцев» за 980\s₽. Здесь – отдельная покупка/;
  const anew = await page("/orders/" + order);
  assert.match(anew, /Время на оплату вышло[\s\S]*можно оформить заново/);
  assert.match(anew, once);
  assert.match(anew, other);
  const offered = await page("/offers/" + id);
  assert.match(offered, once);
  assert.match(offered, other);
  assert.ok(offered.indexOf("Спишем") < offered.indexOf("Оплатить 5"));
  // The server holds the begun payment, so nobody is sent back to it.
  held = true;
  assert.doesNotMatch(await page("/orders/" + order), /Вернуться к начатой/);
  assert.doesNotMatch(await page("/offers/" + id), /Вернуться к начатой/);
});

await test("a buyer with a foreign card finds a single payment beside the renewal and keeps the choice", async (t) => {
  const single = {
    ...sale,
    id: randomUUID(),
    title: "Абонемент · без автопродления",
    amount: 73000,
    parts: [{ ...club, recurring: false, discount: undefined }],
    methods: ["tbank", "prodamus"],
    nextDate: undefined,
    nextAmount: undefined,
  };
  const edition = {
    ...doc,
    plans: [...doc.plans, { months: 6 as const, recurring: false }],
  };
  let foreign = true;
  let russian = true;
  const offers = () =>
    [sale, single].map((o) => ({
      ...o,
      methods: o.methods.filter((m) => (m === "tbank" ? russian : foreign)),
    }));
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/courses/cabinet") return json(res, 200, cabinet);
    const path = req.url?.split("?")[0];
    if (path === "/api/v1/commerce/offers")
      return json(res, 200, { offers: offers(), methods: [] });
    const chosen = offers().find(
      (o) => path === "/api/v1/commerce/offers/" + o.id,
    );
    if (chosen) return json(res, 200, { offers: [chosen], methods: [] });
    if (path !== "/api/v1/commerce/club-presentation")
      return json(res, 404, {});
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const { offer } = JSON.parse(Buffer.concat(chunks).toString()) as {
        offer: string;
      };
      json(
        res,
        200,
        offer === sale.id
          ? shown(edition)
          : {
              ...shown(edition),
              offer,
              title: single.title,
              amount: single.amount,
              parts: single.parts,
              calendar: null,
              permission: null,
              reminder: null,
            },
      );
    });
  });
  t.after(web.close);
  const page = async (path: string) =>
    (await fetch(web.url + "/offers/" + path, get)).text();
  const renewing = await page(sale.id + "?source=partner_128");
  assert.match(
    renewing,
    /value="tbank" checked[^>]*>.*Карта российского банка</,
  );
  assert.ok(
    renewing.includes(
      `class="pway" href="/offers/${single.id}?source=partner_128&amp;pay=foreign"`,
    ),
  );
  assert.match(renewing, /Разово за 730\s₽, без автопродления/);
  assert.doesNotMatch(renewing, /value="prodamus"/);

  const once = await page(single.id + "?pay=foreign");
  assert.match(once, /value="prodamus" checked/);
  assert.doesNotMatch(once, /value="tbank" checked|name="consent"/);
  assert.match(once, /Карта российского банка или СБП/);
  assert.match(
    once,
    /data-manual-renewal>Клуб до 15 июля[^<]*Напомним за 3 дня[^<]*по цене на день оплаты\. Скидка первых платежей действует только с автопродлением/,
  );
  assert.match(await page(single.id), /value="tbank" checked/);

  russian = false;
  const closed = await page(sale.id);
  assert.match(closed, /class="pway" href="\/offers\/[^"]*pay=foreign"/);
  assert.doesNotMatch(closed, /Способы оплаты пока недоступны|name="consent"/);

  russian = true;
  foreign = false;
  for (const o of [sale, single]) {
    const html = await page(o.id + "?pay=foreign");
    assert.match(html, /type="hidden" name="method" value="tbank"/);
    assert.doesNotMatch(html, /зарубежного банка|pay=foreign/);
  }
});
