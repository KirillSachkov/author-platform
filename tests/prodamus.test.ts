import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHmac } from "node:crypto";
import { methods, tariffCommand } from "../packages/contracts/commerce.js";
import {
  initialize,
  reconcile,
  cancelPayment,
  refundedState,
} from "../apps/server/modules/commerce/adapters/bank.js";
import { payformNotice } from "../apps/server/modules/commerce/adapters/prodamus.js";
import { enabledMethods } from "../apps/server/modules/commerce/adapters/methods.js";

const merchant = "synthetic.payform.ru";
const secret = "local-synthetic-provider-key";
const origin = "https://school.example.test";
const id = randomUUID();
const order = randomUUID();
Object.assign(process.env, {
  PRODAMUS_DOMAIN: merchant,
  PRODAMUS_SECRET: secret,
  PRODAMUS_SYS: "example",
  BANK_PUBLIC_ORIGIN: origin,
  TBANK_PASSWORD: "test",
  TBANK_TERMINAL: "local",
});
const connection = () => methods.parse("prodamus");

await test("foreign checkout requires a merchant and never appears for recurring cards", () => {
  assert.ok(enabledMethods().includes(connection()));
  const club = {
    kind: "club" as const,
    id: "00000000-0000-4000-8000-000000000040" as const,
    title: "Клуб",
    days: null,
    months: 1 as const,
  };
  assert.deepEqual(enabledMethods([club]), ["tbank"]);
  assert.ok(
    enabledMethods([{ ...club, recurring: false }]).includes(connection()),
  );
  const command = {
    id,
    amount: 36000,
    months: 1,
    recurring: true,
    notify: false,
    withPrepayment: true,
  };
  assert.ok(tariffCommand.safeParse(command).success);
  assert.ok(!tariffCommand.safeParse({ ...command, recurring: false }).success);
});
const attempt = () => ({
  id,
  order_id: order,
  connection: connection(),
  terminal: merchant,
  method: "foreign-card",
  status: "unknown",
  payment_url: null,
  external_id: null,
  amount: 36001,
  title: "Курс / тест",
  receipt_contact: "+79990000001",
  email: "account@example.test",
});
await test("signed Payform link is foreign only and preserves the receipt destination", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2030-12-30T21:05:00.000Z"),
  });
  const url = "https://payform.ru/abc/";
  const sent = t.mock.method(
    globalThis,
    "fetch",
    (address: string, init: RequestInit) => {
      assert.equal(String(address), "https://" + merchant + "/");
      assert.equal(init.redirect, "error");
      assert.ok(init.body instanceof URLSearchParams);
      const fields = init.body;
      assert.equal(fields.get("products[0][price]"), "360.01");
      assert.equal(fields.get("order_id"), id);
      assert.equal(fields.get("payments_limit"), "1");
      // A day later by Moscow time, as the provider writes dates.
      assert.equal(fields.get("link_expired"), "01.01.2031 00:05");
      assert.equal(
        fields.get("available_payment_method_groups"),
        "world_payments",
      );
      assert.equal(fields.get("customer_phone"), attempt().receipt_contact);
      assert.ok(!fields.has("customer_email"));
      assert.equal(
        fields.get("urlNotification"),
        origin + "/integrations/payments/prodamus",
      );
      assert.match(fields.get("signature") ?? "", /^[a-f0-9]{64}$/);
      return Promise.resolve(new Response(url));
    },
  );
  assert.deepEqual(await initialize(attempt()), { url, external: null });
  const refund = {
    ...attempt(),
    attempt_id: id,
    external_id: "42",
    request_id: randomUUID(),
  };
  assert.equal(await reconcile(attempt()), undefined);
  assert.equal(await refundedState(refund), false);
  assert.equal(await cancelPayment(refund), "pending");
  assert.equal(sent.mock.callCount(), 1);
  sent.mock.mockImplementation(() =>
    Promise.resolve(new Response("https://payform.ru.example.test/link")),
  );
  await assert.rejects(initialize(attempt()));
});
await test("only a signed final Payform success for this merchant in live RUB can settle", async (t) => {
  const log = t.mock.method(console, "error", () => undefined);
  const fields = {
    currency: "rub",
    domain: merchant,
    order_id: "1234",
    order_num: id,
    payment_status: "success",
    sum: "360.01",
    sys: "example",
  };
  const products = [{ name: "Тест / вариант", price: "360.01", quantity: "1" }];
  function callback(extra: Record<string, string> = {}, suffix = "") {
    const data = { ...fields, ...extra };
    const raw = JSON.stringify(
      Object.fromEntries(
        Object.entries({ ...data, products }).sort(([a], [b]) =>
          a < b ? -1 : 1,
        ),
      ),
    ).replaceAll("/", "\\/");
    const sign = createHmac("sha256", secret).update(raw).digest("hex");
    const body = new URLSearchParams(data);
    for (const [key, value] of Object.entries(products[0]!))
      body.append("products[0][" + key + "]", value);
    return payformNotice(
      new Request(origin, {
        method: "POST",
        body: body.toString() + suffix,
        headers: { sign, "content-type": "application/x-www-form-urlencoded" },
      }),
    );
  }
  assert.deepEqual(await callback(), {
    status: "paid",
    external: "1234",
    amount: 36001,
    id,
  });
  for (const change of [
    { sum: "360.001" },
    { sum: "0.00" },
    { domain: "other.payform.ru" },
    { sys: "other" },
    { currency: "usd" },
    { demo_mode: "1" },
  ])
    assert.deepEqual(await callback(change), { misfit: id });
  // No money is promised yet, so nothing is held.
  assert.deepEqual(await callback({ payment_status: "waiting" }), {
    misfit: undefined,
  });
  // A genuine notice that is refused may mean money without access: support finds it by number.
  assert.equal(log.mock.callCount(), 7);
  for (const { arguments: line } of log.mock.calls) {
    assert.match(line.join(" "), new RegExp(`${id}.*1234`));
    assert.doesNotMatch(line.join(" "), /@|\+7|payform\.ru/);
  }
  // Nothing was paid: a refusal would only make the provider repeat the notice.
  for (const payment_status of ["order_canceled", "order_denied"])
    assert.equal(await callback({ payment_status }), "noted");
  // The documented sample of a notice has no currency.
  const { currency, ...silent } = fields;
  assert.equal(currency, "rub");
  const sign = createHmac("sha256", secret)
    .update(JSON.stringify(silent))
    .digest("hex");
  const bare = (headers: Record<string, string>) =>
    payformNotice(
      new Request(origin, {
        method: "POST",
        body: new URLSearchParams(silent),
        headers,
      }),
    );
  assert.deepEqual(await bare({ sign }), {
    status: "paid",
    external: "1234",
    amount: 36001,
    id,
  });
  assert.equal(await bare({ sign: "0".repeat(64) }), undefined);
  assert.equal(log.mock.callCount(), 7, "an unsigned notice leaves no trace");
  assert.equal(await callback({}, "&sum=360.01"), undefined);
  assert.equal(await callback({}, "&extra=changed"), undefined);
});
import { supportCommand } from "../packages/contracts/support.js";
await test("recording a verified external refund requires an explicit full payment match", () => {
  const command = {
    action: "verifyProdamus",
    attempt: id,
    externalId: "124",
    amount: 36001,
    outcome: "refunded",
    verified: true,
  };
  assert.ok(supportCommand.safeParse(command).success);
  assert.ok(!supportCommand.safeParse({ ...command, verified: false }).success);
  assert.ok(
    !supportCommand.safeParse({ ...command, externalId: undefined }).success,
  );
});
