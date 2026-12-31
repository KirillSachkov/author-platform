import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  existsSync,
  renameSync,
  writeFileSync,
  symlinkSync,
} from "node:fs";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import { prepareClubDelivery } from "../apps/server/modules/catalogue/club-library-bundle.js";

const source: unknown = JSON.parse(
  readFileSync("tests/fixtures/club-library.json", "utf8"),
);
const delivery = prepareClubDelivery(
  source,
  { componentId: "review", optional: [] },
  true,
)!;
const secret = "A".repeat(43);
const started = () => ({
  id: "req_123",
  code: "012345",
  secret,
  expiresAt: new Date(Date.now() + 60000).toISOString(),
});
const api = "/api/v1/courses/club-library/";
type Reply = [number, string, Record<string, string>?, number?];

async function run(
  t: TestContext,
  replies: Reply[],
  options: {
    intent?: boolean;
    sha256?: string;
    args?: string[];
    cwd?: string;
  } = {},
) {
  const cwd = options.cwd ?? mkdtempSync(join(tmpdir(), "club-"));
  if (!options.cwd)
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const calls: {
    method: string | undefined;
    path: string | undefined;
    body: unknown;
    headers: IncomingHttpHeaders;
  }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8").on("data", (chunk: string) => {
      body += chunk;
    });
    req.on("end", () => {
      calls.push({
        method: req.method,
        path: req.url,
        headers: req.headers,
        body: JSON.parse(body) as unknown,
      });
      const [status, data, headers, delay] = replies.shift() ?? [500, "{}"];
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        ...headers,
      });
      if (delay) setTimeout(() => res.end(data), delay).unref();
      else res.end(data);
    });
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  try {
    const result = await new Promise<{
      ok: boolean;
      stdout: string;
      stderr: string;
    }>((done) => {
      execFile(
        "python3",
        [
          "-I",
          resolve("apps/web/assets/club-client.py"),
          "--origin",
          origin,
          "--selection-id",
          "sel_123",
          ...(options.intent
            ? ["--bundle=weekly@1.2.0"]
            : ["--sha256", options.sha256 ?? delivery.sha256]),
          "--output",
          "new",
          ...(options.args ?? []),
        ],
        { cwd, timeout: 10000 },
        (error, stdout, stderr) => done({ ok: !error, stdout, stderr }),
      );
    });
    assert.ok(!(result.stdout + result.stderr).includes(secret));
    assert.doesNotMatch(result.stderr, /Traceback/);
    return { ...result, cwd, origin, calls, output: join(cwd, "new") };
  } finally {
    server.close();
  }
}

await test("client polls without cookies, separates code from URL and saves only verified files", async (t) => {
  const result = await run(t, [
    [200, JSON.stringify(started()), { "Set-Cookie": "session=invalid" }],
    [202, '{"status":"pending"}'],
    [200, delivery.body],
  ]);
  assert.ok(result.ok, result.stderr);
  assert.ok(
    result.stdout.includes(result.origin + "/club-library/confirm/req_123\n"),
  );
  assert.match(result.stdout, /Код: 012345\n/);
  const poll = {
    method: "POST",
    path: api + "receive",
    body: { id: "req_123", secret },
  };
  assert.deepEqual(
    result.calls.map(({ method, path, body }) => ({ method, path, body })),
    [
      { method: "POST", path: api + "start", body: { selectionId: "sel_123" } },
      poll,
      poll,
    ],
  );
  for (const { headers } of result.calls) {
    assert.equal(headers.cookie, undefined);
    assert.equal(headers.authorization, undefined);
    assert.equal(headers["content-type"], "application/json");
  }
  assert.equal(
    readFileSync(join(result.output, "bundle.json"), "utf8"),
    delivery.body,
  );
  assert.equal(
    readFileSync(join(result.output, "files/week/notes.txt"), "utf8"),
    "Заметки\nСреда – проверили три макета.\n",
  );
  assert.ok(!existsSync(join(result.output, "files/week/chart.txt")));
});

await test("client refuses expired or malformed start before printing or polling", async (t) => {
  for (const bad of [
    { expiresAt: "2000-01-01T00:00:00.000Z" },
    { expiresAt: "never" },
    { id: "../other" },
    { secret: "short" },
    { code: "012345\n" },
    { other: 1 },
  ]) {
    const result = await run(t, [
      [200, JSON.stringify({ ...started(), ...bad })],
    ]);
    assert.equal(result.ok, false);
    assert.equal(result.calls.length, 1);
    assert.equal(result.stdout, "");
  }
});

await test("client stops on refusals and redirects without forwarding or logging secrets", async (t) => {
  for (const [status, message] of [
    [307, /перенаправ/i],
    [403, /отказ/i],
    [409, /использован/i],
    [410, /отмен/i],
    [429, /много/i],
  ] as const) {
    const result = await run(t, [
      [200, JSON.stringify(started())],
      [status, secret, { Location: "/other" }],
    ]);
    assert.equal(result.ok, false);
    assert.match(result.stderr, message);
    assert.equal(result.calls.length, 2);
    assert.ok(!existsSync(result.output));
  }
});

await test("client checks the destination and public arguments before contacting the platform", async (t) => {
  for (const args of [
    ["--sha256", "bad"],
    ["--selection-id", "x/y"],
    ["--output", "."],
  ]) {
    const result = await run(t, [], { args });
    assert.equal(result.ok, false);
    assert.deepEqual(result.calls, []);
  }
  for (const origin of [
    "http://example.test",
    "https://user@site.test",
    "https://site.test/a",
    "https://site.test?x",
    "https://site.test#x",
  ]) {
    const result = await run(t, [], { args: ["--origin", origin] });
    assert.match(result.stderr, /адрес/i);
  }
});

function digest(body: string) {
  return createHash("sha256").update(body).digest("hex");
}
function served(body: string): Reply[] {
  return [
    [200, JSON.stringify(started())],
    [200, body],
  ];
}

await test("even a matching body hash cannot authorize unsafe files or invalid envelopes", async (t) => {
  const b = delivery.bundle;
  const first = b.components[0]!;
  const file = first.files[0]!;
  const replaceFile = (change: object) =>
    JSON.stringify({
      ...b,
      components: [
        { ...first, files: [{ ...file, ...change }] },
        ...b.components.slice(1),
      ],
    });
  for (const body of [
    ...[
      "../x",
      "AUX.txt",
      "week/summary.txt",
      "Week/mixed",
      "week/SUMMARY.TXT",
      "week",
      "week/summary.txt/child",
      "x.",
    ].map((path) => replaceFile({ path })),
    replaceFile({ data: "changed" }),
    replaceFile({ data: "", sha256: digest("") }),
    replaceFile({
      data: "x".repeat(131073),
      sha256: digest("x".repeat(131073)),
    }),
    JSON.stringify({ ...b, access: "public" }),
    JSON.stringify({ ...b, components: [] }),
    '{"format":1}',
    "[]",
    delivery.body + " ".repeat(512 * 1024),
  ]) {
    const result = await run(t, served(body), { sha256: digest(body) });
    assert.equal(result.ok, false, body.slice(0, 100));
    assert.ok(!existsSync(result.output));
    assert.ok(!existsSync(join(result.cwd, "x")));
  }
  const changed = await run(t, served(delivery.body + "\n"));
  assert.match(changed.stderr, /хеш/i);
  assert.ok(!existsSync(changed.output));
});

await test("client compares snapshots locally and preserves an edited installation", async (t) => {
  const original = prepareClubDelivery(source, { optional: [] }, true)!;
  const first = await run(t, served(original.body), {
    sha256: original.sha256,
  });
  assert.ok(first.ok, first.stderr);
  const cwd = first.cwd;
  const old = join(cwd, "old");
  renameSync(first.output, old);
  const userFile = join(old, "files/week/notes.txt");
  writeFileSync(userFile, "Личная правка");
  const next = prepareClubDelivery(
    source,
    { componentId: "review", optional: ["chart"] },
    true,
  )!.bundle;
  next.version = "1.3.0";
  const c = next.components[0]!;
  c.version = "1.1.0";
  const file = c.files[0]!;
  file.data = "Изменено\n";
  file.sha256 = digest(file.data);
  const body = JSON.stringify(next);
  const result = await run(t, served(body), {
    cwd,
    sha256: digest(body),
    args: ["--previous", "old"],
  });
  assert.ok(result.ok, result.stderr);
  for (const label of [
    "1.2.0 → 1.3.0",
    "notes 1.0.0 → 1.1.0",
    "+ week/chart.txt",
    "– week/agenda.txt",
    "~ week/notes.txt",
  ])
    assert.ok(result.stdout.includes(label), result.stdout);
  assert.ok(!JSON.stringify(result.calls).includes("Личная правка"));
  assert.equal(readFileSync(userFile, "utf8"), "Личная правка");
  assert.equal(readFileSync(join(old, "bundle.json"), "utf8"), original.body);
  const repeated = await run(t, served(delivery.body), { cwd });
  assert.equal(repeated.ok, false);
  assert.equal(repeated.calls.length, 0);
  assert.equal(readFileSync(join(result.output, "bundle.json"), "utf8"), body);
  symlinkSync(old, join(cwd, "link"));
  const linked = await run(t, served(delivery.body), {
    cwd,
    args: ["--output", "link"],
  });
  assert.equal(linked.calls.length, 0);
});

await test("client bounds a receive that stalls past the confirmation deadline", async (t) => {
  const expiresAt = new Date(Date.now() + 1500).toISOString();
  const result = await run(t, [
    [200, JSON.stringify({ ...started(), expiresAt })],
    [200, delivery.body, {}, 3000],
  ]);
  assert.equal(result.ok, false);
  assert.match(result.stderr, /ожидания ответа/i);
  assert.ok(!existsSync(result.output));
});

await test("client requires explicit roots, pins the start hash and rejects extra components", async (t) => {
  const request = (args: string[], hash = delivery.sha256) =>
    run(
      t,
      [
        [200, JSON.stringify({ ...started(), sha256: hash })],
        [200, delivery.body],
      ],
      { intent: true, args },
    );
  for (const args of [[], ["--whole", "--component=notes"]]) {
    const rejected = await request(args);
    assert.ok(!rejected.ok && !rejected.calls.length);
  }
  for (const invalid of [
    await request(["--component=notes"]),
    await request(["--component=review"], "0".repeat(64)),
  ]) {
    assert.ok(!invalid.ok && !existsSync(invalid.output));
  }
  const ok = await request(["--component=review"]);
  assert.ok(ok.ok && ok.stdout.includes(delivery.sha256));
  assert.deepEqual(ok.calls[0]?.body, {
    selectionId: "sel_123",
    choice: { components: ["review"] },
  });
});

await test("client accepts only the named collection with exactly its dependency closure", async (t) => {
  const choice = { collectionId: "reading" };
  const bundle = {
    ...delivery.bundle,
    collections: [
      {
        id: "reading",
        title: "Чтение",
        purpose: "Сверить",
        components: ["review"],
      },
    ],
  };
  for (const [data, ok] of [
    [bundle, true],
    [delivery.bundle, false],
    [
      {
        ...bundle,
        collections: [{ ...bundle.collections[0], components: ["notes"] }],
      },
      false,
    ],
  ] as const) {
    const body = JSON.stringify(data);
    const result = await run(
      t,
      [
        [
          200,
          JSON.stringify({
            ...started(),
            sha256: createHash("sha256").update(body).digest("hex"),
          }),
        ],
        [200, body],
      ],
      { intent: true, args: ["--collection=reading"] },
    );
    assert.equal(result.ok, ok, result.stderr);
    assert.deepEqual(result.calls[0]?.body, { selectionId: "sel_123", choice });
    assert.equal(existsSync(result.output), ok);
  }
});
