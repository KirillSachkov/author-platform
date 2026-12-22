// The panel signs in as the assigned author without a code, so every condition
// that keeps it off a public address is checked on its own.
import assert from "node:assert/strict";
import { request } from "node:http";
import { test } from "node:test";
import { handleLocalRole } from "../apps/server/modules/stand/index.js";
import { json, startWebFixture } from "./web-auth.fixture.js";

const path = "/api/v1/auth/local-role";
const local = {
  STAND_ROLE_KEY: "synthetic-key",
  PLATFORM_VERIFICATION: "local",
  PLATFORM_SCENARIOS: "local",
  STAND_TLS: "",
  SCENARIO_CHILD: "",
};
const closed = [
  { STAND_ROLE_KEY: "" },
  { PLATFORM_VERIFICATION: "" },
  { SCENARIO_CHILD: "1" },
];

await test("the API refuses a role without the whole local configuration and the key", async (t) => {
  const previous = { ...process.env };
  t.after(() => {
    process.env = previous;
  });
  // An unknown role passes the guards and stops before the database.
  const status = async (
    env: object,
    key: string | undefined = "synthetic-key",
  ) => {
    process.env = { ...previous, ...local, ...env };
    const headers = new Headers({ "content-type": "application/json" });
    if (key !== undefined) headers.set("x-stand-role-key", key);
    const reply = await handleLocalRole(
      new Request("http://127.0.0.1" + path, {
        method: "POST",
        headers,
        body: '{"role":"owner"}',
      }),
    );
    return reply.status;
  };
  assert.equal(await status({}), 400);
  for (const env of [...closed, { PLATFORM_SCENARIOS: "" }, { STAND_TLS: "1" }])
    assert.equal(await status(env), 404, JSON.stringify(env));
  assert.equal(await status({}, "other-key"), 404);
  assert.equal(await status({}, ""), 404);
  assert.equal(await status({ STAND_ROLE_KEY: "" }, ""), 404);
});

await test("the web offers roles only to a direct loopback request", async (t) => {
  let received = 0;
  const start = async (env: Record<string, string>) => {
    const web = await startWebFixture(
      (req, res) => {
        if (req.url === path) received++;
        json(res, req.url === path ? 200 : 401, { ok: true });
      },
      { ...local, ...env },
    );
    t.after(web.close);
    return new URL(web.url);
  };
  const choose = (url: URL, headers: Record<string, string> = {}) =>
    new Promise<number | undefined>((resolve, reject) => {
      const host = headers.Host ?? url.host;
      const sent = request(
        {
          host: url.hostname,
          port: url.port,
          path,
          method: "POST",
          headers: {
            Origin: "http://" + host,
            "Content-Type": "application/json",
            ...headers,
          },
        },
        (reply) => {
          reply.resume();
          resolve(reply.statusCode);
        },
      );
      sent.on("error", reject);
      sent.end('{"role":"author"}');
    });
  const url = await start({});
  assert.equal(await choose(url), 200);
  assert.equal(received, 1);
  for (const headers of [
    { Host: "stand.example.test" },
    { Origin: "https://other.example.test" },
    { Forwarded: "for=192.0.2.1" },
    { "X-Forwarded-For": "192.0.2.1" },
    { "X-Real-IP": "192.0.2.1" },
    { Via: "1.1 proxy" },
    { "CF-Connecting-IP": "192.0.2.1" },
  ] as Record<string, string>[]) {
    const status = await choose(url, headers);
    assert(status === 403 || status === 404, JSON.stringify(headers) + status);
  }
  for (const env of closed) {
    const refused = await choose(await start(env));
    assert(refused === 403 || refused === 404, JSON.stringify(env) + refused);
  }
  assert.equal(received, 1);
});
