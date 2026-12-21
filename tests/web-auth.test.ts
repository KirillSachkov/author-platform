import assert from "node:assert/strict";
import { test } from "node:test";
import { accountPage } from "../apps/web/account-page.js";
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
    "auth/telegram/begin",
    "auth/telegram/status",
    "auth/telegram/cancel",
    "auth/telegram/complete",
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

await test("Telegram confirmation keeps the browser proof in POST bodies and forwards cookies only from successful completion", async (t) => {
  const proof = {
    attemptId: "11111111-1111-4111-8111-111111111111",
    browserSecret: "A".repeat(43),
  };
  const begin = {
    ...proof,
    confirmationCode: "d7e8f900",
    botUrl: "https://telegram.invalid/?start=synthetic",
  };
  const status = { state: "approved", telegramId: "1234567890" };
  let reportedStatus: unknown = status;
  const session = "session=fixture; Path=/; HttpOnly";
  const web = await startWebFixture(async (req, res) => {
    const headers = { "Set-Cookie": session };
    assert.equal(req.method, "POST");
    switch (req.url) {
      case "/api/v1/auth/telegram/begin":
        assert.deepEqual(await readJson(req), {
          purpose: "login",
          email: "buyer@example.test",
        });
        return json(res, 200, begin, headers);
      case "/api/v1/auth/telegram/status":
        assert.deepEqual(await readJson(req), proof);
        return json(res, 200, reportedStatus, headers);
      case "/api/v1/auth/telegram/cancel":
        assert.deepEqual(await readJson(req), proof);
        return json(res, 200, { ok: true }, headers);
      case "/api/v1/auth/telegram/complete":
        if (
          ((await readJson(req)) as typeof proof).browserSecret !==
          proof.browserSecret
        ) {
          return json(res, 403, { error: "forbidden" }, headers);
        }
        return json(res, 200, { ok: true }, headers);
      default:
        return json(res, 500, { error: "unexpected fixture request" });
    }
  });
  t.after(() => web.close());

  const telegram = (path: string, body: object, origin = web.url) =>
    fetch(web.url + path, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  assert.equal(
    (await fetch(`${web.url}/api/v1/auth/telegram/status`)).status,
    404,
  );
  assert.equal(
    (await telegram("/api/v1/auth/telegram/unknown", proof)).status,
    404,
  );
  const completePath = "/api/v1/auth/telegram/complete";
  assert.equal(
    (await telegram(completePath, proof, "http://other.example.test")).status,
    403,
  );
  for (const [operation, body, expected] of [
    [
      "/api/v1/auth/telegram/begin",
      { purpose: "login", email: "buyer@example.test" },
      begin,
    ],
    ["/api/v1/auth/telegram/status", proof, status],
    ["/api/v1/auth/telegram/cancel", proof, { ok: true }],
  ] as const) {
    const response = await telegram(operation, body);
    assert.equal(response.status, 200, operation);
    assert.equal(response.headers.get("cache-control"), "no-store", operation);
    assert.deepEqual(response.headers.getSetCookie(), [], operation);
    assert.deepEqual(await response.json(), expected, operation);
  }

  for (const invalidStatus of [
    { state: "approved", telegramId: null },
    { state: "pending", telegramId: "1234567890" },
  ]) {
    reportedStatus = invalidStatus;
    const response = await telegram("/api/v1/auth/telegram/status", proof);
    assert.equal(response.status, 502);
    assert.deepEqual(response.headers.getSetCookie(), []);
  }

  const refused = await telegram(completePath, {
    ...proof,
    browserSecret: "B".repeat(43),
  });
  assert.equal(refused.status, 403);
  assert.deepEqual(refused.headers.getSetCookie(), []);
  const complete = await telegram(completePath, proof);
  assert.equal(complete.status, 200);
  assert.deepEqual(complete.headers.getSetCookie(), [session]);
});

await test("Telegram linkage has a separate session-aware endpoint and preserves the account v1 contract", async (t) => {
  const account = {
    accountId: "fixture-buyer",
    email: "buyer@example.test",
    role: "buyer",
  };
  const web = await startWebFixture((req, res) => {
    assert.equal(req.method, "GET");
    if (req.url === "/api/v1/account") return json(res, 200, account);
    assert.equal(req.url, "/api/v1/auth/telegram/link");
    switch (req.headers.cookie) {
      case "session=linked":
        return json(
          res,
          200,
          { telegramId: "1234567890" },
          {
            "Set-Cookie": "session=fixture; HttpOnly",
          },
        );
      case "session=unlinked":
        return json(res, 200, { telegramId: null });
      case "session=invalid":
        return json(res, 200, { telegramId: 1234567890 });
      default:
        return json(res, 401, { error: "unauthorized" });
    }
  });
  t.after(() => web.close());

  const linked = { headers: { Cookie: "session=linked" } };
  const accountResponse = await fetch(web.url + "/api/v1/account", linked);
  assert.equal(accountResponse.status, 200);
  assert.deepEqual(await accountResponse.json(), account);

  const linkUrl = web.url + "/api/v1/auth/telegram/link";
  const guest = await fetch(linkUrl);
  assert.equal(guest.status, 401);
  assert.deepEqual(await guest.json(), { error: "unauthorized" });
  const current = await fetch(linkUrl, linked);
  assert.equal(current.status, 200);
  assert.equal(current.headers.get("cache-control"), "no-store");
  assert.deepEqual(current.headers.getSetCookie(), []);
  assert.deepEqual(await current.json(), { telegramId: "1234567890" });
  const unlinked = await fetch(linkUrl, {
    headers: { Cookie: "session=unlinked" },
  });
  assert.equal(unlinked.status, 200);
  assert.deepEqual(await unlinked.json(), { telegramId: null });
  const invalid = await fetch(linkUrl, {
    headers: { Cookie: "session=invalid" },
  });
  assert.equal(invalid.status, 502);
  assert.equal((await fetch(linkUrl, { method: "POST" })).status, 404);
});

await test("contact changes use POST, same-origin JSON and the existing browser session", async (t) => {
  const id = "11111111-1111-4111-8111-111111111111";
  const forwarded: string[] = [];
  const web = await startWebFixture(async (req, res) => {
    assert.equal(req.method, "POST");
    assert.equal(req.headers.cookie, "session=fixture");
    assert.equal(req.headers.authorization, undefined);
    assert.deepEqual(await readJson(req), { id });
    forwarded.push(req.url ?? "");
    if (req.url?.endsWith("/status")) {
      return json(
        res,
        200,
        { id, state: "conflict" },
        { "Set-Cookie": "session=unexpected; HttpOnly" },
      );
    }
    if (req.url?.endsWith("/cancel")) {
      return json(res, 409, { error: "expired" });
    }
    return json(res, 200, { id, state: "next" });
  });
  t.after(() => web.close());

  const path = web.url + "/api/v1/account/contact/";
  const post = (operation: string, headers: Record<string, string> = {}) =>
    fetch(path + operation, {
      method: "POST",
      headers: {
        Origin: web.url,
        "Content-Type": "application/json",
        Cookie: "session=fixture",
        ...headers,
      },
      body: JSON.stringify({ id }),
    });

  assert.equal((await fetch(path + "status")).status, 404);
  assert.equal(
    (await post("status", { Origin: "http://other.example.test" })).status,
    403,
  );
  assert.equal(
    (await post("status", { Authorization: "Bearer synthetic" })).status,
    401,
  );
  assert.equal((await post("unknown")).status, 404);
  const status = await post("status");
  assert.equal(status.status, 200);
  assert.equal(status.headers.get("cache-control"), "no-store");
  assert.deepEqual(status.headers.getSetCookie(), []);
  assert.deepEqual(await status.json(), { id, state: "conflict" });
  const expired = await post("cancel");
  assert.equal(expired.status, 409);
  assert.deepEqual(await expired.json(), { error: "expired" });
  assert.equal((await post("next")).status, 502);
  assert.deepEqual(
    forwarded,
    ["status", "cancel", "next"].map(
      (operation) => "/api/v1/account/contact/" + operation,
    ),
  );
});

await test("the browser can load the shared contact contract and the proxy validates recovery replies", async (t) => {
  const id = "11111111-1111-4111-8111-111111111111";
  const recovered = {
    id,
    state: "next",
    botUrl: "https://t.me/example_test_bot?start=synthetic",
    confirmationCode: "d7e8f900",
  };
  let upstream: unknown = recovered;
  let statusCode = 200;
  const web = await startWebFixture((_, res) =>
    json(res, statusCode, upstream),
  );
  t.after(() => web.close());

  const accountScript = await fetch(web.url + "/account.js");
  const source = await accountScript.text();
  const importPath = /from "([^"]*\/contact-result\.js)"/.exec(source)?.[1];
  assert.ok(importPath);
  const contractUrl = new URL(importPath, accountScript.url);
  const contract = await fetch(contractUrl);
  assert.equal(contract.status, 200);
  assert.match(contract.headers.get("content-type") ?? "", /javascript/);
  assert.match(await contract.text(), /export function parseContactResponse/);

  const status = () =>
    fetch(web.url + "/api/v1/account/contact/status", {
      method: "POST",
      headers: { Origin: web.url, "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
  const result = await status();
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), recovered);

  for (const malformed of [
    { ...recovered, id: 123 },
    { ...recovered, botUrl: "invalid" },
    { ...recovered, confirmationCode: 123 },
    {
      id,
      state: "review",
      confirmation: id,
      preview: {
        email: "@",
        telegramId: "1234567",
        purchases: 0,
        payments: 0,
        rights: 0,
        lessons: 0,
        bookmarks: 0,
        renewals: 0,
      },
    },
  ]) {
    upstream = malformed;
    assert.equal((await status()).status, 502);
  }
  statusCode = 409;
  upstream = { error: ["pending"] };
  const malformedError = await status();
  assert.equal(malformedError.status, 502);
  assert.deepEqual(await malformedError.json(), { error: "unavailable" });
});

const cabinet = {
  email: "reader@example.test",
  author: false,
  club: { expires: null, previous: null },
  mine: 0,
  lives: false,
  navigator: false,
  courses: [],
};
await test("root offers both sign-in methods to a guest and opens Home for an account", async (t) => {
  const web = await startWebFixture((req, res) => {
    if (req.url !== "/api/v1/courses/cabinet") return json(res, 404, {});
    return json(res, 200, cabinet);
  });
  t.after(web.close);
  const guest = await fetch(web.url);
  assert.equal(guest.status, 200);
  const form = await guest.text();
  assert.match(form, /Получить код/);
  assert.match(form, /Войти через Telegram/);
  const home = await fetch(web.url, { headers: { cookie: "session=reader" } });
  assert.match(await home.text(), /<h1 class="h1">Главная<\/h1>/);
});

await test("a restricted lesson keeps its return address on the sign-in link", async (t) => {
  const web = await startWebFixture((_req, res) =>
    json(res, 401, { error: "course_required" }),
  );
  t.after(web.close);
  const path = "/lessons/11111111-1111-4111-8111-111111111111";
  const page = await fetch(web.url + path);
  assert.equal(page.status, 401);
  assert.ok(
    (await page.text()).includes(
      'href="/account?returnTo=' + encodeURIComponent(path) + '"',
    ),
  );
  const entry = await fetch(
    web.url + "/account?returnTo=" + encodeURIComponent(path),
  );
  assert.equal(entry.status, 200);
});

await test("Home and account expose personal tabs, all received files and profile appearance settings", async (t) => {
  const web = await startWebFixture((req, res) => {
    switch (req.url) {
      case "/api/v1/account":
        return json(res, 200, {
          accountId: "reader",
          role: "buyer",
          email: "reader@example.test",
        });
      case "/api/v1/courses/cabinet":
        return json(res, 200, cabinet);
      case "/api/v1/commerce/orders":
        return json(res, 200, []);
      case "/api/v1/courses/knowledge?filter=mine":
        return json(res, 200, { cards: [] });
      case "/api/v1/courses/library":
        return json(res, 200, {
          botFiles: Array.from({ length: 6 }, (_, index) => ({
            title: "Памятка " + (index + 1),
            content: "Текст",
          })),
          courses: [],
          materials: [],
          purchases: [],
        });
      case "/api/v1/courses/news-preference":
        return json(res, 200, { enabled: true });
      default:
        return json(res, 503, {});
    }
  });
  t.after(web.close);
  const home = await fetch(web.url, { headers: { cookie: "session=reader" } });
  const page = await home.text();
  for (const tab of ["Главная", "Курсы", "Знания"])
    assert.ok(page.includes("<span>" + tab + "</span></a>"));
  for (const [path, title, content] of [
    ["/?tab=courses", "Мои курсы", "Пока нет курсов"],
    ["/?tab=materials", "Мои материалы", "Памятка 6"],
    ["/account", "Кабинет", 'id="change-email"'],
    ["/account?tab=purchases", "Мои покупки", "Пока пусто"],
    ["/account?tab=notifications", "Уведомления", "Настроить уведомления"],
  ] as const) {
    const reply = await fetch(web.url + path, {
      headers: { cookie: "session=reader" },
    });
    assert.equal(reply.status, 200, path);
    const html = await reply.text();
    assert.ok(html.includes('href="' + path + '" aria-current="page"'), path);
    assert.ok(html.includes(title + "</h1>"), path);
    assert.ok(html.includes(content), path);
  }
  const guest = await fetch(web.url + "/?tab=materials");
  assert.doesNotMatch(await guest.text(), /Памятка 6|Мои материалы/);
  const profile = await (await fetch(web.url + "/account")).text();
  assert.match(profile, /data-theme-choice="system"[^>]*>Как в системе/);
  assert.match(profile, /reader@example\.test/);
  // Each notification setting explains itself; an unread one cannot be flipped.
  assert.match(
    profile,
    /class="sw on" role="switch" aria-checked="true" id="news-preference"[^>]*aria-describedby="news-help"/,
  );
  assert.match(profile, /id="reminders-preference"[^>]* disabled/);
  assert.match(profile, /Не удалось проверить/);
});

await test("a signed-in visitor of the entry page returns to the wanted place", async (t) => {
  const web = await startWebFixture((_req, res) =>
    json(res, 200, {
      accountId: "reader",
      role: "buyer",
      email: "reader@example.test",
    }),
  );
  t.after(web.close);
  const go = async (path: string) =>
    (
      await fetch(web.url + "/account?returnTo=" + encodeURIComponent(path), {
        redirect: "manual",
      })
    ).headers.get("location");
  const lesson = "/lessons/11111111-1111-4111-8111-111111111111";
  assert.equal(await go(lesson), lesson);
  assert.equal(await go("https://elsewhere.example"), "/");
});

await test("the usual sign-in address leads to the entry page and keeps only a safe return", async (t) => {
  const web = await startWebFixture((_req, res) =>
    json(res, 401, { error: "unauthorized" }),
  );
  t.after(web.close);
  const lesson = "/lessons/11111111-1111-4111-8111-111111111111";
  const offer = "/offers/11111111-1111-4111-8111-111111111111";
  const back = (path: string) =>
    "/account?returnTo=" + encodeURIComponent(path);
  for (const [query, location] of [
    ["", "/account"],
    ["?returnTo=" + encodeURIComponent(lesson), back(lesson)],
    ["?returnTo=" + encodeURIComponent(offer), back(offer)],
    [
      "?returnTo=" + encodeURIComponent("https://elsewhere.example"),
      "/account",
    ],
    ["?returnTo=" + encodeURIComponent("//elsewhere.example"), "/account"],
  ] as const) {
    const reply = await fetch(web.url + "/login" + query, {
      redirect: "manual",
    });
    assert.equal(reply.status, 303, query);
    assert.equal(reply.headers.get("location"), location, query);
    assert.equal(reply.headers.get("cache-control"), "no-store");
  }
  const slash = await fetch(web.url + "/login/", { redirect: "manual" });
  assert.equal(slash.headers.get("location"), "/account");
  const entry = await fetch(web.url + "/login");
  assert.equal(entry.status, 200);
  assert.match(await entry.text(), /Получить код/);
});

await test("isolated release entry names the test mailbox and omits Telegram sign-in", () => {
  const old = process.env.PLATFORM_LOCAL_DELIVERY;
  const oldTelegram = process.env.PLATFORM_LOCAL_TELEGRAM;
  try {
    process.env.PLATFORM_LOCAL_DELIVERY = "1";
    process.env.PLATFORM_LOCAL_TELEGRAM = "1";
    const html = accountPage();
    assert.match(html, /Mailpit/);
    assert.doesNotMatch(
      html,
      /class="authmark"|id="telegram-login"|data-telegram-login/,
    );
    assert.match(html, /id="code-form"/);
    delete process.env.PLATFORM_LOCAL_DELIVERY;
    assert.doesNotMatch(accountPage(), /id="telegram-login"|Mailpit/);
    delete process.env.PLATFORM_LOCAL_TELEGRAM;
    assert.match(accountPage(), /id="telegram-login"/);
  } finally {
    if (oldTelegram === undefined) delete process.env.PLATFORM_LOCAL_TELEGRAM;
    else process.env.PLATFORM_LOCAL_TELEGRAM = oldTelegram;
    if (old === undefined) delete process.env.PLATFORM_LOCAL_DELIVERY;
    else process.env.PLATFORM_LOCAL_DELIVERY = old;
  }
});

await test("club home puts shortcuts before onboarding and keeps saved items available", async (t) => {
  const web = await startWebFixture((req, res) => {
    if (req.url === "/api/v1/courses/cabinet")
      return json(res, 200, {
        ...cabinet,
        club: { lifetime: true, expires: null, previous: null },
        lives: true,
      });
    if (req.url === "/api/v1/community/club")
      return json(res, 200, {
        introduction: { video: "https://media.example.test/welcome" },
        linked: false,
        rows: [
          {
            id: "00000106-0000-4000-8000-000000000040",
            title: "Мастерская",
            kind: "group",
            state: "outside",
          },
        ],
      });
    return json(res, 503, {});
  });
  t.after(web.close);
  const body = await (
    await fetch(web.url, { headers: { cookie: "session=reader" } })
  ).text();
  assert.ok(body.includes('href="/courses/library?filter=saved"'));
  assert.ok(
    body.includes('href="/communities/00000106-0000-4000-8000-000000000040"'),
  );
  assert.match(
    body,
    /class="navtiles".*href="\/courses\/library\?filter=saved"[^>]*>.*>Закладки<.*class="start-club" href="\/club#community".*>0\/3<.*>Знакомство с клубом</s,
  );
  const seen = await (
    await fetch(web.url, {
      headers: { cookie: "session=reader; welcome_seen=club" },
    })
  ).text();
  assert.match(seen, /class="start-club".*?>1\/3</s);
  assert.ok(!body.includes('href="/club/navigation"'));
});

await test("new club members can open precisely their own programmes from an otherwise empty Home", async (t) => {
  const first = {
    id: "00000168-0000-4000-8000-000000000001",
    title: "Звук в студии",
    cover: "sound",
    modules: 0,
    lessons: 3,
    club: true,
    stopped: null,
    updated: false,
  };
  const second = {
    ...first,
    id: "00000168-0000-4000-8000-000000000002",
    title: "Цвет и свет",
    club: false,
  };
  const web = await startWebFixture((req, res) => {
    switch (req.url) {
      case "/api/v1/courses/cabinet":
        return json(res, 200, {
          ...cabinet,
          club: { lifetime: true, expires: null, previous: null },
          courses:
            req.headers.cookie === "session=other" ? [] : [first, second],
        });
      case "/api/v1/community/club":
        return json(res, 200, {
          introduction:
            req.headers.cookie === "session=new"
              ? { video: "https://media.example.test/hello" }
              : null,
          linked: true,
          rows: [],
        });
      case "/api/v1/courses/knowledge":
      case "/api/v1/courses/knowledge?filter=recent":
        return json(res, 200, { cards: [] });
      case "/api/v1/courses/announcements":
      case "/api/v1/courses/live":
        return json(res, 200, { items: [] });
      default:
        return json(res, 503, {});
    }
  });
  t.after(web.close);
  const links = async (session: string, path: string) => {
    const response = await fetch(web.url + path, {
      headers: { cookie: "session=" + session },
    });
    assert.equal(response.status, 200);
    const page = await response.text();
    return Array.from(
      page.matchAll(/href="(\/courses\/[\da-f-]{36}\?published=1)"/g),
      ([, route]) => route,
    );
  };
  const available = await links("member", "/?tab=courses");
  assert.deepEqual(
    available,
    [first, second].map((c) => `/courses/${c.id}?published=1`),
  );
  assert.deepEqual(await links("member", "/"), available);
  assert.deepEqual(await links("other", "/"), []);
  assert.deepEqual(await links("new", "/"), []);
});

await test("reader preview shares one dashboard across course, author, member and empty accounts", async (t) => {
  const materials = ["Введение", "Микрофон", "Дубль"].map((title, i) => ({
    id: "00000168-0000-4000-8000-00000000001" + i,
    title,
    open: true,
    completed: i === 0,
  }));
  const current = materials[1]!;
  const courseId = "00000168-0000-4000-8000-000000000001";
  const progress = {
    done: 1,
    total: 3,
    visitedAt: "2026-01-01T00:00:00Z",
    completedAt: null,
    newLessons: [],
    missing: null,
    resume: { ...current, route: `/courses/${courseId}/lessons/${current.id}` },
  };
  const course = {
    id: courseId,
    progress,
    title: "Звук в студии",
    cover: "sound",
    modules: 0,
    lessons: 3,
    club: false,
    stopped: null,
    updated: false,
  };
  const web = await startWebFixture(
    (req, res) => {
      const session = req.headers.cookie;
      const member = session === "session=member";
      switch (req.url) {
        case "/api/v1/courses/cabinet":
          return json(res, 200, {
            ...cabinet,
            author: session === "session=author",
            club: { ...cabinet.club, lifetime: member || undefined },
            courses:
              session === "session=empty"
                ? []
                : member
                  ? [
                      course,
                      {
                        ...course,
                        progress: {
                          ...progress,
                          visitedAt: "2026-02-01T00:00:00Z",
                          completedAt: "2026-01-31T00:00:00Z",
                          resume: {
                            ...current,
                            title: "Новый урок",
                            route: `/courses/00000168-0000-4000-8000-000000000002/lessons/${current.id}`,
                          },
                        },
                        id: "00000168-0000-4000-8000-000000000002",
                        title: "Свет",
                      },
                      ...Array.from({ length: 5 }, (_, i) => ({
                        ...course,
                        id: "00000168-0000-4000-8000-00000000000" + (i + 3),
                        title: "Камера " + i,
                        progress: undefined,
                      })),
                    ]
                  : [course],
          });
        case "/api/v1/courses/" + courseId:
          return json(res, 200, {
            ...course,
            materials,
            entries: materials.map((m, i) => ({
              id: "00000168-0000-4000-8000-00000000002" + i,
              materialId: m.id,
            })),
            full: true,
          });
        case "/api/v1/community/mine":
        case "/api/v1/community/club":
          return json(res, 200, {
            introduction: member
              ? { video: "https://media.example.test/hello" }
              : null,
            linked: true,
            rows: [],
          });
        case "/api/v1/courses/library":
          if (session === "session=reader") return json(res, 503, {});
          return json(res, 200, {
            courses: [],
            materials: [],
            purchases: null,
            botFiles:
              session === "session=member"
                ? [
                    {
                      id: "a".repeat(64),
                      title: "Давняя памятка",
                      content: "Текст",
                    },
                  ]
                : [],
          });
        case "/api/v1/courses/knowledge":
        case "/api/v1/courses/knowledge?filter=recent":
          return json(res, 200, { cards: [], topics: [], programmes: [] });
        case "/api/v1/courses/announcements":
          return json(res, 200, {
            items:
              session === "session=member"
                ? [
                    {
                      id: courseId,
                      title: "Объявление клуба",
                      text: "Скоро эфир",
                      link: null,
                      publishedAt: "2025-01-01T10:00:00Z",
                    },
                  ]
                : [],
          });
        case "/api/v1/courses/live":
          return json(res, 200, {
            items:
              session === "session=author"
                ? [
                    {
                      id: courseId,
                      courseId: null,
                      title: "Разбор записи",
                      at: "2025-01-01T10:00:00Z",
                      link: "https://example.test/live",
                      version: 1,
                      announced: true,
                      started: true,
                      materials: [current.id],
                      remind: false,
                    },
                  ]
                : [],
          });
        default:
          return json(res, 503, {});
      }
    },
    { STAND_SERVER_PREVIEW: "1", STAND_ROLE_KEY: "" },
  );
  t.after(web.close);
  for (const account of ["reader", "author", "member", "empty"]) {
    const body = await (
      await fetch(web.url, { headers: { cookie: "session=" + account } })
    ).text();
    assert.ok(body.includes('data-home="dashboard"'), account);
    const dashboard = body.slice(body.indexOf('data-home="dashboard"'));
    if (account === "reader")
      assert.match(
        dashboard,
        /Не удалось загрузить полученные файлы.*Повторить/s,
      );
    if (account === "member")
      assert.match(dashboard, /class="iprimary"[^>]*>[^]*?Продолжить<\/a>/);
    assert.equal(dashboard.includes("Объявление клуба"), account === "member");
    assert.doesNotMatch(
      dashboard,
      /Пробный онбординг|data-block="(saved|fresh|event|board)"|Закладки/,
    );
    if (account === "author") {
      assert.match(dashboard, /Разбор записи.*watchReplay.*Смотреть/s);
      assert.doesNotMatch(dashboard, /replayNav|airPlan|Подписка/);
      assert.match(dashboard, /clubPanel.*clubSteps/s);
    }
    const shelf = dashboard.match(
      /data-block="courses">(.*?)<\/section>/s,
    )?.[1];
    if (account === "empty") assert.equal(shelf, undefined);
    else {
      assert.ok(shelf);
      assert.match(dashboard, /i-study.*data-block="courses"/s);
      assert.match(shelf, /Мои курсы.*href="\/\?tab=courses"/s);
      assert.equal(
        shelf.match(/class="itile"/g)?.length,
        account === "member" ? 3 : 1,
      );
      assert.ok(
        shelf.includes('href="/courses/' + course.id + '?published=1"'),
      );
      if (account === "member") {
        assert.match(dashboard, /data-received="true"[^]*Давняя памятка/);
        assert.match(shelf, /Свет.*Звук в студии.*Камера 0/s);
        const mine = await fetch(web.url + "/?tab=courses", {
          headers: { cookie: "session=member" },
        });
        assert.match(
          await mine.text(),
          /Свет.*Звук в студии.*Камера 0.*Камера 1/s,
        );
        assert.doesNotMatch(shelf, /Камера 1/);
      }
    }
    if (account === "member") {
      assert.doesNotMatch(dashboard, /data-pick|Сменить/);
      assert.match(dashboard, /clubPanel.*clubSteps.*Подписка/s);
    } else if (account !== "author")
      assert.doesNotMatch(dashboard, /data-pick|clubPanel|navtiles/);
    if (account === "empty") {
      assert.doesNotMatch(dashboard, /i-study|hp-stack/);
      assert.match(dashboard, /Здесь появятся твои курсы/);
    } else {
      if (account === "member")
        assert.match(
          dashboard,
          /i-study.*Новый урок.*href="\/courses\/00000168-0000-4000-8000-000000000002\/lessons\//s,
        );
      else assert.ok(dashboard.includes(progress.resume.route));
      if (account !== "member")
        assert.doesNotMatch(dashboard, /data-block="next"/);
      assert.match(dashboard, /i-study.*Звук в студии/s);
      assert.ok(
        dashboard.includes('href="/courses/' + course.id + '?published=1"'),
      );
    }
  }
});

await test("only the author can inspect another reader view without changing their session", async (t) => {
  const web = await startWebFixture(
    (req, res) => {
      if (req.url === "/api/v1/courses/cabinet") {
        const cookie = req.headers.cookie ?? "";
        return json(res, 200, {
          ...cabinet,
          author:
            cookie.startsWith("session=author") &&
            !cookie.includes("author_reader_view="),
        });
      }
      if (req.url?.includes("/assets/")) {
        const cookie = req.headers.cookie;
        return json(
          res,
          cookie?.includes("author_reader_view=member") &&
            !cookie.includes("hidden_news=")
            ? 200
            : 403,
          {},
        );
      }
      return json(res, 503, {});
    },
    { STAND_SERVER_PREVIEW: "1" },
  );
  t.after(web.close);
  const open = (path: string, role = "author") =>
    fetch(web.url + path, { headers: { cookie: "session=" + role } });
  assert.equal((await open("/?viewAs=member", "reader")).status, 403);
  assert.doesNotMatch(
    await (await open("/", "reader")).text(),
    /data-view-switch/,
  );
  assert.match(await (await open("/")).text(), /Смотреть как/);
  for (const role of ["guest", "registered", "member"]) {
    const reply = await open("/?viewAs=" + role);
    assert.equal(reply.headers.get("set-cookie"), null);
    const html = await reply.text();
    assert.match(html, /Вернуться к автору/);
    assert.ok(html.includes('data-view-switch="' + role + '"'));
    if (role === "member") {
      assert.match(html, /Знакомство и чат скрыты/);
      assert.match(html, /src="\/home\.js"/);
      assert.doesNotMatch(html, /src="\/(community|knowledge|live)\.js"/);
      assert.match(html, /connect-src 'none'; form-action 'none'/);
    }
    assert.doesNotMatch(html, /aria-label="Админка"/);
  }
  const guest = await fetch(
    web.url + "/courses/library?filter=received&viewAs=guest",
    {
      headers: { cookie: "session=author" },
      redirect: "manual",
    },
  );
  assert.equal(guest.status, 401);
  assert.match(await guest.text(), /data-view-switch="guest"/);
  const key = "00000168-0000-4000-8000-000000000001";
  for (const prefix of ["/api/v1", "/api/v1/courses/" + key]) {
    const asset = prefix + "/lessons/" + key + "/assets/" + key;
    assert.equal(
      (await open(asset + "?viewAs=member", "author; hidden_news=synthetic"))
        .status,
      200,
    );
    assert.equal((await open(asset + "?viewAs=guest")).status, 403);
    assert.equal((await open(asset + "?viewAs=member", "reader")).status, 403);
  }
  assert.equal((await open("/?viewAs=author")).status, 400);
  assert.equal(
    (await open("/?viewAs=00000168-0000-4000-8000-000000000001")).status,
    404,
  );
  assert.equal((await open("/author?viewAs=member")).status, 404);
  assert.equal(
    (
      await fetch(web.url + "/?viewAs=member", {
        method: "POST",
        headers: { cookie: "session=author" },
      })
    ).status,
    404,
  );
  assert.match(await (await open("/")).text(), /aria-label="Админка"/);
});
