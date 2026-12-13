import assert from "node:assert/strict";
import { test } from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";

await test("scenario API accepts delegation only on the local stand", async (t) => {
  for (const [env, status] of [
    [{}, 404],
    [{ PLATFORM_VERIFICATION: "local", SCENARIO_CHILD: "1" }, 404],
    [{ PLATFORM_VERIFICATION: "local" }, 200],
  ] as const) {
    const web = await startWebFixture(
      (req, res) =>
        json(
          res,
          req.headers.authorization === "Bearer synthetic" &&
            !req.headers.cookie &&
            req.headers.origin === undefined
            ? 200
            : 403,
          {},
        ),
      env,
    );
    t.after(web.close);
    const reply = await fetch(web.url + "/api/v1/author/scenarios", {
      method: "POST",
      headers: {
        authorization: "Bearer synthetic",
        cookie: "session=owner",
        "content-type": "application/json",
      },
      body: '{"action":"current"}',
    });
    assert.equal(reply.status, status);
  }
});

await test("scenario API requires a delegation and refuses public and nested runs", async (t) => {
  process.env.SCENARIO_CHILD = "1";
  const { apiServer } = await import("../apps/server/api.js");
  await new Promise<void>((resolve) =>
    apiServer.listen(0, "127.0.0.1", resolve),
  );
  t.after(() => apiServer.close());
  const address = apiServer.address();
  assert(address && typeof address === "object");
  const current = async (origin?: string) =>
    (
      await fetch(
        "http://127.0.0.1:" + address.port + "/internal/scenarios/api",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(origin === undefined ? {} : { origin }),
          },
          body: '{"action":"current"}',
        },
      )
    ).status;
  process.env.PLATFORM_SCENARIOS = "local";
  assert.equal(await current(), 404);
  delete process.env.SCENARIO_CHILD;
  assert.equal(await current(), 401);
  assert.equal(await current(""), 403);
  assert.equal(await current("https://external.test"), 403);
  assert.equal(await current("http://127.0.0.1:" + address.port), 401);
  process.env.STAND_TLS = "1";
  assert.equal(await current(), 404);
  delete process.env.STAND_TLS;
  delete process.env.PLATFORM_SCENARIOS;
  assert.equal(await current(), 404);
});
