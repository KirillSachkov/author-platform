import assert from "node:assert/strict";
import { test } from "node:test";
import { json, readJson, startWebFixture } from "./web-auth.fixture.mjs";

test("web forwards the authentication contract and HttpOnly session cookies", async () => {
  const requests = [];
  const account = {
    accountId: "fixture-account",
    email: "buyer@example.test",
    role: "buyer",
  };
  const session = "session=fixture; Path=/; HttpOnly; SameSite=Lax";
  const clearing = "session=; Path=/; HttpOnly; Max-Age=0";
  const web = await startWebFixture(async (req, res) => {
    requests.push([
      req.method,
      req.url,
      req.headers.cookie,
      req.headers["content-type"],
    ]);
    switch (req.url) {
      case "/api/v1/auth/request-code":
        assert.deepEqual(await readJson(req), { email: account.email });
        return json(res, 200, {});
      case "/api/v1/auth/sign-in":
        assert.deepEqual(await readJson(req), {
          email: account.email,
          code: "012345",
        });
        return json(
          res,
          200,
          {},
          { "Set-Cookie": [session, "other=fixture; HttpOnly"] },
        );
      case "/api/v1/auth/sign-out":
        assert.deepEqual(await readJson(req), {});
        return json(res, 200, {}, { "Set-Cookie": clearing });
      case "/api/v1/account":
        return req.headers.cookie
          ? json(res, 200, account)
          : json(res, 401, { error: "unauthorized" });
      case "/api/v1/author":
        return json(res, 403, { error: "forbidden" });
      default:
        return json(res, 500, { error: "unexpected fixture request" });
    }
  });

  try {
    const auth = (operation, body) =>
      fetch(`${web.url}/api/v1/auth/${operation}`, {
        method: "POST",
        headers: {
          Origin: web.url,
          "Content-Type": "application/json",
          Cookie: "session=fixture",
        },
        body: JSON.stringify(body),
      });
    const guest = await fetch(`${web.url}/api/v1/account`);
    assert.equal(guest.status, 401);
    assert.deepEqual(await guest.json(), { error: "unauthorized" });

    assert.equal(
      (await auth("request-code", { email: account.email })).status,
      200,
    );
    const signIn = await auth("sign-in", {
      email: account.email,
      code: "012345",
    });
    assert.equal(signIn.status, 200);
    assert.deepEqual(signIn.headers.getSetCookie(), [
      session,
      "other=fixture; HttpOnly",
    ]);

    const current = await fetch(`${web.url}/api/v1/account`, {
      headers: { Cookie: "session=fixture" },
    });
    assert.equal(current.headers.get("cache-control"), "no-store");
    assert.deepEqual(await current.json(), account);
    const denied = await fetch(`${web.url}/api/v1/author`, {
      headers: { Cookie: "session=fixture" },
    });
    assert.equal(denied.status, 403);
    assert.deepEqual(await denied.json(), { error: "forbidden" });
    const signOut = await auth("sign-out", {});
    assert.equal(signOut.status, 200);
    assert.deepEqual(signOut.headers.getSetCookie(), [clearing]);
    assert.deepEqual(requests.at(-1), [
      "POST",
      "/api/v1/auth/sign-out",
      "session=fixture",
      "application/json",
    ]);
  } finally {
    await web.close();
  }
});

test("auth proxy protects POST by the actual Host and bounds JSON bodies", async () => {
  let forwarded = 0;
  const web = await startWebFixture((req, res) => {
    forwarded++;
    return json(res, 200, {});
  });

  try {
    const url = `${web.url}/api/v1/auth/sign-out`;
    const post = (headers, body = "{}") =>
      fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body,
        duplex: "half",
      });

    const foreign = "http://another.example.test";
    for (const headers of [
      {},
      { Origin: "null" },
      { Origin: web.url.replace("http:", "https:") },
      { Origin: `${web.url}/not-an-origin` },
      {
        Origin: foreign,
        "X-Forwarded-Host": "another.example.test",
        Forwarded: "host=another.example.test",
      },
    ]) {
      const response = await post(headers);
      assert.equal(response.status, 403);
      assert.equal(typeof (await response.json()).error, "string");
    }

    assert.equal(
      (await post({ Origin: web.url, "Content-Type": "text/plain" })).status,
      415,
    );
    assert.equal((await post({ Origin: web.url }, "{invalid")).status, 400);
    assert.equal(
      (await post({ Origin: web.url }, " ".repeat(8192))).status,
      413,
    );
    const chunked = new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.alloc(2048, " "));
        controller.enqueue(Buffer.alloc(6144, " "));
        controller.close();
      },
    });
    const oversized = await post({ Origin: web.url }, chunked);
    assert.equal(oversized.status, 413);
    assert.equal(typeof (await oversized.json()).error, "string");

    assert.equal((await fetch(url)).status, 404);
    assert.equal((await fetch(`${web.url}/api/v1/auth/unknown`)).status, 404);
    assert.equal(forwarded, 0);
    assert.equal(
      (
        await post({
          Origin: web.url,
          "X-Forwarded-Host": "another.example.test",
        })
      ).status,
      200,
    );
    assert.equal(forwarded, 1);
  } finally {
    await web.close();
  }
});

test("an unavailable account API returns a JSON error through the web proxy", async (t) => {
  const web = await startWebFixture((req) => req.socket.destroy());
  t.after(() => web.close());

  const response = await fetch(`${web.url}/api/v1/account`);
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: "unavailable" });
  assert.equal(response.headers.get("cache-control"), "no-store");
});
