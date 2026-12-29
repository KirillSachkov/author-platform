import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { notice } from "../apps/server/modules/commerce/adapters/bank.js";
import {
  bankDispatcher,
  type TrustedRequest,
} from "../apps/server/modules/commerce/adapters/bank-trust.js";

const signedBankReply = (v: Record<string, unknown>) => ({
  ...v,
  Token: createHash("sha256")
    .update(
      Object.entries({ ...v, Password: "fixture-password" })
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([, x]) => String(x))
        .join(""),
    )
    .digest("hex"),
});

await test("a signed fiscal receipt identifies its payment without confirming the charge", () => {
  process.env.TBANK_TERMINAL = "terminal-test";
  process.env.TBANK_PASSWORD = "fixture-password";
  const id = "0845ab6d-83d3-49ae-a45b-6a17cda5eaee";
  const payload = {
    Amount: 36000,
    ErrorCode: "0",
    FiscalDocumentNumber: 754980,
    OrderId: id,
    PaymentId: "754980",
    Status: "RECEIPT",
    Success: true,
    TerminalKey: "terminal-test",
    Type: 1,
    Url: "https://fiscal.example.test/check/754980",
  };
  const { Token: token } = signedBankReply(payload);
  assert.deepEqual(
    notice(
      "tbank",
      JSON.stringify({ ...payload, Token: token }),
      new Headers(),
    ),
    {
      id,
      external: "754980",
      amount: 36000,
      status: "receipt",
      receipt: {
        kind: "payment",
        status: "issued",
        id: "754980",
        url: "https://fiscal.example.test/check/754980",
      },
    },
  );
  assert.equal(
    notice(
      "tbank",
      JSON.stringify({ ...payload, FiscalDocumentNumber: 3456, Token: token }),
      new Headers(),
    ),
    undefined,
  );
});

await test("a reversal resolves its payment ID while an incomplete order lookup requires retry", async (t) => {
  process.env.TBANK_TERMINAL = "terminal-test";
  process.env.TBANK_PASSWORD = "fixture-password";
  const id = "0845ab6d-83d3-49ae-a45b-6a17cda5eaee";
  t.mock.method(globalThis, "fetch", () =>
    Response.json({
      Success: true,
      TerminalKey: "terminal-test",
      OrderId: id,
      PaymentId: "1",
      Amount: 0,
      Status: "REVERSED",
    }),
  );
  const { reconcile } =
    await import("../apps/server/modules/commerce/adapters/bank.js");
  const result = await reconcile({
    id,
    order_id: id,
    connection: "tbank",
    external_id: "1",
    status: "authorized",
    amount: 36000,
    method: "card",
    payment_url: null,
  });
  assert.deepEqual(result, {
    retry: true,
    states: [{ id, external: "1", amount: 0, status: "failed" }],
  });
});

await test("reconciliation after lost Init verifies every payment returned by CheckOrder", async (t) => {
  const id = "0845ab6d-83d3-49ae-a45b-6a17cda5eaee";
  process.env.TBANK_TERMINAL = "terminal-test";
  process.env.TBANK_PASSWORD = "fixture-password";
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    assert.equal(typeof init.body, "string");
    const fields = JSON.parse(init.body as string) as { PaymentId: string };
    const common = { Success: true, TerminalKey: "terminal-test", OrderId: id };
    return Response.json(
      url.endsWith("/CheckOrder")
        ? { ...common, Payments: [{ PaymentId: 11 }, { PaymentId: 12 }] }
        : {
            ...common,
            PaymentId: fields.PaymentId,
            Status: "CONFIRMED",
            Amount: 36000,
          },
    );
  });
  const { reconcile } =
    await import("../apps/server/modules/commerce/adapters/bank.js");
  assert.deepEqual(
    await reconcile({
      id,
      order_id: id,
      connection: "tbank",
      method: "card",
      amount: 36000,
      status: "unknown",
      external_id: null,
      payment_url: null,
    }),
    {
      retry: false,
      states: ["11", "12"].map((external) => ({
        id,
        external,
        amount: 36000,
        status: "paid",
      })),
    },
  );
});

await test("a confirmed attempt discovers a later charge while another state is unavailable", async (t) => {
  const id = crypto.randomUUID();
  process.env.TBANK_TERMINAL = "terminal-test";
  process.env.TBANK_PASSWORD = "fixture-password";
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    const fields = JSON.parse(init.body as string) as { PaymentId: string };
    const common = { TerminalKey: "terminal-test", Success: true, OrderId: id };
    if (url.endsWith("/CheckOrder"))
      return Response.json({
        ...common,
        Payments: [{ PaymentId: "1" }, { PaymentId: "2" }, { PaymentId: "3" }],
      });
    if (fields.PaymentId === "2") return new Response(null, { status: 503 });
    return Response.json({
      ...common,
      PaymentId: fields.PaymentId,
      Amount: 100,
      Status: "CONFIRMED",
    });
  });
  const { reconcile } =
    await import("../apps/server/modules/commerce/adapters/bank.js");
  const attempt = {
    id,
    order_id: id,
    method: "card",
    connection: "tbank" as const,
    amount: 100,
    status: "paid",
    payment_url: null,
    external_id: "1",
  };
  assert.deepEqual(await reconcile(attempt), {
    states: ["1", "3"].map((external) => ({
      id,
      external,
      amount: 100,
      status: "paid",
    })),
    retry: true,
    unavailable: ["2"],
  });
});

await test("a signed confirmation supplies the parent payment's rebill reference", () => {
  const fields = {
    Amount: 41000,
    OrderId: "0845ab6d-83d3-49ae-a45b-6a17cda5eaee",
    PaymentId: "410",
    Status: "CONFIRMED",
    Success: true,
    TerminalKey: "terminal-test",
    RebillId: "441",
  };
  process.env.TBANK_TERMINAL = fields.TerminalKey;
  process.env.TBANK_PASSWORD = "fixture-password";
  const signed = Object.entries({
    ...fields,
    Password: "fixture-password",
  }).sort(([a], [b]) => a.localeCompare(b, "en", { caseFirst: "upper" }));
  const token = createHash("sha256")
    .update(signed.map(([, v]) => String(v)).join(""))
    .digest("hex");
  assert.deepEqual(
    notice("tbank", JSON.stringify({ ...fields, Token: token }), new Headers()),
    {
      id: fields.OrderId,
      external: "410",
      amount: 41000,
      status: "paid",
      rebill: "441",
    },
  );
});

await test("a different terminal cannot query or cancel the original payment", async (t) => {
  process.env.TBANK_TERMINAL = "replacement";
  process.env.TBANK_PASSWORD = "fixture-password";
  const calls = t.mock.method(globalThis, "fetch", () => Response.json({}));
  const { cancelPayment, refundedState } =
    await import("../apps/server/modules/commerce/adapters/bank.js");
  const payment = {
    connection: "tbank" as const,
    terminal: "original",
    receipt_contact: null,
    external_id: "1",
    attempt_id: crypto.randomUUID(),
    request_id: crypto.randomUUID(),
    amount: 100,
    email: "reader@example.test",
    title: "Клуб",
  };
  assert.equal(await refundedState(payment), false);
  assert.equal(await cancelPayment(payment), "pending");
  assert.equal(calls.mock.callCount(), 0);
  calls.mock.mockImplementation((url) => {
    assert.equal(typeof url, "string");
    assert.ok(typeof url === "string" && url.endsWith("/GetState"));
    return Promise.resolve(
      Response.json({
        TerminalKey: "replacement",
        OrderId: crypto.randomUUID(),
        Success: true,
        Status: "CONFIRMED",
        Amount: 100,
        PaymentId: "1",
      }),
    );
  });
  assert.equal(await cancelPayment({ ...payment, terminal: null }), "pending");
  assert.equal(calls.mock.callCount(), 1);
});

await test("an unusable optional binding preserves a signed payment", () => {
  process.env.TBANK_TERMINAL = "original";
  process.env.TBANK_PASSWORD = "fixture-password";
  for (const RebillId of ["", 0, "0"]) {
    const fields = {
      OrderId: crypto.randomUUID(),
      Amount: 100,
      PaymentId: "123",
      Status: "CONFIRMED",
      TerminalKey: "original",
      Success: true,
      RebillId,
    };
    assert.deepEqual(
      notice("tbank", JSON.stringify(signedBankReply(fields)), new Headers()),
      { id: fields.OrderId, external: "123", amount: 100, status: "paid" },
    );
  }
});

await test("a lookup binds only a signed record for the requested order, terminal and payment", async (t) => {
  const id = crypto.randomUUID();
  process.env.TBANK_TERMINAL = "original";
  process.env.TBANK_PASSWORD = "fixture-password";
  const attempt = {
    id,
    order_id: id,
    terminal: "original",
    amount: 100,
    external_id: "123",
    connection: "tbank" as const,
    method: "card-parent",
    status: "unknown",
    payment_url: null,
  };
  const { reconcile } =
    await import("../apps/server/modules/commerce/adapters/bank.js");
  const fields = {
    OrderId: id,
    TerminalKey: "original",
    PaymentId: "123",
    Amount: 100,
    Success: true,
    Status: "CONFIRMED",
    RebillId: "456",
  };
  let record: Record<string, unknown> = fields;
  t.mock.method(globalThis, "fetch", (url: string) =>
    Response.json(
      url.endsWith("/CheckOrder")
        ? {
            TerminalKey: "original",
            OrderId: id,
            Success: true,
            Payments: [{ PaymentId: "123" }],
          }
        : record,
    ),
  );
  const payment = { id, external: "123", amount: 100, status: "paid" };
  assert.deepEqual(await reconcile(attempt), {
    states: [payment],
    retry: false,
  });
  record = signedBankReply(fields);
  assert.deepEqual(await reconcile(attempt), {
    states: [{ ...payment, rebill: "456" }],
    retry: false,
  });
  record = { ...record, RebillId: "457" };
  assert.deepEqual(await reconcile(attempt), {
    states: [payment],
    retry: false,
  });
  for (const wrong of [
    { TerminalKey: "other" },
    { OrderId: crypto.randomUUID() },
    { PaymentId: "789" },
  ]) {
    record = signedBankReply({ ...fields, ...wrong });
    assert.deepEqual(await reconcile(attempt), {
      states: [],
      retry: true,
      unavailable: ["123"],
    });
  }
});

await test("GetState error 335 cannot settle a discovered payment even after the original expires", async (t) => {
  const id = crypto.randomUUID();
  process.env.TBANK_TERMINAL = "original";
  process.env.TBANK_PASSWORD = "fixture-password";
  const attempt = {
    id,
    order_id: id,
    terminal: "original",
    amount: 100,
    external_id: "123",
    connection: "tbank" as const,
    method: "card-renewal",
    status: "unknown",
    payment_url: null,
  };
  let status = "NEW";
  t.mock.method(globalThis, "fetch", (url: string, options: RequestInit) => {
    const body = JSON.parse(options.body as string) as { PaymentId: string };
    const fields = { OrderId: id, TerminalKey: "original" };
    return Response.json(
      url.endsWith("/CheckOrder")
        ? {
            ...fields,
            Success: true,
            Payments: [{ PaymentId: "123" }, { PaymentId: "456" }],
          }
        : body.PaymentId === "456"
          ? { ...fields, PaymentId: "456", Success: false, ErrorCode: "335" }
          : {
              ...fields,
              PaymentId: "123",
              Amount: 100,
              Status: status,
              Success: true,
            },
    );
  });
  const { reconcile } =
    await import("../apps/server/modules/commerce/adapters/bank.js");
  assert.deepEqual(await reconcile(attempt), {
    states: [{ id, external: "123", amount: 100, status: "pending" }],
    retry: true,
    unavailable: ["456"],
  });
  status = "DEADLINE_EXPIRED";
  assert.deepEqual(await reconcile(attempt), {
    states: [
      { id, external: "123", amount: 100, status: "failed", expired: true },
    ],
    retry: true,
    unavailable: ["456"],
  });
  // Another card may still be tried on the form of a purchase. A renewal has no form.
  status = "AUTH_FAIL";
  assert.deepEqual(await reconcile({ ...attempt, method: "card" }), {
    states: [
      { id, external: "123", amount: 100, status: "pending", declined: true },
    ],
    retry: true,
    unavailable: ["456"],
  });
  assert.deepEqual(await reconcile({ ...attempt, method: "card-renewal" }), {
    states: [],
    retry: true,
    unavailable: ["123", "456"],
  });
});

await test("authorization in progress blocks a second charge without establishing a card binding", () => {
  process.env.TBANK_TERMINAL = "terminal-test";
  process.env.TBANK_PASSWORD = "fixture-password";
  const id = crypto.randomUUID();
  for (const Status of [
    "AUTHORIZING",
    "PREAUTHORIZING",
    "PAY_CHECKING",
    "3DS_CHECKING",
    "3DS_CHECKED",
    "CONFIRM_CHECKING",
    "REVERSING",
  ]) {
    const payload = {
      Amount: 36000,
      OrderId: id,
      PaymentId: "123",
      RebillId: "456",
      Status,
      Success: true,
      TerminalKey: "terminal-test",
    };
    assert.deepEqual(
      notice("tbank", JSON.stringify(signedBankReply(payload)), new Headers()),
      { id, external: "123", amount: 36000, status: "authorized" },
      Status,
    );
  }
});

await test("T-Bank uses only the chosen receipt contact on payment, renewal and refund", async (t) => {
  const { initialize, cancelPayment } =
    await import("../apps/server/modules/commerce/adapters/bank.js");
  process.env.TBANK_TERMINAL = "sandbox";
  process.env.TBANK_PASSWORD = "fixture-password";
  process.env.TBANK_URL = "https://bank.invalid/v2";
  process.env.TBANK_RECEIPT_TAXATION = "usn_income";
  process.env.TBANK_RECEIPT_TAX = "none";
  const id = crypto.randomUUID();
  const amount = 17000;
  const calls: { path: string; receipt: Record<string, unknown> }[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    assert.ok(typeof init.body === "string");
    const body = JSON.parse(init.body) as { Receipt: Record<string, unknown> };
    const path = new URL(url).pathname;
    assert.equal((init as TrustedRequest).dispatcher, bankDispatcher);
    calls.push({ path, receipt: body.Receipt });
    return Response.json({
      TerminalKey: "sandbox",
      Success: true,
      OrderId: id,
      Amount: amount,
      PaymentId: "61",
      PaymentURL: "https://bank.invalid/pay",
      Status: "REFUNDED",
      ErrorCode: "0",
      OriginalAmount: amount,
      NewAmount: 0,
    });
  });
  const sale = {
    binding_customer: crypto.randomUUID(),
    id,
    amount,
    order_id: crypto.randomUUID(),
    title: "Клуб",
    connection: "tbank" as const,
    method: "card-parent",
    terminal: "sandbox",
    status: "pending",
    payment_url: null,
    external_id: null,
    email: "login@example.test",
    receipt_contact: "+12025550129",
  };
  await initialize(sale);
  await initialize({ ...sale, method: "card-renewal" });
  assert.equal(
    await cancelPayment({
      ...sale,
      attempt_id: id,
      external_id: "61",
      request_id: crypto.randomUUID(),
    }),
    "confirmed",
  );
  assert.deepEqual(
    calls.map((c) => c.path),
    ["/v2/Init", "/v2/Init", "/v2/Cancel"],
  );
  for (const { receipt } of calls) {
    assert.equal(receipt.Phone, sale.receipt_contact);
    assert.ok(!("Email" in receipt));
    assert.equal(receipt.Taxation, "usn_income");
    assert.deepEqual(
      (receipt.Items as { MeasurementUnit: string }[]).map(
        (item) => item.MeasurementUnit,
      ),
      ["шт"],
    );
  }
  const corrected = {
    ...sale,
    method: "card",
    receipt_contact: "receipt@example.test",
  };
  await initialize(corrected);
  assert.equal(calls.at(-1)?.receipt.Email, corrected.receipt_contact);
  assert.ok(!("Phone" in calls.at(-1)!.receipt));
  await initialize({ ...sale, receipt_contact: null });
  assert.equal(calls.at(-1)?.receipt.Email, sale.email);
  const submitted = calls.length;
  await assert.rejects(
    initialize({ ...sale, email: null, receipt_contact: null }),
  );
  assert.equal(calls.length, submitted);
});

await test("only a signed card identity can join mandates and only a masked suffix can be retained", () => {
  process.env.TBANK_TERMINAL = "terminal-test";
  process.env.TBANK_PASSWORD = "fixture-password";
  const values = {
    Amount: 1300,
    PaymentId: "923",
    OrderId: crypto.randomUUID(),
    Status: "CONFIRMED",
    Success: true,
    RebillId: "547811",
    CardId: "1512342323",
    Pan: "400000******4321",
    TerminalKey: "terminal-test",
  };
  const parse = (fields: unknown) =>
    notice("tbank", JSON.stringify(fields), new Headers());
  const signed = signedBankReply(values);
  const event = parse(signed);
  assert.ok(event && "card" in event && event.card);
  const details = event.card;
  assert.equal(details?.last4, "4321");
  assert.match(details?.key ?? "", /^[a-f0-9]{64}$/);
  assert.ok(
    !JSON.stringify(event).includes(values.Pan) &&
      !JSON.stringify(event).includes(values.CardId),
  );
  assert.equal(parse({ ...signed, CardId: "301" }), undefined);
  const cardOnly: Record<string, unknown> = { ...values };
  delete cardOnly.RebillId;
  const identity = parse(signedBankReply(cardOnly));
  assert.ok(identity && "card" in identity && !("rebill" in identity));
  assert.deepEqual(identity.card, details);
  const unmasked = parse(signedBankReply({ ...values, Pan: "unmasked" }));
  assert.ok(unmasked && "card" in unmasked);
  assert.deepEqual(unmasked.card, { key: details?.key });
});

await test("only the paid parent can recover its isolated bank binding after a lost callback", async (t) => {
  const { initialize, reconcile } =
    await import("../apps/server/modules/commerce/adapters/bank.js");
  process.env.TBANK_TERMINAL = "demo";
  process.env.TBANK_PASSWORD = "fixture-password";
  const a = {
    id: crypto.randomUUID(),
    needs_binding: true,
    binding_customer: crypto.randomUUID(),
    order_id: crypto.randomUUID(),
    method: "card-parent",
    terminal: "demo",
    connection: "tbank" as const,
    amount: 12500,
    status: "pending",
    payment_url: null,
    external_id: "41",
    email: "student@example.test",
    title: "Клуб",
    receipt_contact: null,
  };
  const payment = {
    TerminalKey: a.terminal,
    Success: true,
    OrderId: a.id,
    Amount: a.amount,
    PaymentId: "41",
    Status: "CONFIRMED",
  };
  const card = {
    CardId: "33",
    RebillId: "678",
    Status: "A",
    Pan: "555555******1234",
  };
  let cards: unknown = [card];
  let ids = ["41"];
  let calls = 0;
  let customer: unknown;
  let state: Record<string, unknown> = payment;
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    assert.ok(typeof init.body === "string");
    const req = JSON.parse(init.body) as {
      CustomerKey?: string;
      PaymentId?: string;
    };
    if (url.endsWith("/Init")) {
      customer = req.CustomerKey;
      return Response.json({
        ...payment,
        PaymentURL: "https://bank.example.test/",
      });
    }
    if (url.endsWith("/CheckOrder"))
      return Response.json({
        ...payment,
        Payments: ids.map((PaymentId) => ({ PaymentId })),
      });
    if (url.endsWith("/GetCardList")) {
      assert.equal(req.CustomerKey, a.binding_customer);
      calls++;
      return Response.json(cards);
    }
    return Response.json({ ...state, PaymentId: req.PaymentId });
  });
  await initialize(a);
  assert.equal(customer, a.binding_customer);
  async function recovered(
    attempt: Omit<typeof a, "binding_customer"> & {
      binding_customer?: string | null;
    } = a,
  ) {
    const result = await reconcile(attempt);
    assert.ok(result && result !== "missing");
    assert.equal(result.states[0]?.status, "paid");
    return result.states[0];
  }
  const ok = await recovered();
  assert.equal(ok.rebill, "678");
  assert.equal(ok.card?.last4, "1234");
  assert.ok(ok.card?.key && !JSON.stringify(ok).includes(card.Pan));
  for (cards of [
    [],
    [card, card],
    [{ ...card, Status: "D" }],
    [{ ...card, RebillId: 0 }],
    [{ ...card, CardId: null }],
    { Success: false },
  ]) {
    assert.equal((await recovered()).rebill, undefined);
  }
  cards = [card];
  state = { ...payment, CardId: "42" };
  assert.equal((await recovered()).rebill, undefined);
  state = { ...payment, CustomerKey: "other" };
  assert.equal((await recovered()).rebill, undefined);
  state = payment;
  const before = calls;
  assert.equal(
    (await recovered({ ...a, binding_customer: null })).rebill,
    undefined,
  );
  assert.equal((await recovered({ ...a, method: "card" })).rebill, undefined);
  ids = ["41", "42"];
  assert.equal((await recovered()).rebill, undefined);
  assert.equal(calls, before);
});

await test("intermediate failures and incomplete refunds request reconciliation, never payment or binding", () => {
  process.env.TBANK_TERMINAL = "demo";
  process.env.TBANK_PASSWORD = "fixture-password";
  const id = crypto.randomUUID();
  for (const Status of [
    "AUTH_FAIL",
    "REFUNDING",
    "PARTIAL_REFUNDED",
    "PARTIAL_REVERSED",
  ]) {
    const fields = {
      TerminalKey: "demo",
      Status,
      OrderId: id,
      Amount: 500,
      PaymentId: "41",
      Success: Status !== "AUTH_FAIL",
      ErrorCode: Status === "AUTH_FAIL" ? "1051" : "0",
      RebillId: "678",
    };
    const signed = signedBankReply(fields);
    assert.deepEqual(notice("tbank", JSON.stringify(signed), new Headers()), {
      id,
      external: "41",
      amount: 500,
      status: "review",
    });
    assert.equal(
      notice(
        "tbank",
        JSON.stringify({ ...signed, Amount: 700 }),
        new Headers(),
      ),
      undefined,
    );
  }
});

await test("only a form that nobody has tried to pay is closed at the bank", async (t) => {
  const id = crypto.randomUUID();
  process.env.TBANK_TERMINAL = "original";
  process.env.TBANK_PASSWORD = "fixture-password";
  const attempt = {
    id,
    order_id: id,
    terminal: "original",
    amount: 100,
    external_id: "123",
    connection: "tbank" as const,
    method: "card-parent",
    status: "pending",
    payment_url: "https://bank.example.test/form",
  };
  let form: Record<string, unknown> = {};
  const sent: Record<string, unknown>[] = [];
  t.mock.method(globalThis, "fetch", (url: string, options: RequestInit) => {
    if (url.endsWith("/Cancel")) {
      sent.push(JSON.parse(options.body as string) as Record<string, unknown>);
      return Response.json({}, { status: 503 });
    }
    return Response.json({
      OrderId: id,
      TerminalKey: "original",
      PaymentId: "123",
      Amount: 100,
      Success: true,
      ...form,
    });
  });
  const { closeUnpaid } =
    await import("../apps/server/modules/commerce/adapters/bank.js");
  const closes = async (state: object, change: object = {}) => {
    form = { ...state };
    sent.length = 0;
    let ended = 0;
    await closeUnpaid({ ...attempt, ...change }, () => {
      ended++;
      return Promise.resolve();
    });
    assert.equal(ended, sent.length);
    return sent.length;
  };
  for (const Status of ["NEW", "FORM_SHOWED"]) {
    assert.equal(await closes({ Status }), 1);
    assert.equal(sent[0]?.PaymentId, "123");
  }
  for (const Status of [
    "AUTH_FAIL",
    "AUTHORIZING",
    "3DS_CHECKING",
    "AUTHORIZED",
    "CONFIRMED",
    "REFUNDED",
    "DEADLINE_EXPIRED",
    "CANCELED",
  ])
    assert.equal(await closes({ Status }), 0, Status);
  const open = { Status: "NEW" };
  for (const wrong of [
    { OrderId: crypto.randomUUID() },
    { PaymentId: "456" },
    { Amount: 101 },
    { TerminalKey: "another" },
    { Success: false },
  ])
    assert.equal(await closes({ ...open, ...wrong }), 0);
  for (const change of [
    { external_id: null },
    { terminal: "another" },
    { connection: "test" as const },
    { discovered: ["123", "456"] },
  ])
    assert.equal(await closes(open, change), 0);
});
