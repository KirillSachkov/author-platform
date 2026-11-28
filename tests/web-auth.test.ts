import assert from "node:assert/strict";
import { test } from "node:test";
import { json, readJson, startWebFixture } from "./web-auth.fixture.js";

await test("web forwards the authentication contract and HttpOnly session cookies", async () => {
  const requests: (string | undefined)[][] = [];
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
      case "/api/v1/auth/request-code": {
        const body = await readJson(req);
        if (body && typeof body === "object" && "email" in body) {
          if (body.email === "limited@example.test") {
            return json(res, 429, { error: "too_many_requests" });
          }
          if (body.email === "unavailable@example.test") {
            return json(res, 503, { error: "mail_unavailable" });
          }
        }
        assert.deepEqual(body, { email: account.email });
        return json(res, 200, { ok: true });
      }
      case "/api/v1/auth/sign-in":
        assert.deepEqual(await readJson(req), {
          email: account.email,
          code: "012345",
        });
        return json(
          res,
          200,
          { ok: true },
          { "Set-Cookie": [session, "other=fixture; HttpOnly"] },
        );
      case "/api/v1/auth/sign-out":
        assert.deepEqual(await readJson(req), {});
        return json(res, 200, { ok: true }, { "Set-Cookie": clearing });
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
    const auth = (operation: string, body: Record<string, string>) =>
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

    const sent = await auth("request-code", { email: account.email });
    assert.equal(sent.status, 200);
    assert.deepEqual(await sent.json(), { ok: true });
    const limited = await auth("request-code", {
      email: "limited@example.test",
    });
    assert.equal(limited.status, 429);
    assert.deepEqual(await limited.json(), { error: "too_many_requests" });
    const unavailable = await auth("request-code", {
      email: "unavailable@example.test",
    });
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { error: "mail_unavailable" });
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

await test("auth proxy protects POST by the actual Host and bounds JSON bodies", async () => {
  let forwarded = 0;
  const web = await startWebFixture((_req, res) => {
    forwarded++;
    return json(res, 200, { ok: true });
  });

  try {
    const url = `${web.url}/api/v1/auth/sign-out`;
    const post = (headers: Record<string, string>, body: BodyInit = "{}") => {
      const options = {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body,
        duplex: "half",
      } as const;
      return fetch(url, options);
    };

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
      assert.deepEqual(await response.json(), { error: "forbidden" });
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
    assert.deepEqual(await oversized.json(), { error: "payload_too_large" });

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

await test("an unavailable account API returns a JSON error through the web proxy", async (t) => {
  const web = await startWebFixture((req) => req.socket.destroy());
  t.after(() => web.close());

  const response = await fetch(`${web.url}/api/v1/account`);
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: "unavailable" });
  assert.equal(response.headers.get("cache-control"), "no-store");
});

await test("the web proxy rejects invalid success responses before forwarding session cookies", async (t) => {
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/account") {
      return res
        .writeHead(200, { "Content-Type": "application/json" })
        .end("{");
    }
    return json(res, 200, {}, { "Set-Cookie": "session=fixture; HttpOnly" });
  });
  t.after(() => web.close());

  for (const path of [
    "account",
    "author",
    "auth/request-code",
    "auth/sign-in",
    "auth/sign-out",
  ]) {
    const response = await fetch(
      `${web.url}/api/v1/${path}`,
      path.startsWith("auth/")
        ? {
            method: "POST",
            headers: { Origin: web.url, "Content-Type": "application/json" },
            body: "{}",
          }
        : undefined,
    );
    assert.equal(response.status, 502, path);
    assert.deepEqual(await response.json(), { error: "unavailable" }, path);
    assert.deepEqual(response.headers.getSetCookie(), [], path);
  }
});

await test("a delayed mail acknowledgement reaches the requesting browser", async (t) => {
  const web = await startWebFixture(async (_req, res) => {
    await new Promise<void>((resolve) => setTimeout(resolve, 5500));
    json(res, 200, { ok: true });
  });
  t.after(() => web.close());
  const reply = await fetch(web.url + "/api/v1/auth/request-code", {
    method: "POST",
    headers: { Origin: web.url, "Content-Type": "application/json" },
    body: JSON.stringify({ email: "delay@example.test" }),
  });
  assert.equal(reply.status, 200);
  assert.deepEqual(await reply.json(), { ok: true });
});
