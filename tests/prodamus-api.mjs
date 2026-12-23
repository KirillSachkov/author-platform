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
const { buyer, author, sale, club, hold, close } = JSON.parse(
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
let links = 0;
globalThis.fetch = async (address, init) => {
  assert.equal(String(address), "https://" + domain + "/");
  const fields = new URLSearchParams(init.body);
  assert.equal(fields.get("products[0][price]"), "360.01");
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
async function notify(id, external, sum, status) {
  const data = {
    currency: "rub",
    domain,
    order_id: external,
    order_num: id,
    payment_status: "success",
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
  const { url } = await call("commerce/attempts", hold);
  const sub = await call("commerce/subscription?agreements=1");
  assert.equal(sub.foreignOrder, hold.order);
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
} else {
  for (const checkout of [sale, club]) {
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
    await notify(id, external, "360.00", 400);
    assert.equal(await state(), "awaiting");
    process.env.BANK_DISABLED_METHODS = "prodamus";
    await notify(id, external, "360.01", 200);
    await notify(id, external, "360.01", 200);
    delete process.env.BANK_DISABLED_METHODS;
    for (let i = 0; i < 6 && (await state()) !== "issued"; i++)
      await processPurchases();
    assert.equal(await state(), "issued");
    if (checkout === sale) {
      const review = {
        action: "verifyProdamus",
        outcome: "refunded",
        attempt: id,
        externalId: external,
        amount: 36001,
        verified: true,
      };
      await call("support", review, 403);
      await call("support", { ...review, amount: 1 }, 404, author);
      assert.equal(await state(), "issued");
      for (let i = 0; i < 2; i++) await call("support", review, 200, author);
      await notify(id, external, "360.01", 200);
      assert.equal(await state(), "refunded");
    }
  }
  assert.equal(links, 2);
  console.log("payform passed");
}
