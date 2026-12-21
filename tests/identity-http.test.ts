import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { handleIdentity } from "../apps/server/modules/identity/index.js";

process.env.BETTER_AUTH_SECRET ??= randomBytes(32).toString("hex");

await test("an incorrect address can be corrected before requesting mail", async () => {
  const response = await handleIdentity(
    new Request("http://localhost/api/v1/auth/request-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "адрес без домена" }),
    }),
  );
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_address" });
});

await test("an anonymous visitor cannot directly open the cabinet or author operation", async () => {
  for (const path of ["/api/v1/account", "/api/v1/author"]) {
    assert.equal(
      (await handleIdentity(new Request("http://localhost" + path))).status,
      401,
    );
  }
});

await test("a mistyped code returns an actionable rejection", async () => {
  const response = await handleIdentity(
    new Request("http://localhost/api/v1/auth/sign-in", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "reader@example.test", code: "12" }),
    }),
  );
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_code" });
});

await test("linking Telegram requires a verified cabinet", async () => {
  const response = await handleIdentity(
    new Request("http://localhost/api/v1/auth/telegram/begin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ purpose: "link" }),
    }),
  );
  assert.equal(response.status, 401);
});

await test("a guest or delegated credential cannot begin a personal contact change", async () => {
  for (const authorization of ["", "Bearer synthetic-delegation"]) {
    const response = await handleIdentity(
      new Request("http://localhost/api/v1/account/contact/begin", {
        method: "POST",
        headers: { "content-type": "application/json", authorization },
        body: JSON.stringify({ kind: "unlink", current: "email" }),
      }),
    );
    assert.equal(response.status, 401);
  }
});

await test("account recovery requires a confirmation identifier and a six-digit code", async () => {
  const response = await handleIdentity(
    new Request("http://localhost/api/v1/auth/recovery/confirm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: "receipt-number", code: "123456" }),
    }),
  );
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_request" });
});

await test("the club greeting cannot be queried by a browser", async () => {
  const response = await handleIdentity(
    new Request("http://localhost/api/v1/auth/internal/telegram/access", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify("1234"),
    }),
  );
  assert.equal(response.status, 403);
});
