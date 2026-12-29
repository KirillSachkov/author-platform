import assert from "node:assert/strict";
import test from "node:test";
import { parseAuthorReply } from "../packages/contracts/author-reply.js";

await test("client accepts only the confirmed sales revision and the response to the requested operation", () => {
  const plan = {
    revision: 3,
    month: true,
    halfYear: false,
    year: true,
    lifetime: false,
  };
  const call = {
    tool: "sales",
    command: { action: "setClubSales", plan },
  } as const;
  const changed = { ...plan, revision: 4 };
  const check = (view: unknown) =>
    parseAuthorReply(call, { status: 200, view });
  assert.deepEqual(check(changed).view, changed);
  for (const wrong of [
    plan,
    { ...changed, year: false },
    { ok: true },
    { ...changed, extra: 1 },
  ]) {
    assert.throws(() => check(wrong));
  }
  // A plan that says nothing about three months cannot promise what the switch is.
  for (const quarter of [true, false])
    assert.deepEqual(check({ ...changed, quarter }).view, {
      ...changed,
      quarter,
    });
  const complete = {
    tool: "sales",
    command: { action: "setClubSales", plan: { ...plan, quarter: true } },
  } as const;
  const reply = (view: unknown) =>
    parseAuthorReply(complete, { status: 200, view });
  assert.deepEqual(reply({ ...changed, quarter: true }).view, {
    ...changed,
    quarter: true,
  });
  assert.throws(() => reply({ ...changed, quarter: false }));
  assert.throws(() => reply(changed));
  const conflict = { status: 409, view: { error: "request_rejected" } };
  assert.deepEqual(parseAuthorReply(call, conflict), conflict);
  const forbidden = { status: 403, view: { error: "permission_required" } };
  assert.deepEqual(parseAuthorReply(call, forbidden), forbidden);
  assert.throws(() =>
    parseAuthorReply(call, {
      ...forbidden,
      view: { error: "permission_required", token: "private" },
    }),
  );
});
await test("a list of payments stays distinct from a list of products and an empty transport response", () => {
  const call = { tool: "sales", command: { action: "payments" } } as const;
  assert.deepEqual(parseAuthorReply(call, { status: 200, view: [] }).view, {
    payments: [],
  });
  assert.throws(() =>
    parseAuthorReply(call, { status: 200, view: { offers: [] } }),
  );
  assert.throws(() => parseAuthorReply(call, { status: 204 }));
});

await test("reading a guide cannot be mistaken for saving or publishing one", () => {
  const id = "00000000-0000-4000-8000-000000000158";
  const draft = { title: "Студия", sections: [] };
  const item = {
    id,
    kind: "collection",
    scope: null,
    version: 2,
    draft,
    published: draft,
  };
  const list = { guides: [item], selections: [], targets: [] };
  const publish = {
    tool: "club",
    command: { action: "publish", id, version: 1 },
  } as const;
  const check = (view: unknown) =>
    parseAuthorReply(publish, { status: 200, view });
  assert.deepEqual(check(item).view, item);
  for (const wrong of [
    list,
    { ok: true },
    { ...item, id: id.replace("158", "159") },
    { ...item, version: 1 },
    { ...item, published: null },
  ])
    assert.throws(() => check(wrong));
  assert.throws(() =>
    parseAuthorReply(
      { tool: "club", command: { action: "list" } },
      { status: 200, view: item },
    ),
  );
  assert.throws(() =>
    parseAuthorReply(
      {
        tool: "club",
        command: {
          action: "save",
          id,
          version: 1,
          draft: { ...draft, title: "Другой текст" },
        },
      },
      { status: 200, view: item },
    ),
  );
});

await test("a successful funnel response matches the requested action, item and revision", () => {
  const id = "00000000-0000-4000-8000-000000000158";
  const other = id.replace("158", "159");
  const stop = {
    tool: "funnel",
    command: { action: "stop", versionId: id },
  } as const;
  const check = (view: unknown) =>
    parseAuthorReply(stop, { status: 200, view });
  assert.equal(check({ versionId: id, stopped: true }).view.stopped, true);
  for (const wrong of [
    { versionId: other, stopped: true },
    { versionId: id },
    { stopped: true },
    { versionId: id, stopped: false },
  ])
    assert.throws(() => check(wrong));
  const history = [
    { revision: 3, title: "Проверка", savedAt: "2026-03-17T00:00:00.000Z" },
  ];
  const draft = {
    title: "Проверка",
    target: { kind: "channel" },
    sendAt: null,
    body: { text: "Проверка" },
  };
  const item = {
    id,
    revision: 3,
    draft,
    operation: null,
    cancelled: false,
    history,
  };
  const read = (view: unknown) =>
    parseAuthorReply(
      { tool: "funnel", command: { action: "message", id, revision: 3 } },
      { status: 200, view },
    );
  assert.deepEqual(read(item).view, item);
  const upper = "AAAAAAAA-BBBB-4CCC-ADDD-EEEEEEEEEEEE";
  const fromDatabase = { ...item, id: upper.toLowerCase() };
  assert.deepEqual(
    parseAuthorReply(
      { tool: "funnel", command: { action: "message", id: upper } },
      { status: 200, view: fromDatabase },
    ).view,
    fromDatabase,
  );
  for (const wrong of [
    { ...item, id: other },
    { ...item, revision: 2 },
    { messages: [item] },
    { id, revision: 3 },
  ])
    assert.throws(() => read(wrong));
  assert.throws(() =>
    parseAuthorReply(
      { tool: "funnel", command: { action: "status", operationId: id } },
      { status: 200, view: { operationId: id } },
    ),
  );
  assert.throws(() =>
    parseAuthorReply(
      {
        tool: "funnel",
        command: { action: "publish", slug: "example", expectedRevision: 2 },
      },
      { status: 200, view: { revision: 3, valid: true } },
    ),
  );
});

await test("entry returns the exact bot URL including a controlled offline fallback", () => {
  const source = "proof_abc";
  const start = "f_" + source;
  const command = {
    action: "entry",
    source,
    versionId: "00000000-0000-4000-8000-000000000158",
  } as const;
  const read = (botUrl?: string) =>
    parseAuthorReply(
      { tool: "funnel", command },
      { status: 200, view: { source, start, botUrl } },
    );
  for (const url of [
    "https://t.me/ExampleTestBot?start=" + start,
    "https://telegram.invalid/author_platform_bot?start=" + start,
  ]) {
    assert.equal(read(url).view.botUrl, url);
    for (const wrong of [
      undefined,
      url.replace("https:", "http:"),
      url.replace("://", "://name@"),
      url + "x",
      url + "&extra=wrong",
      url + "#injected",
      url.replace("?", "/path?"),
      "https://other.invalid/example?start=" + start,
    ])
      assert.throws(() => read(wrong));
  }
});

await test("funnel catalog sends validated fields only and media receipt matches the bytes", () => {
  const id = "00000000-0000-4000-8000-000000000158";
  const lesson = { id, title: "Свет", open: false, videoBlocks: [id] };
  const catalog = {
    drafts: [],
    sources: [],
    versions: [],
    publications: [{ ...lesson, other: "never" }],
  };
  const result = parseAuthorReply(
    { tool: "funnel", command: { action: "list" } },
    { status: 200, view: catalog },
  );
  assert.deepEqual(result.view.publications, [lesson]);
  const command = {
    action: "uploadMedia",
    name: " lesson.txt ",
    kind: "document",
    data: "YQ==",
  } as const;
  const asset = {
    id,
    name: "lesson.txt",
    kind: "document",
    bytes: 1,
    sha256: "1".repeat(64),
    mime: "text/plain",
  };
  const parse = (bytes: number) =>
    parseAuthorReply(
      { tool: "funnel", command },
      { status: 200, view: { asset: { ...asset, bytes } } },
    );
  assert.deepEqual(parse(1).view.asset, asset);
  assert.throws(() => parse(2048));
});

await test("reading publication facts does not return the owner's progress, reading history, or private purchases", () => {
  const id = "00000000-0000-4000-8000-000000000158";
  const summary = {
    id,
    title: "Свет",
    open: true,
    courses: [],
    live: true,
    fact: { kind: "text", minutes: 2, publishedAt: null, topic: null },
  };
  const full = {
    ...summary,
    saved: true,
    recent: "yesterday",
    received: [{ source: "private" }],
    fact: { ...summary.fact, position: 72 },
  };
  const result = parseAuthorReply(
    { tool: "material_draft", command: { action: "library" } },
    { status: 200, view: { author: true, cards: [full] } },
  );
  assert.deepEqual(result.view, { author: true, cards: [summary] });
});
