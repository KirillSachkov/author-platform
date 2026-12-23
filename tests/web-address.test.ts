import assert from "node:assert/strict";
import { request } from "node:http";
import { test } from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";

await test("an address with a step up reaches no other operation", async (t) => {
  const called: string[] = [];
  const web = await startWebFixture((req, res) => {
    called.push(req.url ?? "");
    json(res, 200, {});
  });
  t.after(web.close);
  // fetch would resolve the steps itself.
  const status = (path: string) =>
    new Promise((resolve, reject) => {
      request(web.url, { path }, (res) => {
        res.resume();
        resolve(res.statusCode);
      })
        .on("error", reject)
        .end();
    });
  for (const path of [
    "/courses/../api/v1/diagnostics",
    "/courses/%2e%2E/api/v1/diagnostics",
    "/courses/..\\api/v1/diagnostics",
    "/courses/.",
    "/api/v1/lessons/..#",
  ])
    assert.equal(await status(path), 404, path);
  assert.deepEqual(called, []);
});
