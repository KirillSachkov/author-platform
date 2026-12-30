import assert from "node:assert/strict";
import test from "node:test";
import { clubId } from "../packages/contracts/club-id.js";
import { advance } from "../packages/contracts/club-agreement.js";
import { clubStepPage, subscriptionPage } from "../apps/web/club-page.js";
import type { OrderView } from "../packages/contracts/commerce.js";
import type { Offer } from "../apps/web/orders.js";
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
  const page = (step: string, cookie?: string, query = "") =>
    fetch(`${web.url}/club/preview/${step}?price=700${query}`, {
      headers: cookie ? { cookie } : {},
    });
  assert.equal((await page("order")).status, 404);
  assert.equal((await page("order", "session=reader")).status, 404);

  const expected = {
    order: [
      "Оплата",
      'name="clubAcceptance"',
      'name="consent"',
      "списывать 700\u00a0₽ в месяц за подписку",
      "/club/preview/paid?price=700",
    ],
    paid: ["Ты в клубе", "Доступ до", "Детали заказа", "Оплачено 700"],
    subscription: [
      "700\u00a0₽ спишем",
      "/club/preview/renewal?price=700",
      "/club/preview/card?price=700",
    ],
    renewal: [
      "Отключить автопродление?",
      "Карта останется привязанной",
      "/club/preview/stopped?price=700",
    ],
    card: ["Карта •••• 0000", "/club/preview/unlink?price=700"],
    unlink: [
      "Отвязать карту •••• 0000?",
      "Автопродление остановится",
      "/club/preview/stopped?price=700&card=none",
    ],
    stopped: ["Отключено"],
  };
  for (const [step, parts] of Object.entries(expected)) {
    const reply = await page(step, "session=author");
    assert.equal(reply.status, 200, step);
    const html = (await reply.text()).replaceAll("&amp;", "&");
    for (const part of parts) assert.ok(html.includes(part), step + part);
    assert.doesNotMatch(
      html,
      /data-stop-renewal|data-refuse-charges|href="\/club\/(?!preview)|href="\/(orders|offers)\/0/,
      step,
    );
  }
  const unlinked = await page("stopped", "session=author", "&card=none");
  assert.match(await unlinked.text(), /Карта •••• 0000 отвязана/);
  assert.ok(
    calls.every(
      (call) =>
        call === "GET /api/v1/author" ||
        call === "GET /api/v1/commerce/club-terms/current",
    ),
    calls.join(),
  );
});

await test("a month from the end of January ends in February", () => {
  assert.equal(advance("2027-01-31", 1, 1), "2027-02-28");
  assert.equal(advance("2027-02-28", 1, 1), "2027-03-28");
});

await test("a member is offered every plan except the one already renewing", () => {
  const plan = (id: string, amount: number, months: 1 | 6 = 1): Offer => ({
    id: `00000000-0000-4000-8000-00000000000${id}`,
    title: "Клуб",
    amount,
    currency: "RUB",
    parts: [
      {
        kind: "club",
        id: clubId,
        title: "Клуб",
        days: null,
        months,
        recurring: true,
      },
    ],
    methods: ["tbank"],
  });
  const html = subscriptionPage({
    data: { author: false, expires: "2028-07-14T21:00:00.000Z", items: [] },
    sub: {
      id: crypto.randomUUID(),
      state: "active",
      amount: 100000,
      months: 1,
      prohibited: false,
      reconciling: false,
      next_due: "2028-07-14T21:00:00.000Z",
    },
    restore: null,
    offers: [plan("2", 100000), plan("3", 70000), plan("4", 100000, 6)],
    orders: [],
    cabinet: null,
  });
  assert.doesNotMatch(html, /href="\/offers\/[0-]+4000-8000-0+2"/);
  assert.match(html, /href="\/offers\/[0-]+4000-8000-0+3"/);
  assert.match(html, /href="\/offers\/[0-]+4000-8000-0+4"/);
});

await test("a begun renewing plan leaves no second way to pay on the page of the subscription", () => {
  const date = "2028-07-14T21:00:00.000Z";
  const order = (
    state: "awaiting" | "issued",
    recurring: boolean,
  ): OrderView => ({
    id: crypto.randomUUID(),
    title: "Клуб",
    amount: recurring ? 446000 : 139000,
    currency: "RUB",
    parts: [
      {
        kind: "club",
        id: clubId,
        title: "Клуб",
        days: null,
        months: recurring ? 12 : 3,
        recurring,
      },
    ],
    methods: ["tbank"],
    paid: state === "issued",
    issued: state === "issued",
    payments: 0,
    state,
    ...(state === "awaiting" && { formOpen: "tbank" }),
  });
  const page = (orders: OrderView[]) =>
    subscriptionPage({
      data: { author: false, expires: null, previous: date, items: [] },
      sub: {
        id: crypto.randomUUID(),
        state: "declined",
        amount: 139000,
        months: 3,
        prohibited: false,
        reconciling: false,
        next_due: null,
      },
      restore: {
        parent: crypto.randomUUID(),
        offer: crypto.randomUUID(),
        amount: 139000,
        until: date,
      },
      offers: [],
      orders,
      cabinet: null,
    });
  const paid = order("issued", false);
  assert.match(page([paid]), /data-restore-club/);
  const begun = page([order("awaiting", true), paid]);
  assert.match(begun, /Клуб закончился 1[45] июля 2028[\s\S]*К заказу/);
  assert.doesNotMatch(begun, /data-restore-club/);
});

await test("turning the renewal off and unlinking the card are separate questions, asked only while they mean something", async (t) => {
  const until = "2028-07-14T21:00:00.000Z";
  const sub = {
    id: crypto.randomUUID(),
    state: "active" as const,
    amount: 1000,
    last4: "4321",
    prohibited: false,
    reconciling: false,
    next_due: until,
  };
  const page = (
    step: "renewal" | "card" | "unlink",
    change: Partial<Omit<typeof sub, "state">> & {
      state?: "active" | "cancelled" | "binding_missing";
    } = {},
  ) => clubStepPage(step, { ...sub, ...change }, until, null);
  const renewal = page("renewal");
  assert.match(renewal!, /останется до 15 июля 2028\. Карта останется/);
  assert.match(renewal!, /data-stop-renewal=/);
  assert.doesNotMatch(renewal!, /data-refuse-charges/);
  const unlink = page("unlink");
  assert.match(unlink!, /Автопродление остановится[\s\S]*data-refuse-charges=/);
  assert.doesNotMatch(unlink!, /data-stop-renewal/);
  assert.match(page("card")!, /•••• 4321[\s\S]*href="\/club\/unlink"/);
  // A card can be unlinked after the renewal is off. Nothing is promised twice.
  assert.equal(page("renewal", { state: "cancelled" }), undefined);
  assert.doesNotMatch(
    page("unlink", { state: "cancelled" })!,
    /Автопродление остановится/,
  );
  for (const step of ["card", "unlink"] as const)
    assert.equal(page(step, { prohibited: true }), undefined);
  // A charge already sent is told about, and a card the bank has not confirmed is not promised.
  assert.doesNotMatch(renewal!, /Если банк уже получил запрос/);
  assert.match(
    page("renewal", { reconciling: true })!,
    /Если банк уже получил запрос на списание, покажем результат/,
  );
  assert.doesNotMatch(
    page("renewal", { state: "binding_missing" })!,
    /Карта останется/,
  );
  const lines = (change: object) =>
    subscriptionPage({
      data: { author: false, expires: until, items: [] },
      sub: { ...sub, next_due: null, ...change },
      restore: null,
      offers: [],
      orders: [],
      cabinet: null,
    });
  for (const state of ["cancelled", "prepaid"] as const) {
    assert.match(lines({ state }), /списаний не будет/);
    const waiting = lines({ state, reconciling: true });
    assert.match(waiting, /Уточняем результат списания/);
    assert.doesNotMatch(waiting, /списаний не будет/);
  }
  assert.match(
    lines({ state: "active", months: 3, next_due: until }),
    /10\s₽ спишем 15 июля 2028, дальше каждые 3 месяца/,
  );
  // A discount without an end keeps the sum, so the period is still said.
  assert.match(
    lines({
      state: "active",
      months: 3,
      next_due: until,
      regular_amount: 2000,
      discounted_remaining: null,
    }),
    /дальше каждые 3 месяца\. Скидка действует/,
  );

  let answer: unknown = sub;
  const web = await startWebFixture((req, res) => {
    if (req.headers.cookie !== "session=reader") return json(res, 401, {});
    if (req.url === "/api/v1/courses/club")
      return json(res, 200, { author: false, expires: until, items: [] });
    if (req.url === "/api/v1/commerce/subscription?paid=1&resume=1")
      return json(res, 200, answer);
    return json(res, 401, {});
  });
  t.after(web.close);
  const open = (path: string, cookie = "session=reader") =>
    fetch(web.url + path, { headers: { cookie }, redirect: "manual" });
  const asked = await open("/club/unlink");
  assert.equal(asked.status, 200);
  assert.match(await asked.text(), /Отвязать карту •••• 4321\?/);
  answer = { ...sub, state: "cancelled", prohibited: true, next_due: null };
  for (const path of [
    "/club/renewal",
    "/club/resume",
    "/club/card",
    "/club/unlink",
  ]) {
    for (const cookie of ["session=reader", "session=nobody"]) {
      const reply = await open(path, cookie);
      assert.deepEqual(
        [reply.status, reply.headers.get("location")],
        [303, "/club"],
      );
    }
  }
  assert.equal((await open("/club/other")).status, 404);
});
