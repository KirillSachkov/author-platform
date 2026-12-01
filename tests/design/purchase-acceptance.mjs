// Browser evidence on the isolated design stand, using its controlled checkout and bank.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: Object.fromEntries(
    ["app", "fixture", "out", "tools"].map((name) => [
      name,
      { type: "string" },
    ]),
  ),
});
const { cookies, offers } = JSON.parse(await readFile(values.fixture, "utf8"));
const profile = await readFile(process.env.STAND_BANK_CONFIG_FILE, "utf8");
assert.match(profile, /^TEST_BANK_URL=http:\/\/api:9866\/test$/m);
const secret = profile.match(/^TEST_BANK_SECRET=([a-f0-9]+)$/m)[1];
const { chromium } = createRequire(join(values.tools, "package.json"))(
  "playwright",
);
const base = values.app;
async function api(path, cookie, body) {
  const r = await fetch(base + "/api/v1/commerce/" + path, {
    method: body ? "POST" : "GET",
    headers: { cookie, origin: base, "content-type": "application/json" },
    ...(body && { body: JSON.stringify(body) }),
  });
  assert.equal(r.status, 200, path);
  return r.json();
}
async function notify(url, amount, state) {
  const [, , id, reference] = new URL(url).pathname.split("/");
  const body = JSON.stringify({
    id,
    reference,
    amount,
    currency: "RUB",
    state,
  });
  const response = await fetch(base + "/integrations/payments/test", {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "x-payment-signature": createHmac("sha256", secret)
        .update(body)
        .digest("hex"),
    },
  });
  assert.equal(await response.text(), "OK");
}
const cookieJar = (cookie) =>
  cookie.split("; ").map((pair) => {
    const at = pair.indexOf("=");
    return { name: pair.slice(0, at), value: pair.slice(at + 1), url: base };
  });
await mkdir(values.out, { recursive: true });
const browser = await chromium.launch();
try {
  const {
    offers: [sale],
  } = await api("offers/" + offers.first, cookies.empty);
  const size = { width: 390, height: 844 };
  const context = await browser.newContext({
    viewport: size,
    recordVideo: { dir: values.out, size },
    locale: "ru-RU",
  });
  await context.addCookies(cookieJar(cookies.empty));
  await context.route("https://bank.example.test/**", (r) =>
    r.fulfill({
      contentType: "text/plain; charset=utf-8",
      body: "Тестовый банк",
    }),
  );
  const page = await context.newPage();
  const box = page.locator("[name=purchaseAcceptance]");
  const payment = page.locator(
    "form[data-offer] button[type=submit], form[data-order] button[type=submit]",
  );
  await page.goto(base + "/offers/" + offers.first);
  assert.equal(await box.isChecked(), false);
  await payment.click();
  await page.getByText("Подтверди принятие оферты").waitFor();
  await box.check();
  await payment.click();
  await page.waitForURL("https://bank.example.test/**");
  await notify(page.url(), sale.amount, "failed");
  const order = (await api("orders", cookies.empty)).find(
    (o) => o.offer === offers.first,
  );
  await page.goto(base + "/orders/" + order.id);
  await page.getByRole("heading", { name: "Оплата не прошла" }).waitFor();
  const { token, digest, edition, ...terms } = sale.purchaseQuote;
  await api("offers/" + offers.first + "/purchase-terms", cookies.author, {
    edition: edition + 1,
    terms: {
      ...terms,
      url: "https://example.test/legal/purchase/v2",
      text: "Синтетическая редакция 2 для проверки заказа.",
      label: "Принимаю тестовую редакцию 2",
      summary:
        "Помощь по тестовому курсу доступна три календарных месяца после подтверждения оплаты.",
      materialsAmount: 245000,
      supportAmount: 245000,
    },
  });
  await box.check();
  await payment.click();
  await page
    .getByText("Условия заказа обновились.", { exact: false })
    .waitFor();
  assert.equal(await box.isChecked(), false);
  await page
    .getByText("Помощь по тестовому курсу доступна", { exact: false })
    .waitFor();
  await page.screenshot({
    path: join(values.out, "retry.png"),
    fullPage: true,
  });
  await box.check();
  await payment.click();
  await page.waitForURL("https://bank.example.test/**");
  await notify(page.url(), sale.amount, "paid");
  const result = await api("orders/" + order.id + "/status", cookies.empty);
  assert.ok(["paid", "issued"].includes(result.state), result.state);
  await page.goto(base + "/orders/" + order.id);
  for (const n of [1, 2])
    await page
      .getByText("Принятие оферты · редакция " + n, { exact: true })
      .first()
      .waitFor();
  await context.clearCookies();
  await context.addCookies(cookieJar(cookies.author));
  await page.goto(base + "/author/support/" + order.id);
  const disclosure = page.getByText("Принятие оферты · редакция 2", {
    exact: true,
  });
  assert.equal(
    await disclosure.evaluate(
      (node) =>
        !node.parentElement.open &&
        getComputedStyle(node).listStyleType !== "none",
    ),
    true,
  );
  await disclosure.click();
  await page
    .getByText("Принимаю тестовую редакцию 2", { exact: false })
    .waitFor();
  await page.screenshot({
    path: join(values.out, "support.png"),
    fullPage: true,
  });
  await context.close();
} finally {
  await browser.close();
}
