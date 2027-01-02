import assert from "node:assert/strict";
import { createHmac, randomInt } from "node:crypto";
import {
  handleCommerce,
  handleSupport,
} from "../apps/server/modules/commerce/index.js";
import { coursesReady } from "../apps/server/modules/catalogue/index.js";
import { processPurchases } from "../apps/server/purchases.js";

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const { buyer, author, sales, hold, close, late, misfit } = JSON.parse(
  Buffer.concat(chunks).toString(),
);
const domain = "synthetic.payform.ru",
  sys = "stand",
  secret = "stand-only";
const origin = "https://school.example.test";
Object.assign(process.env, {
  PRODAMUS_DOMAIN: domain,
  PRODAMUS_SECRET: secret,
  PRODAMUS_SYS: sys,
  BANK_PUBLIC_ORIGIN: origin,
});
let links = 0,
  price;
globalThis.fetch = async (address, init) => {
  assert.equal(String(address), "https://" + domain + "/");
  const fields = new URLSearchParams(init.body);
  assert.equal(fields.get("products[0][price]"), price);
  assert.match(fields.get("link_expired"), /^\d\d\.\d\d\.\d{4} \d\d:\d\d$/);
  assert.equal(fields.get("available_payment_method_groups"), "world_payments");
  links++;
  return new Response("https://payform.ru/" + fields.get("order_id"));
};
async function call(path, cmd, code = 200, cookie = buyer) {
  const req = new Request(origin + "/api/v1/" + path, {
    method: cmd ? "POST" : "GET",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(cmd),
  });
  const response =
    path === "support"
      ? await handleSupport(req)
      : await handleCommerce(req, async () => null, coursesReady);
  assert.equal(
    response.status,
    code,
    path + " " + response.status + " expected " + code,
  );
  return response.json();
}
async function notify(id, external, sum, status, payment_status = "success") {
  const data = {
    currency: "rub",
    domain,
    order_id: external,
    order_num: id,
    payment_status,
    sum,
    sys,
  };
  const sign = createHmac("sha256", secret)
    .update(JSON.stringify(data))
    .digest("hex");
  const req = new Request(origin + "/integrations/payments/prodamus", {
    method: "POST",
    headers: { sign },
    body: new URLSearchParams(data),
  });
  const r = await handleCommerce(req, async () => null, coursesReady);
  assert.equal(r.status, status);
}
if (hold) {
  price = hold.price;
  const { url } = await call("commerce/attempts", hold.checkout);
  const sub = await call("commerce/subscription?agreements=1");
  if (sub) assert.equal(sub.foreignOrder, hold.checkout.order);
  console.log(new URL(url).pathname.slice(1));
} else if (close) {
  const cmd = {
    action: "verifyProdamus",
    outcome: "closed",
    attempt: close,
    amount: 36001,
    verified: true,
  };
  await call("support", cmd, 403);
  await call("support", cmd, 200, author);
  console.log("closed");
} else if (misfit) {
  // Money came, but not the sum of the order.
  const external = String(randomInt(10000000, 99999999));
  await notify(misfit.attempt, external, misfit.price, 400);
  console.log("misfit");
} else if (late) {
  // The link has run out, and the money comes after the order was let go.
  await notify(
    late.attempt,
    String(randomInt(10000000, 99999999)),
    late.price,
    200,
  );
  for (let i = 0; i < 6; i++) await processPurchases();
  console.log("late");
} else {
  for (const { checkout, refund, ...sale } of sales) {
    price = sale.price;
    const url = (await call("commerce/attempts", checkout)).url;
    const id = new URL(url).pathname.slice(1);
    const external = String(randomInt(10000000, 99999999));
    const state = async () =>
      (await call("commerce/orders/" + checkout.order + "/status")).state;
    assert.equal((await call("commerce/attempts", checkout)).url, url);
    const pending = (await call("commerce/orders?plans=2")).find(
      (o) => o.id === checkout.order,
    );
    assert.deepEqual(pending.methods, ["prodamus"]);
    await call("commerce/attempts", { ...checkout, connection: "tbank" }, 409);
    for (const end of ["order_canceled", "order_denied"])
      await notify(id, external, price, 200, end);
    assert.equal(await state(), "awaiting");
    await notify(id, external, "3.60", 400);
    assert.equal(await state(), "unknown");
    process.env.BANK_DISABLED_METHODS = "prodamus";
    await notify(id, external, price, 200);
    await notify(id, external, price, 200);
    delete process.env.BANK_DISABLED_METHODS;
    for (let i = 0; i < 6 && (await state()) !== "issued"; i++)
      await processPurchases();
    assert.equal(await state(), "issued");
    if (refund) {
      const review = {
        action: "verifyProdamus",
        outcome: "refunded",
        attempt: id,
        externalId: external,
        amount: Math.round(Number(price) * 100),
        verified: true,
      };
      await call("support", review, 403);
      await call("support", { ...review, amount: 1 }, 404, author);
      assert.equal(await state(), "issued");
      for (let i = 0; i < 2; i++) await call("support", review, 200, author);
      await notify(id, external, price, 200);
      assert.equal(await state(), "refunded");
    }
  }
  assert.equal(links, sales.length);
  console.log("payform passed");
}
