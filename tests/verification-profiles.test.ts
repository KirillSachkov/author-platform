import assert from "node:assert/strict";
import { test } from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";

await test("only the owner can select a predefined verification profile on the closed stand", async (t) => {
  const web = await startWebFixture(
    (req, res) => {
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
      if (
        req.url === "/api/v1/author" &&
        req.headers.cookie === "session=owner"
      )
        return json(res, 200, {
          accountId: "owner",
          email: "owner@example.test",
          role: "author",
        });
      return json(res, 403, { error: "forbidden" });
    },
    { PLATFORM_VERIFICATION: "local" },
  );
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
const pages = ["/account", "/author/settings"];

await test("every link to the profiles leads to their page", async (t) => {
  const web = await startWebFixture(owner, { PLATFORM_VERIFICATION: "local" });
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
  const lost = await startWebFixture(
    (req, res) =>
      req.url?.startsWith("/internal/profiles")
        ? res.destroy()
        : owner(req, res),
    { PLATFORM_VERIFICATION: "local" },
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

await test("only the closed stand offers the same rehearsal through forms and the author API", async (t) => {
  const actions: string[] = [];
  const api: Parameters<typeof startWebFixture>[0] = (req, res) => {
    if (req.url?.startsWith("/api/v1/author/simulation/")) {
      actions.push(req.url);
      return json(res, 200, { status: "paid" });
    }
    return owner(req, res);
  };
  const path = "/api/v1/author/simulation/member/open";
  for (const enabled of [false, true]) {
    const web = await startWebFixture(api, {
      PLATFORM_VERIFICATION: enabled ? "local" : "",
    });
    t.after(web.close);
    const post = (route: string, origin = web.url) =>
      fetch(web.url + route, {
        method: "POST",
        headers: { cookie: "session=owner", origin },
        redirect: "manual",
      });
    const menu = await (
      await fetch(web.url + "/author/profiles", {
        headers: { cookie: "session=owner" },
      })
    ).text();
    assert.equal(menu.includes("Годовой цикл"), enabled);
    assert.equal(menu.includes("Подписчик · полгода"), enabled);
    if (!enabled)
      assert.equal((await post("/author/profiles/buyer")).status, 404);
    const form = "/author/profiles/trial/member/open";
    assert.equal((await post(form)).status, enabled ? 303 : 404);
    assert.equal((await post(path)).status, enabled ? 200 : 404);
    if (enabled) {
      assert.equal(
        (await post(path, "https://other.example.test")).status,
        403,
      );
      assert.equal(
        (await post(form, "https://other.example.test")).status,
        403,
      );
      assert.equal(
        (await post("/author/profiles/trial/unknown/open")).status,
        404,
      );
    }
  }
  assert.deepEqual(actions, [path, path]);
});

await test("the API hides simulation in public and child processes and requires an owner on preview", async (t) => {
  process.env.SCENARIO_CHILD = "1";
  const { apiServer } = await import("../apps/server/api.js");
  await new Promise<void>((resolve) =>
    apiServer.listen(0, "127.0.0.1", resolve),
  );
  t.after(() => apiServer.close());
  const address = apiServer.address();
  assert(address && typeof address !== "string");
  const act = async () =>
    (
      await fetch(
        "http://127.0.0.1:" +
          address.port +
          "/api/v1/author/simulation/member/open",
        { method: "POST" },
      )
    ).status;
  process.env.PLATFORM_VERIFICATION = "local";
  assert.equal(await act(), 404);
  delete process.env.SCENARIO_CHILD;
  delete process.env.PLATFORM_VERIFICATION;
  assert.equal(await act(), 404);
  process.env.PLATFORM_VERIFICATION = "local";
  assert.equal(await act(), 401);
});

await test("lifetime member sees the club without a renewal date", async (t) => {
  const web = await startWebFixture((req, res) => {
    switch (req.url) {
      case "/api/v1/courses/club":
        return json(res, 200, {
          author: false,
          lifetime: true,
          expires: null,
          previous: null,
          items: [],
        });
      case "/api/v1/commerce/offers?enrollment=1":
        return json(res, 200, { offers: [] });
      default:
        return json(res, 401, { error: "unauthorized" });
    }
  });
  t.after(web.close);
  const reply = await fetch(web.url + "/club", {
    headers: { cookie: "session=member" },
  });
  assert.equal(reply.status, 200);
  assert.match(await reply.text(), /Клуб · Бессрочный доступ/);
});

await test("an expired trial sends the owner back to the profile menu", async (t) => {
  const web = await startWebFixture(
    (req, res) =>
      req.url === "/internal/profiles/trial-member/"
        ? res.writeHead(410).end()
        : owner(req, res),
    { PLATFORM_VERIFICATION: "local" },
  );
  t.after(web.close);
  const reply = await fetch(web.url + "/", {
    headers: { cookie: "session=owner; platform_profile=trial-member" },
    redirect: "manual",
  });
  assert.equal(reply.status, 303);
  assert.equal(reply.headers.get("location"), "/author/profiles");
  assert.match(reply.headers.get("set-cookie") ?? "", /Max-Age=0/);
});

await test("the toolbar and API submit the same operation ID, a mutation without it is denied", async (t) => {
  const id = "c43e0db0-1c4d-45cd-8b2f-cb08312784de";
  const actions: string[] = [];
  const web = await startWebFixture(
    (req, res) => {
      actions.push(String(req.headers["idempotency-key"]));
      return json(res, 200, { payment: "paid" });
    },
    { PLATFORM_VERIFICATION: "local" },
  );
  t.after(web.close);
  const post = async (path: string, key?: string) =>
    fetch(web.url + path, {
      method: "POST",
      headers: {
        origin: web.url,
        cookie: "session=owner",
        ...(key ? { "idempotency-key": key } : {}),
      },
      redirect: "manual",
    });
  const api = "/api/v1/author/simulation/member/pay";
  assert.equal((await post(api)).status, 400);
  assert.equal((await post(api, id)).status, 200);
  assert.equal(
    (await post("/author/profiles/trial/member/pay/" + id)).status,
    303,
  );
  assert.deepEqual(actions, [id, id]);
});
