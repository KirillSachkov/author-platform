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
