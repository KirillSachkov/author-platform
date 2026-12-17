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

await test("recording views requires the server to confirm this source and value", () => {
  const cmd = {
    action: "recordViews",
    source: "proof_00001111",
    views: 7,
  } as const;
  const parse = (source: string, views: number) =>
    parseAuthorReply(
      { tool: "analytics", command: cmd },
      { status: 200, view: { source, views } },
    );
  assert.equal(parse(cmd.source, 7).view.views, 7);
  assert.throws(() => parse(cmd.source, 6));
  assert.throws(() => parse("proof_00002222", 7));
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
