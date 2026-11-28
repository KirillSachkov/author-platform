import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { notice } from "../apps/server/modules/commerce/adapters/bank.js";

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
  const values = Object.entries({ ...payload, Password: "fixture-password" })
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([, value]) => value);
  const token = createHash("sha256").update(values.join("")).digest("hex");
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
