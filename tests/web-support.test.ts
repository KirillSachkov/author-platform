import assert from "node:assert/strict";
import { test } from "node:test";
import { json, readJson, startWebFixture } from "./web-auth.fixture.js";

await test("the support screen requires the author role on direct access", async (t) => {
  const web = await startWebFixture((req, res) => {
    assert.equal(req.url, "/api/v1/author");
    if (req.headers.cookie === "session=author") {
      return json(res, 200, {
        accountId: "fixture",
        email: "author@example.test",
        role: "author",
      });
    }
    return json(res, 403, { error: "forbidden" });
  });
  t.after(web.close);

  const path = web.url + "/author/support";
  for (const [cookie, status] of [
    ["", 401],
    ["session=buyer", 403],
    ["session=author", 200],
  ] as const) {
    const response = await fetch(path, { headers: { Cookie: cookie } });
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(
      (await response.text()).includes('id="support-search"'),
      status === 200,
    );
  }
  const orders = await fetch(path + "/orders", {
    headers: { Cookie: "session=author" },
  });
  assert.match(await orders.text(), /aria-label="Статус заказа"/);
});

await test("an author can search orders and read the fiscal and delivery states", async (t) => {
  const orderId = "00000000-0000-4000-8000-000000000037";
  const attemptId = "00000000-0000-4000-8000-000000000038";
  const order = {
    id: orderId,
    title: "Синтетический <курс>",
    email: "buyer@example.test",
    amount: 1234,
    currency: "RUB",
    paid: true,
    issued: false,
    refunded: false,
  };
  const web = await startWebFixture(async (req, res) => {
    assert.equal(req.url, "/api/v1/support");
    assert.equal(req.method, "POST");
    assert.equal(req.headers.authorization, undefined);
    if (req.headers.cookie !== "session=author") {
      return json(res, 403, { error: "forbidden" });
    }
    const command = await readJson(req);
    if (
      JSON.stringify(command) ===
      JSON.stringify({ action: "read", id: orderId, clubTerms: true })
    ) {
      return json(res, 200, {
        order: {
          ...order,
          accountId: "fixture-buyer",
          refundRequest: { number: 91, requestedAt: "2026-11-28T10:33:00Z" },
        },
        student: {
          telegram: null,
          email: "buyer@example.test",
          groups: [],
          progress: [
            { title: "Линейный рисунок", material: orderId, completed: true },
          ],
          changes: [
            {
              basis: orderId,
              title: "Клуб",
              actor: "author",
              at: "2026-03-01T10:00:00Z",
              kind: "manual_extend",
              reason: "Приз <март>",
              expires: "2026-04-01T10:00:00Z",
            },
          ],
          history: [],
          purchases: [{ id: orderId, title: order.title }],
          bases: [
            {
              id: "00000000-0000-4000-8000-000000000057",
              title: "Будущий доступ",
              manual: true,
              offer: orderId,
              startsAt: "2099-01-01",
              revoked: false,
              rights: [
                {
                  kind: "course",
                  target: orderId,
                  expires: "2099-02-01",
                  active: false,
                },
              ],
            },
            {
              id: orderId,
              title: "Личная выдача материала",
              source: "direct",
              manual: false,
              revoked: false,
              rights: [
                {
                  kind: "material",
                  target: orderId,
                  expires: null,
                  active: true,
                },
              ],
            },
            {
              id: attemptId,
              title: "Памятка из урока",
              source: "publication",
              manual: false,
              revoked: false,
              rights: [
                {
                  kind: "material",
                  target: orderId,
                  expires: "2026-10-01",
                  active: false,
                },
              ],
            },
            {
              id: attemptId,
              title: "Ручной доступ",
              manual: true,
              offer: orderId,
              revoked: false,
              rights: [
                {
                  kind: "course",
                  target: orderId,
                  expires: "2099-01-01",
                  active: true,
                },
              ],
            },
          ],
          offers: [{ id: orderId, title: order.title, summary: "Курс" }],
        },
        attempts: [
          {
            id: attemptId,
            method: "card",
            createdAt: "2026-11-28T10:00:00Z",
            connection: "tbank",
            externalId: null,
            status: "unknown",
            binding: { parent: attemptId, last4: "0123", prohibited: false },
          },
        ],
        payments: [
          {
            connection: "tbank",
            externalId: "test-payment",
            amount: 1234,
            attemptId,
            confirmedAt: "2026-11-28T10:05:00Z",
            refundStatus: null,
          },
          {
            connection: "tbank",
            externalId: "test-observed-refund",
            amount: 1234,
            attemptId,
            confirmedAt: "2026-11-28T10:05:00Z",
            refundStatus: "observed",
          },
          {
            connection: "test",
            externalId: "test-final-decline",
            amount: 1234,
            attemptId,
            confirmedAt: "2026-11-28T10:05:00Z",
            refundStatus: "failed",
          },
        ],
        receipts: [
          {
            connection: "tbank",
            externalId: "test-payment",
            documentId: "test-payment-receipt",
            kind: "payment",
            status: "issued",
            url: "https://receipts.example.test/fiscal",
          },
          {
            connection: "tbank",
            externalId: "test-payment",
            documentId: null,
            kind: "refund",
            status: "pending",
            url: "http://receipts.example.test/unsafe",
          },
        ],
      });
    }
    assert.deepEqual(command, {
      action: "list",
      status: "receipt_missing",
      cursor: orderId,
    });
    return json(res, 200, { orders: [order], nextCursor: null });
  });
  t.after(web.close);

  const detail = await fetch(web.url + "/author/support/" + orderId, {
    headers: { Cookie: "session=author" },
  });
  assert.equal(detail.status, 200);
  assert.equal(detail.headers.get("cache-control"), "no-store");
  assert.equal(detail.headers.get("referrer-policy"), "no-referrer");
  const page = await detail.text();
  assert.match(page, /Синтетический &lt;курс&gt;/);
  assert.match(page, /Оплата подтверждена/);
  assert.match(page, /Выдача ожидается/);
  assert.match(page, /Попытки оплаты/);
  assert.match(page, /Запрос на возврат №91/);
  assert.match(page, /0123/);
  assert.match(page, /data-email-refusal/);
  assert.ok(
    page.includes('name="receivedByEmail"') &&
      !page.includes('name="receivedByEmail" checked'),
  );
  assert.match(page, /Ручной доступ/);
  assert.match(page, /Линейный рисунок/);
  assert.match(page, /Приз &lt;март&gt;/);
  assert.match(page, /Запланировано/);
  assert.equal(page.match(/Продлить выдачу/g)?.length, 1);
  assert.match(page, /Проверить выдачу/);
  assert.match(page, /type="file"/);
  assert.match(page, /Личная выдача материала/);
  assert.match(page, /Выдача через бот/);
  assert.match(page, /Срок истёк/);
  assert.match(page, /Напомнить по почте/);
  assert.match(page, /datetime="2026-11-28T10:05:00Z"/);
  assert.match(page, new RegExp(attemptId));
  assert.match(page, /Запросить возврат/);
  assert.match(page, /Банк подтвердил возврат, ожидается решение поддержки/);
  assert.match(page, /Подтвердить возврат и отозвать основание/);
  assert.doesNotMatch(page, /type="hidden" value="test-final-decline"/);
  const malformed = await fetch(web.url + "/api/v1/support", {
    method: "POST",
    headers: { Origin: web.url, "Content-Type": "application/json" },
    body: "{",
  });
  assert.equal(malformed.status, 400);
  assert.deepEqual(await malformed.json(), { error: "invalid_json" });
  assert.match(page, /Чек оплаты/);
  assert.match(page, /Чек возврата/);
  assert.match(page, /Ожидает фискализации/);
  assert.match(page, /href="https:\/\/receipts.example.test\/fiscal"/);
  assert.doesNotMatch(page, /http:\/\/receipts.example.test\/unsafe/);

  const denied = await fetch(web.url + "/author/support/" + orderId, {
    headers: { Cookie: "session=buyer" },
  });
  assert.equal(denied.status, 403);
  assert.doesNotMatch(await denied.text(), /test-payment/);

  const list = (origin: string) =>
    fetch(web.url + "/api/v1/support", {
      method: "POST",
      headers: {
        Cookie: "session=author",
        Origin: origin,
        "Content-Type": "application/json",
        Authorization: "Bearer should-not-cross-web",
      },
      body: JSON.stringify({
        action: "list",
        status: "receipt_missing",
        cursor: orderId,
      }),
    });
  assert.equal((await list("https://other.example.test")).status, 403);
  const response = await list(web.url);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), {
    orders: [order],
    nextCursor: null,
  });
});

await test("a buyer can confirm recovery from the mail link without an existing session", async (t) => {
  const id = "00000000-0000-4000-8000-000000000037";
  const web = await startWebFixture(async (req, res) => {
    assert.equal(req.url, "/api/v1/auth/recovery/confirm");
    assert.equal(req.method, "POST");
    assert.equal(req.headers.cookie, undefined);
    assert.deepEqual(await readJson(req), { id, code: "012345" });
    return json(res, 200, { id, state: "done" });
  });
  t.after(web.close);

  const page = await fetch(web.url + "/account/recovery?id=" + id);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("referrer-policy"), "no-referrer");
  assert.match(await page.text(), /autocomplete="one-time-code"/);
  assert.equal(
    (await fetch(web.url + "/account/recovery?id=invalid")).status,
    400,
  );
  const reply = await fetch(web.url + "/api/v1/auth/recovery/confirm", {
    method: "POST",
    headers: { Origin: web.url, "Content-Type": "application/json" },
    body: JSON.stringify({ id, code: "012345" }),
  });
  assert.equal(reply.status, 200);
  assert.equal(reply.headers.get("cache-control"), "no-store");
  assert.deepEqual(await reply.json(), { id, state: "done" });
});
