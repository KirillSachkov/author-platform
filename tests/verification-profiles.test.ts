import assert from "node:assert/strict";
import { test } from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";

await test("only the owner can select a predefined verification profile on the public web", async (t) => {
  const web = await startWebFixture((req, res) => {
    if (
      req.url === "/internal/profiles/buyer/__prepared" &&
      req.headers.cookie === "session=owner"
    ) {
      res.writeHead(204).end();
      return;
    }
    if (req.url === "/internal/profiles/member/__prepared") {
      res.writeHead(503).end();
      return;
    }
    if (req.url === "/api/v1/author" && req.headers.cookie === "session=owner")
      return json(res, 200, {
        accountId: "owner",
        email: "owner@example.test",
        role: "author",
      });
    return json(res, 403, { error: "forbidden" });
  });
  t.after(web.close);
  const path = "/author/profiles";
  const menu = await fetch(web.url + path, {
    headers: { cookie: "session=owner" },
  });
  assert.equal(menu.status, 200);
  assert.match(await menu.text(), /Участник клуба/);
  assert.equal((await fetch(web.url + path)).status, 401);
  const enter = (key: string, cookie: string, origin: string) =>
    fetch(web.url + path + "/" + key, {
      method: "POST",
      headers: { cookie, origin },
      redirect: "manual",
    });
  assert.equal((await enter("buyer", "session=learner", web.url)).status, 403);
  assert.equal(
    (await enter("buyer", "session=owner", "https://elsewhere.test")).status,
    403,
  );
  assert.equal(
    (await enter("real-person", "session=owner", web.url)).status,
    404,
  );
  const missing = await enter("member", "session=owner", web.url);
  assert.equal(missing.status, 503);
  assert.equal(missing.headers.get("set-cookie"), null);
  const selected = await enter("buyer", "session=owner", web.url);
  assert.equal(selected.status, 303);
  assert.match(
    selected.headers.get("set-cookie") ?? "",
    /platform_profile=buyer;.*HttpOnly/,
  );
});
