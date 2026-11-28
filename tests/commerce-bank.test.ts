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

await test("a reversed authorization releases the payment attempt", async (t) => {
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
  assert.deepEqual(result, [
    { id, external: "1", amount: 0, status: "failed" },
  ]);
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
    ["11", "12"].map((external) => ({
      id,
      external,
      amount: 36000,
      status: "paid",
    })),
  );
});
