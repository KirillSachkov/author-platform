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

const owner: Parameters<typeof startWebFixture>[0] = (req, res) =>
  req.headers.cookie?.includes("session=owner")
    ? req.url === "/api/v1/account" || req.url === "/api/v1/author"
      ? json(res, 200, {
          accountId: "owner",
          email: "owner@example.test",
          role: "author",
        })
      : req.url === "/api/v1/courses/cabinet"
        ? json(res, 200, {
            email: "owner@example.test",
            author: true,
            club: { expires: null, previous: null },
            mine: 0,
            lives: false,
            navigator: false,
            courses: [],
          })
        : json(res, 503, { error: "unavailable" })
    : json(res, 401, { error: "unauthorized" });
const pages = ["/", "/account", "/author/settings"];

await test("every link to the profiles leads to their page", async (t) => {
  const web = await startWebFixture(owner);
  t.after(web.close);
  const read = (path: string, cookie = "session=owner") =>
    fetch(web.url + path, { headers: { cookie }, redirect: "manual" });
  for (const page of pages)
    assert.match(
      await (await read(page)).text(),
      /href="\/author\/profiles"/,
      page,
    );
  assert.equal((await read("/author/profiles?from=settings")).status, 200);
  // The address of a profile that did not open leads back to the choice.
  const opened = await read("/author/profiles/member");
  assert.equal(opened.status, 303);
  assert.equal(opened.headers.get("location"), "/author/profiles");
  const refused = await fetch(web.url + "/author/profiles/member", {
    method: "POST",
    headers: { cookie: "session=owner", origin: web.url },
  });
  assert.equal(refused.status, 503);
  assert.match(await refused.text(), /href="\/author\/profiles"/);
  for (const path of ["/author/profiles/", "/author/profiles/exit"])
    assert.equal(
      (await read(path)).headers.get("location"),
      "/author/profiles",
      path,
    );
  const guest = await read("/author/profiles", "");
  assert.equal(guest.status, 401);
  assert.match(await guest.text(), /href="\/account"/);
  // The server that prepares a profile may not answer at all.
  const lost = await startWebFixture((req, res) =>
    req.url?.startsWith("/internal/profiles") ? res.destroy() : owner(req, res),
  );
  t.after(lost.close);
  const silent = await fetch(lost.url + "/author/profiles/member", {
    method: "POST",
    headers: { cookie: "session=owner", origin: lost.url },
  });
  assert.equal(silent.status, 503);
  assert.match(await silent.text(), /href="\/author\/profiles"/);
  // A profile left behind by an ended session does not lock the reader out.
  const left = await read("/", "platform_profile=buyer");
  assert.equal(left.status, 401);
  assert.match(left.headers.get("set-cookie") ?? "", /platform_profile=; Max/);
  assert.match(await left.text(), /href="\/account"/);
});

await test("where the profiles are off no page offers them", async (t) => {
  const web = await startWebFixture(owner, { SCENARIO_CHILD: "1" });
  t.after(web.close);
  const read = (path: string) =>
    fetch(web.url + path, { headers: { cookie: "session=owner" } });
  for (const page of pages) {
    const response = await read(page);
    assert.equal(response.status, 200, page);
    assert.doesNotMatch(await response.text(), /author\/profiles/, page);
  }
  const direct = await read("/author/profiles");
  assert.equal(direct.status, 404);
  assert.match(await direct.text(), /href="\/account"/);
});
