import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";

import { renderScenario } from "../apps/web/feature-check-page.js";

const route = "/author/verification";
const revision = "a".repeat(40);
const historicalRevision = "cfebc9cf05338be6ea83b7fcaec6a9c202b4fbc5";

await test("a planned scenario shows the future route and awaits owner acceptance", () => {
  const article = renderScenario(
    {
      issue: 1000,
      title: "Запись на практикум",
      status: "planned",
      role: "Участник",
      target: { kind: "route", value: "/workshop" },
      steps: ["Открой запись на практикум."],
      expected: "Открывается форма записи.",
      evidence: [],
      ownerAcceptance: [],
    },
    false,
    revision,
  );
  assert.match(article, /data-status="planned">Запланировано</);
  assert.match(article, /<code>\/workshop<\/code>/);
  assert.doesNotMatch(article, /href="\/workshop"/);
  assert.match(article, /Личная приёмка ожидается/);
});

await test("only a local author can open platform verification, and only directly", async (t) => {
  let authorRequests = 0;
  const api: Parameters<typeof startWebFixture>[0] = (req, res) => {
    if (req.url === "/api/v1/stand") {
      return json(res, 200, { version: 1, revision, sample: "Пробный урок" });
    }
    if (req.url === "/api/v1/courses/cabinet")
      return req.headers.cookie === "session=author" ||
        req.headers.cookie === "session=buyer"
        ? json(res, 200, {
            email: "reader@example.test",
            author: req.headers.cookie === "session=author",
            club: { expires: null, previous: null },
            mine: 0,
            lives: false,
            navigator: false,
            courses: [],
          })
        : json(res, 401, { error: "unauthorized" });
    if (!["/api/v1/author", "/api/v1/account"].includes(req.url ?? ""))
      return json(res, 503, { error: "unavailable" });
    if (req.url === "/api/v1/author") authorRequests++;
    switch (req.headers.cookie) {
      case "session=author":
        return json(res, 200, {
          accountId: "fixture",
          email: "author@example.test",
          role: "author",
        });
      case "session=buyer":
        return json(res, 403, { error: "forbidden" });
      case "session=unavailable":
        return json(res, 503, { error: "unavailable" });
      default:
        return json(res, 401, { error: "unauthorized" });
    }
  };
  const local = await startWebFixture(api, {
    PLATFORM_VERIFICATION: "local",
    REVISION: revision,
  });
  t.after(local.close);
  const publicWeb = await startWebFixture(api, { REVISION: revision });
  t.after(publicWeb.close);

  const request = (url: string, path: string, role: string) =>
    fetch(url + path, { headers: { Cookie: "session=" + role } });

  for (const [role, status] of [
    ["guest", 401],
    ["buyer", 403],
    ["unavailable", 503],
    ["author", 200],
  ] as const) {
    const direct = await request(local.url, route, role);
    assert.equal(direct.status, status, role);
    assert.equal(direct.headers.get("cache-control"), "no-store");
    assert.equal(
      (await direct.text()).includes("Вход по почтовому коду"),
      role === "author",
    );
    const home = await request(local.url, "/", role);
    assert.doesNotMatch(await home.text(), /Проверка платформы/);
  }
  const count = authorRequests;
  assert.equal((await request(publicWeb.url, route, "author")).status, 404);
  assert.doesNotMatch(
    await (await request(publicWeb.url, "/", "author")).text(),
    /Проверка платформы/,
  );
  assert.equal(authorRequests, count);
});

await test("verification displays legacy records, current results, and separate owner acceptance", async (t) => {
  const evidence = await mkdtemp(join(tmpdir(), "platform-checks-"));
  t.after(() => rm(evidence, { recursive: true, force: true }));
  const web = await startWebFixture(
    (_req, res) =>
      json(res, 200, {
        accountId: "fixture",
        email: "author@example.test",
        role: "author",
      }),
    {
      REVISION: revision,
      PLATFORM_VERIFICATION: "local",
      PLATFORM_VERIFICATION_EVIDENCE: evidence,
    },
  );
  t.after(web.close);

  const read = async () => {
    const response = await fetch(web.url + route, {
      headers: { Cookie: "session=author" },
    });
    assert.equal(response.status, 200);
    return response.text();
  };
  function card(page: string, issue: number) {
    const article = page
      .split(`<article id="check-${issue}">`)[1]
      ?.split("</article>")[0];
    assert(article, `Missing scenario #${issue}`);
    return article;
  }

  await writeFile(
    join(evidence, "114.json"),
    JSON.stringify({
      evidence: [
        {
          revision,
          date: "2026-12-13",
          result: "passed",
          provider: "controlled",
          actual: "Два размещения проверены локально",
          reference: "synthetic/receipt.json",
        },
      ],
    }),
  );
  const initial = await read();
  const rehearsal = card(initial, 114);
  assert.match(rehearsal, /synthetic\/receipt.json/);
  assert.match(rehearsal, /data-status="in-progress"/);
  assert.match(rehearsal, /Личная приёмка ожидается/);
  assert.match(card(initial, 25), new RegExp(historicalRevision));
  assert.match(card(initial, 25), /Нужна повторная проверка/);
  assert.match(card(initial, 115), /Утренний свет/);
  assert.match(card(initial, 115), /Личная приёмка ожидается/);
  assert.match(card(initial, 22), /data-status="available"/);
  assert.doesNotMatch(card(initial, 25), /data-status="passed"/);
  assert.match(card(initial, 25), /Личная приёмка ожидается/);

  await writeFile(
    join(evidence, "25.json"),
    JSON.stringify({
      evidence: [
        {
          revision,
          date: "2026-11-28",
          result: "passed",
          provider: "controlled",
          actual: "Код получен в тестовом ящике",
          reference: "mailpit.json",
        },
        {
          revision,
          date: "2026-11-28",
          result: "failed",
          provider: "external",
          actual: "SMTP отклонил письмо",
          reference: "smtp.json",
        },
      ],
      ownerAcceptance: [
        {
          revision,
          date: "2026-11-28",
          result: "accepted",
          reference: "owner.md",
        },
      ],
    }),
  );
  await writeFile(
    join(evidence, "26.json"),
    JSON.stringify({
      evidence: [
        {
          revision: revision.toUpperCase(),
          date: "2026-11-28",
          result: "passed",
          provider: "none",
          actual: "Права проверены",
          reference: "access.json",
        },
        {
          revision,
          date: "2026-11-28",
          result: "failed",
          provider: "none",
          channel: "browser",
          actual: "Нет кнопки",
          reference: "access.json",
        },
        {
          revision,
          date: "2026-11-27",
          result: "failed",
          provider: "none",
          actual: "Предыдущая проверка вернула ошибку",
          reference: "earlier.json",
        },
      ],
    }),
  );
  await writeFile(
    join(evidence, "120.json"),
    JSON.stringify({
      evidence: [
        {
          revision,
          date: "2026-12-13",
          result: "passed",
          provider: "controlled",
          actual: "Последняя правка сохранена при возврате",
          reference: "stand/recovery.json",
        },
      ],
    }),
  );
  const page = await read();
  const cutover = card(page, 120);
  assert.match(cutover, /stand\/recovery.json/);
  assert.match(cutover, /resumedDraftVersion/);
  assert.match(cutover, /data-status="in-progress"/);
  assert.match(cutover, /Личная приёмка ожидается/);
  const email = card(page, 25);
  assert.match(email, /data-status="failed"/);
  assert.match(email, /Управляемый тестовый ответ/);
  assert.match(email, /Внешний сервис/);
  assert.match(email, /SMTP отклонил письмо/);
  assert.match(email, /Принято владельцем/);
  assert.match(email, new RegExp(revision));
  const verification = card(page, 26);
  assert.match(verification, /Браузер/);
  assert.match(verification, /Автотест/);
  assert.match(verification, /data-status="failed"/);
  assert.match(verification, new RegExp(revision));
  assert.match(verification, /Личная приёмка ожидается/);
  assert.doesNotMatch(verification, /Принято владельцем/);

  await writeFile(
    join(evidence, "25.json"),
    JSON.stringify({
      evidence: [
        {
          revision,
          date: "2026-11-28",
          result: "passed",
          provider: "controlled",
          channel: "external",
          actual: "Имитация банка",
          reference: "controlled.json",
        },
      ],
    }),
  );
  const mislabeled = card(await read(), 25);
  assert.match(mislabeled, /Не удалось прочитать локальное доказательство/);
  assert.doesNotMatch(mislabeled, /Проверка с сервисом · Проверено/);
  await writeFile(join(evidence, "25.json"), "{");
  const damaged = card(await read(), 25);
  assert.match(damaged, /Не удалось прочитать локальное доказательство/);
  assert.match(damaged, /data-status="available"/);

  const updated = await startWebFixture(
    (_req, res) =>
      json(res, 200, {
        accountId: "fixture",
        email: "author@example.test",
        role: "author",
      }),
    {
      REVISION: "b".repeat(40),
      PLATFORM_VERIFICATION: "local",
      PLATFORM_VERIFICATION_EVIDENCE: evidence,
    },
  );
  t.after(updated.close);
  const response = await fetch(updated.url + route, {
    headers: { Cookie: "session=author" },
  });
  assert.equal(response.status, 200);
  const updatedPage = await response.text();
  assert.match(updatedPage, new RegExp(`<code>${"b".repeat(40)}</code>`));
  const historical = card(updatedPage, 26);
  assert.match(historical, /data-status="available"/);
  assert.match(historical, /Нужна повторная проверка/);
  assert.match(historical, new RegExp(revision));
  assert.doesNotMatch(historical, /data-status="passed"/);
});

await test("an owner can start each prepared situation from verification", async (t) => {
  const web = await startWebFixture(
    (_req, res) =>
      json(res, 200, {
        accountId: "fixture",
        email: "owner@example.test",
        role: "author",
      }),
    { PLATFORM_VERIFICATION: "local", REVISION: revision },
  );
  t.after(web.close);
  const page = await (
    await fetch(web.url + route, { headers: { Cookie: "session=owner" } })
  ).text();
  for (const name of [
    "Первый визит",
    "Возвращение ученика",
    "Работа автора",
    "Приглашение в Telegram",
    "Репетиция переноса курса",
    "Окончание включённого года клуба",
    "Бессрочное членство после переноса",
  ]) {
    assert.ok(page.includes(name), name);
  }
  assert.equal(page.match(/>Начать<\/button>/g)?.length, 7);
});

await test("only the signed-in owner can manage local runs with same-origin forms", async (t) => {
  const api: Parameters<typeof startWebFixture>[0] = (req, res) =>
    json(res, req.headers.cookie === "role=learner" ? 403 : 401, {});
  const local = await startWebFixture(api, { PLATFORM_VERIFICATION: "local" });
  const publicWeb = await startWebFixture(api);
  t.after(local.close);
  t.after(publicWeb.close);
  const path = route + "/runs/start/author";
  for (const [web, cookie, origin, status] of [
    [local, "", local.url, 401],
    [local, "role=learner", local.url, 403],
    [local, "role=owner", "https://example.test", 403],
    [publicWeb, "role=owner", publicWeb.url, 404],
  ] as const) {
    const response = await fetch(web.url + path, {
      method: "POST",
      headers: { Origin: origin, Cookie: cookie },
    });
    assert.equal(response.status, status);
  }
});

await test("отчёт о бессрочном переносе требует подтверждения результатов после перехода", async () => {
  const { lifetimeReport } = await import("../packages/contracts/scenarios.js");
  const cutover = "2026-01-01T00:00:00.000Z";
  const report = { revision, cohort: { phase: "scheduled", cutover } };
  assert.ok(lifetimeReport.safeParse(report).success);
  for (const phase of ["lifetime", "unknown"]) {
    assert.ok(
      !lifetimeReport.safeParse({ ...report, cohort: { phase, cutover } })
        .success,
    );
  }
  assert.ok(!lifetimeReport.safeParse(undefined).success);
  const review = ["renewal:overlap"];
  const second = { review: [...review, "prepayment:overlap"] };
  const cohort = {
    phase: "lifetime",
    cutover,
    observedAt: "2027-01-02T00:00:00.000Z",
    review,
    second,
    lifetimeCount: 2,
    paymentDelta: 0,
    unchangedBilling: true,
    progressRetained: true,
    learnerAndSupport: true,
    existingMembershipHeld: true,
  };
  assert.deepEqual(lifetimeReport.parse({ revision, cohort }), {
    revision,
    cohort,
  });
  for (const invalid of [
    { second: undefined },
    { review: ["unknown:overlap"] },
    { second: { review: ["prepayment:"] } },
  ]) {
    assert.ok(
      !lifetimeReport.safeParse({ revision, cohort: { ...cohort, ...invalid } })
        .success,
    );
  }
});

await test("an author can record a run for this build from the registry and read it by API", async (t) => {
  const reports: unknown[] = [];
  const api = "/api/v1/author/checks";
  const web = await startWebFixture(
    async (req, res) => {
      if (req.url === api) {
        if (req.method === "GET") return json(res, 200, reports);
        let body = "";
        for await (const chunk of req as AsyncIterable<Buffer>)
          body += chunk.toString();
        const entry: unknown = JSON.parse(body);
        reports.push({ ...(entry as object), date: "2026-12-12" });
        return json(res, 200, { ok: true });
      }
      return json(res, 200, {
        accountId: "fixture",
        email: "author@example.test",
        role: "author",
      });
    },
    { REVISION: revision, PLATFORM_VERIFICATION: "local" },
  );
  t.after(web.close);
  const headers = { cookie: "session=owner", origin: web.url };
  const formId = async () =>
    (await (await fetch(web.url + route, { headers })).text()).match(
      /name="command" value="([a-f0-9-]{36})"/,
    )?.[1];
  const command = await formId();
  assert.ok(command);
  assert.notEqual(await formId(), command);
  const fields = {
    command,
    revision,
    issue: "26",
    channel: "browser",
    provider: "controlled",
    result: "failed",
    reference: "review.webm",
    actual: "Нет даты окончания",
    expected: "Видна дата",
    problems: "Не указано число",
    next: "Повторить после исправления",
  };
  const invalid = await fetch(web.url + api, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ ...fields, issue: 26, channel: "external" }),
  });
  assert.equal(invalid.status, 400);
  const submit = await fetch(web.url + route + "/record", {
    method: "POST",
    headers,
    body: new URLSearchParams(fields),
    redirect: "manual",
  });
  assert.equal(submit.status, 303);
  const page = await (await fetch(web.url + route, { headers })).text();
  assert.match(page, /Нет даты окончания/);
  assert.match(page, /Видна дата/);
  assert.match(page, /Не указано число/);
  assert.match(page, /Повторить после исправления/);
  assert.match(page, /Браузер · Проверка не прошла/);
  const read = await fetch(web.url + api, { headers });
  assert.equal(read.status, 200);
  assert.deepEqual(await read.json(), [
    { ...fields, issue: 26, date: "2026-12-12" },
  ]);
});
