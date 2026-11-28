import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";

const route = "/author/verification";
const revision = "0".repeat(40);

await test("only a local author can open platform verification from home or directly", async (t) => {
  let authorRequests = 0;
  const api: Parameters<typeof startWebFixture>[0] = (req, res) => {
    if (req.url === "/api/v1/stand") {
      return json(res, 200, { version: 1, revision, sample: "Пробный урок" });
    }
    assert.equal(req.url, "/api/v1/author");
    authorRequests++;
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
  const local = await startWebFixture(api, { PLATFORM_VERIFICATION: "local" });
  t.after(local.close);
  const publicWeb = await startWebFixture(api);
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
    assert.equal(
      (await home.text()).includes('href="' + route + '"'),
      role === "author",
    );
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
  const initial = await read();
  assert.match(initial, /cfebc9cf05338be6ea83b7fcaec6a9c202b4fbc5/);
  assert.match(initial, /Нужна повторная проверка/);
  assert.match(initial, /Запланировано/);
  assert.doesNotMatch(initial, /<span class="status" data-status="passed"/);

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
          revision,
          date: "2026-11-28",
          result: "passed",
          provider: "none",
          actual: "Права проверены",
          reference: "access.json",
        },
      ],
    }),
  );
  const page = await read();
  assert.match(page, /<span class="status" data-status="passed"/);
  assert.match(page, /<span class="status" data-status="failed"/);
  assert.match(page, /Управляемый тестовый ответ/);
  assert.match(page, /Внешний сервис/);
  assert.match(page, /SMTP отклонил письмо/);
  assert.match(page, /Принято владельцем/);
  assert.match(page, /Личная приёмка ожидается/);
});
