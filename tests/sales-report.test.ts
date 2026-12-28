import test from "node:test";
import assert from "node:assert/strict";
import {
  salesReport,
  contactHistory,
} from "../apps/server/modules/activity/report.js";

const event = (
  type: string,
  second: number,
  objects: Record<string, unknown>,
) => ({
  type,
  occurredAt: new Date(Date.UTC(2026, 1, 1, 0, 0, second)),
  objects,
});
const account = "buyer",
  contact = "bot";
const start = (at: number, source: string) =>
  event("bot.entered", at, { contact, source });
const checkout = (order: string) =>
  event("checkout.started", 10, { account, order });
const purchase = (order: string) =>
  event("purchase.confirmed", 20, { account, order, offer: "one" });
const link = event("account.linked", 5, { account, contact });
const unlink = event("account.unlinked", 15, { account, contact });

await test("late entries use fact time, a broken link cannot move an order and authenticated direct visits stand alone", () => {
  const { orders, uniqueStarts } = salesReport(
    [
      start(6, "middle"),
      checkout("early"),
      link,
      purchase("early"),
      checkout("linked"),
      purchase("linked"),
      purchase("linked"),
      checkout("broken"),
      unlink,
      link,
      purchase("broken"),
      start(1, "first"),
      start(9, "last"),
      event("offer.opened", 8, { linkSource: "guest", offer: "one" }),
      event("offer.opened", 7, {
        account: "direct",
        linkSource: "post",
        offer: "one",
      }),
      event("checkout.started", 8, { account: "direct", order: "site" }),
      event("purchase.confirmed", 9, {
        account: "direct",
        order: "site",
        offer: "one",
      }),
    ],
    new Set(),
  );
  assert.equal(uniqueStarts, 1);
  assert.deepEqual(
    orders.map((o) => [o.order, o.first, o.last]),
    [
      ["early", null, null],
      ["linked", "first", "last"],
      ["broken", null, null],
      ["site", "post", "post"],
    ],
  );
  assert.equal(
    salesReport(
      [
        link,
        start(2, "video"),
        checkout("paid"),
        start(11, "other"),
        purchase("paid"),
      ],
      new Set(),
    ).orders[0]?.last,
    null,
  );
});

await test("club groups use the first paid month, count renewals once and check current membership independently of refunds", () => {
  const join = (order: string, buyer: string, month: number) => ({
    ...purchase(order),
    occurredAt: new Date(Date.UTC(2026, month, 1)),
    objects: { account: buyer, order, targets: [{ kind: "club", id: "club" }] },
  });
  const events = [
    purchase("course"),
    join("a", account, 1),
    join("b", account, 2),
    join("c", "left", 1),
    join("d", "new", 2),
    event("payment.confirmed", 1, { order: "a", payment: "pay" }),
    event("refund.confirmed", 1, { order: "c", payment: "ref" }),
    event("refund.confirmed", 1, { order: "c", payment: "ref" }),
  ];
  const report = salesReport(events, new Set([account, "new"]));
  assert.equal(report.orders.length, 5);
  assert.equal(report.refunds, 1);
  assert.equal(report.repeatPayments, 1);
  assert.deepEqual(report.cohorts, [
    { month: "2026-02", buyers: 2, active: 1, repeatBuyers: 1 },
    { month: "2026-03", buyers: 1, active: 1, repeatBuyers: 0 },
  ]);
});

await test("re-registration updates a choice, clicks and file deliveries never imply attendance or opens", () => {
  const workshop = "may";
  const sign = event("workshop.registered", 2, {
    contact,
    workshop,
    choice: "live",
  });
  const { workshops, materialsDelivered, lessonOpens, bySource } = salesReport(
    [
      start(1, "a"),
      start(2, "a"),
      start(3, "b"),
      sign,
      link,
      event("workshop.changed", 6, { account, workshop, choice: "replay" }),
      event("workshop.replay_clicked", 7, { account, workshop }),
      event("delivery.delivered", 6, { contact, kind: "material" }),
    ],
    new Set(),
  );
  assert.deepEqual(workshops, [
    {
      workshop,
      registrations: 1,
      botRegistrations: 1,
      siteRegistrations: 0,
      siteLiveClicks: 0,
      botLiveClicks: 0,
      botReplayClicks: 0,
      siteReplayClicks: 1,
      live: 0,
      replay: 1,
      liveClicks: 0,
      replayClicks: 1,
      offerClicks: 0,
      attendees: null,
      viewers: null,
    },
  ]);
  assert.equal(materialsDelivered, 1);
  assert.equal(lessonOpens, 0);
  assert.deepEqual(bySource, [
    { source: "a", uniqueStarts: 1, offerOpens: 0 },
    { source: "b", uniqueStarts: 1, offerOpens: 0 },
  ]);
});

await test("contact history follows confirmed intervals, excluding other accounts and purchases during replacement", () => {
  const events = [
    start(1, "a"),
    link,
    checkout("linked"),
    purchase("linked"),
    checkout("broken"),
    unlink,
    event("account.linked", 16, { account, contact: "replacement" }),
    purchase("broken"),
    event("lesson.opened", 21, { account }),
    start(22, "b"),
  ];
  assert.deepEqual(
    contactHistory(events, contact).map((e) => e.type),
    [
      "bot.entered",
      "account.linked",
      "checkout.started",
      "purchase.confirmed",
      "checkout.started",
      "account.unlinked",
      "bot.entered",
    ],
  );
  assert.equal(
    contactHistory(events, "replacement").some(
      (e) => e.type === "purchase.confirmed",
    ),
    false,
  );
});

await test("anonymous bot registrations stay separate from site accounts until confirmed and keep their original channel", () => {
  const workshop = "march";
  const events = [
    event("workshop.registered", 1, { workshop, contact, choice: "live" }),
    event("workshop.registered", 2, { workshop, account, choice: "replay" }),
    event("workshop.live_clicked", 3, { workshop, contact }),
    event("workshop.replay_clicked", 4, { workshop, account }),
  ];
  const session = salesReport(events, new Set()).workshops[0]!;
  assert.equal(session.registrations, 2);
  assert.equal(session.botRegistrations, 1);
  assert.equal(session.siteRegistrations, 1);
  assert.equal(session.botLiveClicks, 1);
  assert.equal(session.siteReplayClicks, 1);
  const linked = salesReport([...events, link], new Set()).workshops[0]!;
  assert.equal(linked.registrations, 1);
  assert.equal(linked.botRegistrations, 1);
  assert.equal(linked.siteRegistrations, 0);
});

await test("changing a bot registration after unlink keeps its original registration", () => {
  const workshop = "march";
  const { workshops } = salesReport(
    [
      link,
      event("workshop.registered", 6, { workshop, contact, choice: "live" }),
      unlink,
      event("workshop.changed", 16, { workshop, contact, choice: "replay" }),
    ],
    new Set(),
  );
  const row = workshops[0]!;
  assert.equal(row.registrations, 1);
  assert.equal(row.botRegistrations, 1);
  assert.equal(row.live, 0);
  assert.equal(row.replay, 1);
});

await test("a bot registration between bindings follows the next verified account", () => {
  const workshop = "march";
  const next = "second";
  const { workshops } = salesReport(
    [
      link,
      unlink,
      event("workshop.registered", 16, { workshop, contact, choice: "live" }),
      event("account.linked", 17, { account: next, contact }),
      event("workshop.changed", 18, {
        workshop,
        account: next,
        choice: "replay",
      }),
    ],
    new Set(),
  );
  const row = workshops[0]!;
  assert.equal(row.registrations, 1);
  assert.equal(row.botRegistrations, 1);
  assert.equal(row.siteRegistrations, 0);
  assert.equal(row.replay, 1);
});

await test("a cancelled registration leaves the report, and a new one counts by its own channel", () => {
  const workshop = "march";
  const joined = event("workshop.registered", 1, {
    workshop,
    contact,
    choice: "live",
  });
  const cancelled = event("workshop.cancelled", 7, { workshop, account });
  const row = (events: Parameters<typeof salesReport>[0]) => {
    const w = salesReport(events, new Set()).workshops[0]!;
    return [
      w.registrations,
      w.botRegistrations,
      w.siteRegistrations,
      w.live,
      w.replay,
    ];
  };
  assert.deepEqual(
    row([joined, event("workshop.cancelled", 2, { workshop, contact })]),
    [0, 0, 0, 0, 0],
  );
  // Registered in the bot, linked and then cancelled on the site.
  assert.deepEqual(row([joined, link, cancelled]), [0, 0, 0, 0, 0]);
  const again = event("workshop.registered", 8, {
    workshop,
    account,
    choice: "replay",
  });
  assert.deepEqual(row([joined, link, cancelled, again]), [1, 0, 1, 0, 1]);
});
