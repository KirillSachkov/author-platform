import assert from "node:assert/strict";
import { clubControls, offerInput } from "../packages/contracts/commerce.js";
import test from "node:test";
import {
  clubEdition,
  clubAgreement,
  tariffAcceptance,
  acceptanceFor,
  renewalCalendar,
  reminderDisclosure,
  chargeReminder,
  permissionParts,
  renewalPermission,
  appliesTo,
} from "../packages/contracts/club-agreement.js";
import { clubId } from "../packages/contracts/club-id.js";

const current = {
  edition: 1,
  acceptance: "separate",
  plans: [
    { months: 1, recurring: true },
    { months: 6, recurring: false },
    { months: null, recurring: false },
  ],
  offer: "Условия вымышленного клуба",
  renewal: "Разрешение на повторные платежи",
  composition: "Доступ к библиотеке",
  limitations: "Только для участника",
  telegram: "Для беседы нужен Telegram",
  refund: "Можно обратиться за возвратом",
  seller: "Тестовый организатор",
  support: "operator@example.test",
} as const;
const club = {
  kind: "club",
  id: clubId,
  title: "Клуб",
  days: null,
  months: 1,
  recurring: true,
} as const;

await test("edition one always requires a separate acceptance and covers only its listed plans", () => {
  const edition = clubEdition.parse(current);
  assert.equal(appliesTo(edition, club), true);
  assert.equal(appliesTo(edition, { ...club, recurring: false }), false);
  assert.equal(appliesTo(edition, { ...club, months: 12 }), false);
  assert.equal(
    appliesTo(edition, { ...club, months: null, recurring: false }),
    true,
  );
  for (const change of [
    { acceptance: "payment" },
    { plans: [] },
    { plans: [{ months: null, recurring: true }] },
    { plans: [current.plans[0], current.plans[0]] },
    { offer: "  " },
    { renewal: undefined },
    { seller: "" },
    { support: "" },
    { refund: undefined },
    { limitations: " " },
    { telegram: "" },
  ])
    assert.equal(
      clubEdition.safeParse({ ...current, ...change }).success,
      false,
    );
  const payment = clubEdition.parse({
    ...current,
    edition: 2,
    acceptance: "payment",
  });
  assert.deepEqual(acceptanceFor(payment), {
    action: "pay",
    statement: "Оплачивая, принимаю оферту клуба",
  });
  assert.deepEqual(acceptanceFor(edition), {
    action: "accept",
    statement: "Принимаю оферту клуба",
  });
  for (const doc of [edition, payment])
    assert.deepEqual(acceptanceFor(doc, true), {
      action: "accept",
      statement: "Принимаю новый график и оферту клуба",
    });
});

await test("the calendar counts the current payment and clips each renewal independently at month end", () => {
  const plan = { ...club, discount: { regularAmount: 86000, periods: 4 } };
  const date = "2028-01-31";
  assert.deepEqual(renewalCalendar(plan, 54000, date), {
    nextDate: date,
    nextAmount: 54000,
    regularAmount: 86000,
    periods: 4,
    regularFrom: "2028-04-29",
  });
  const calendar = (periods: number | null) =>
    renewalCalendar(
      { ...plan, discount: { ...plan.discount, periods } },
      54000,
      date,
    );
  assert.equal(calendar(1)?.regularFrom, date);
  assert.equal(calendar(1)?.nextAmount, 86000);
  assert.equal(calendar(null)?.regularFrom, null);
  assert.equal(calendar(null)?.nextAmount, 54000);
  assert.equal(
    renewalCalendar({ ...plan, months: 12 }, 54000, "2028-02-29")?.regularFrom,
    "2031-02-28",
  );
  assert.equal(
    renewalCalendar({ ...club, recurring: false }, 54000, date),
    null,
  );
  assert.equal(
    renewalCalendar({ ...club, recurring: false, months: null }, 54000, null),
    null,
  );
  assert.equal(renewalCalendar(plan, 54000, null), undefined);
  assert.equal(calendar(2147483647), undefined);
  assert.equal(
    renewalCalendar(plan, 54000, "9999-09-20")?.regularFrom,
    "9999-12-20",
  );
  assert.equal(renewalCalendar(plan, 54000, "9999-09-20", true), undefined);
});

await test("a proposed club discount must fit the four-digit calendar before it can enter the catalogue", () => {
  const discountFor = (periods: number | null) =>
    offerInput.safeParse({
      title: "Клуб",
      amount: 54000,
      parts: [{ ...club, discount: { regularAmount: 86000, periods } }],
    });
  assert.ok(discountFor(120).success);
  assert.ok(discountFor(null).success);
  assert.equal(discountFor(2147483647).success, false);
});

await test("the buyer identifies a specific version, action, displayed amount and proof", () => {
  const proof = {
    id: "00000000-0000-4000-8000-000000000159",
    edition: 1,
    action: "accept",
    amount: 43000,
    digest: "a".repeat(64),
  };
  assert.deepEqual(clubAgreement.parse(proof), proof);
  for (const change of [
    { action: undefined },
    { action: "view" },
    { id: undefined },
    { amount: undefined },
    { digest: "old" },
    { edition: 0 },
    { consent: true },
  ]) {
    assert.equal(
      clubAgreement.safeParse({ ...proof, ...change }).success,
      false,
    );
  }
});

await test("changing a future tariff requires explicit acceptance and consent for that exact offer, amount and date", () => {
  const id = crypto.randomUUID(),
    offer = crypto.randomUUID();
  const proof = {
    id: crypto.randomUUID(),
    digest: "1".repeat(64),
    edition: 2,
    amount: 56000,
    action: "accept",
  };
  const consent = {
    mode: "recurring-card",
    offer,
    amount: 56000,
    nextDate: "2026-03-19",
  };
  const value = {
    id,
    offer,
    due: "2026-03-19T13:00:00.000Z",
    clubAgreement: proof,
    consent,
  };
  assert.deepEqual(tariffAcceptance.parse(value), value);
  for (const wrong of [
    { consent: undefined },
    { clubAgreement: undefined },
    { clubAgreement: { ...proof, action: "pay" } },
    { consent: { ...consent, amount: 62000 } },
    { consent: { ...consent, offer: id } },
    { consent: { ...consent, nextDate: "2026-03-20" } },
    {
      consent: {
        mode: "monthly-card",
        amount: 56000,
        nextDate: consent.nextDate,
      },
    },
  ]) {
    assert.equal(
      tariffAcceptance.safeParse({ ...value, ...wrong }).success,
      false,
    );
  }
});

await test("order controls expose a mandate reference and a masked suffix, not bank identifiers", () => {
  const binding = {
    parent: crypto.randomUUID(),
    last4: "0012",
    prohibited: false,
  };
  const view = {
    bindings: [binding],
  };
  assert.deepEqual(clubControls.parse(view), view);
  assert.equal(
    clubControls.safeParse({
      ...view,
      refundRequest: { number: 4, requestedAt: "2026-03-19T13:00:00.000Z" },
    }).success,
    false,
  );
  for (const change of [
    { last4: "unmasked" },
    { rebill: "7" },
    { cardKey: "secret" },
    { last4: "12345" },
  ])
    assert.equal(
      clubControls.safeParse({ ...view, bindings: [{ ...binding, ...change }] })
        .success,
      false,
    );
});

await test("automatic renewal announces the service channel and the cabinet fallback, not the receipt contact", () => {
  const chat = reminderDisclosure("telegram");
  assert.match(chat, /три дня.*Telegram/);
  assert.match(chat, /кабинете/);
  assert.doesNotMatch(chat, /почт|чек/);
  assert.match(reminderDisclosure("email"), /на почту/);
  assert.match(
    chargeReminder(74000, "2026-03-19T21:00:00Z"),
    /20 марта 2026\..*740\s₽/,
  );
});

await test("the consent names the sum and the period once, and the next charge below", () => {
  const due = "2027-02-27T21:30:00.000Z"; // 28 February in Moscow
  const said = (
    plan: Parameters<typeof renewalCalendar>[0],
    amount: number,
    change = false,
  ) => {
    const calendar = renewalCalendar(plan, amount, due.slice(0, 10), change);
    assert.ok(calendar);
    const parts = permissionParts(plan, calendar, due, change);
    assert.ok(parts);
    // Whatever the buyer can read about the permission is what gets recorded.
    assert.equal(
      renewalPermission(plan, calendar, due, change),
      `${parts.main}. ${parts.next}. ${parts.limits}`,
    );
    const plain = (text: string) => text.replaceAll("\u00a0", " ");
    return [plain(parts.main), plain(parts.next), parts.limits] as const;
  };
  const [main, next, limits] = said(club, 1000);
  assert.equal(
    main,
    "Разрешаю сохранить карту и списывать 10 ₽ в месяц за подписку",
  );
  assert.equal(next, "Следующее списание – 28 февраля 2027");
  assert.match(limits, /только для этой подписки и карты/);
  assert.match(limits, /когда банк подтвердит карту/);
  assert.match(limits, /Отключить[\s\S]*отвязать карту/);
  assert.match(said({ ...club, months: 3 }, 1000)[0], /10 ₽ каждые 3 месяца/);
  assert.match(said({ ...club, months: 12 }, 1000)[0], /10 ₽ в год за/);

  const stepped = (periods: number | null) => ({
    ...club,
    discount: { regularAmount: 2000, periods },
  });
  for (const [periods, schedule] of [
    [1, "С 28 февраля 2027 – 20 ₽ в месяц"],
    [2, "28 февраля 2027 – 10 ₽, с 28 марта 2027 – 20 ₽ в месяц"],
    [3, "С 28 февраля 2027 – 10 ₽ в месяц, с 28 апреля 2027 – 20 ₽ в месяц"],
    [
      null,
      "Следующее списание – 28 февраля 2027, 10 ₽. Скидка действует до перерыва в подписке, обычная цена – 20 ₽ в месяц",
    ],
  ] as const) {
    const [text, when] = said(stepped(periods), 1000);
    assert.equal(
      text,
      "Разрешаю сохранить карту и списывать плату за подписку каждый месяц",
    );
    assert.equal(when, schedule);
  }

  // A new price of a running subscription: the card is there already and every period is counted.
  const [changed, from, kept] = said(stepped(1), 1000, true);
  assert.equal(
    changed,
    "Разрешаю списывать плату за подписку с сохранённой карты каждый месяц",
  );
  assert.equal(from, "28 февраля 2027 – 10 ₽, с 28 марта 2027 – 20 ₽ в месяц");
  assert.doesNotMatch(kept, /сейчас платишь|банк подтвердит/);
  assert.equal(
    renewalPermission({ ...club, recurring: false }, null, due),
    null,
  );
});
