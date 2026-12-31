import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseAuthorReply } from "../packages/contracts/author-reply.js";
import { authorCall } from "../packages/contracts/author-api.js";
import { requiredPermissions } from "../packages/contracts/author-permissions.js";

function allowed(tool: string, command: unknown, ...permissions: string[]) {
  const operation = authorCall.parse({ tool, command });
  return requiredPermissions(operation).every((p) => permissions.includes(p));
}

await test("draft rights never include publishing a lesson, notifying readers or sending a test", () => {
  const lesson = {
    action: "addLesson",
    courseId: randomUUID(),
    title: "Первый урок",
    text: "Задача",
    version: 1,
    publish: false,
  };
  assert.ok(allowed("programme", lesson, "draft"));
  assert.equal(
    allowed("programme", { ...lesson, publish: true }, "draft"),
    false,
  );
  assert.equal(
    allowed(
      "funnel",
      {
        action: "test",
        slug: "lesson",
        expectedRevision: 2,
        operationId: randomUUID(),
      },
      "draft",
    ),
    false,
  );
  const live = {
    action: "live",
    command: { action: "start", id: randomUUID(), version: 1, notify: true },
  };
  assert.equal(allowed("programme", live, "publish"), false);
  assert.ok(allowed("programme", live, "publish", "send"));
});

await test("consulting a sales plan cannot change it and client rights cannot be supplied in a call", () => {
  assert.ok(allowed("sales", { action: "enrollment" }, "read"));
  const plan = { revision: 0, mode: "closed", window: null };
  assert.equal(
    allowed("sales", { action: "setEnrollment", plan }, "read", "draft"),
    false,
  );
  assert.ok(allowed("sales", { action: "setEnrollment", plan }, "sales"));
  assert.equal(
    authorCall.safeParse({
      tool: "sales",
      command: { action: "setEnrollment", plan },
      permissions: ["sales"],
    }).success,
    false,
  );
  assert.equal(
    authorCall.safeParse({ tool: "settings", command: { action: "connect" } })
      .success,
    false,
  );
});

await test("a message editor cannot bypass an exact review, trial or approval", () => {
  const id = randomUUID();
  const version = { id, expectedRevision: 1 };
  const test = {
    action: "trial",
    target: "preview",
    operationId: randomUUID(),
    ...version,
  };
  assert.ok(allowed("funnel", test, "trial"));
  assert.equal(allowed("funnel", test, "draft", "read"), false);
  for (const action of ["cancelMessage", "review"]) {
    assert.ok(allowed("funnel", { action, ...version }, "send"));
    assert.equal(
      allowed("funnel", { action, ...version }, "draft", "trial", "publish"),
      false,
    );
  }
  const legacy = {
    action: "broadcast",
    operationId: randomUUID(),
    recipients: "all",
    text: "Урок",
  };
  assert.equal(
    authorCall.safeParse({ tool: "funnel", command: legacy }).success,
    false,
  );
});

await test("events use the same signed-bigint cursor bound as the cabinet", () => {
  const accepts = (after: string) =>
    authorCall.safeParse({
      tool: "analytics",
      command: { action: "events", after },
    }).success;
  assert.equal(accepts("9223372036854775807"), true);
  for (const value of [
    "9223372036854775808",
    "9999999999999999999",
    "-1",
    "00",
    "1x",
  ])
    assert.equal(accepts(value), false);
});

await test("a grant for writing cannot read private attachment bytes and cannot supply a path", () => {
  const id = randomUUID();
  const asset = { action: "material", materialId: randomUUID(), assetId: id };
  assert.equal(allowed("attachments", asset, "draft"), false);
  assert.ok(allowed("attachments", asset, "read"));
  assert.ok(allowed("attachments", { action: "message", assetId: id }, "read"));
  assert.equal(
    authorCall.safeParse({
      tool: "attachments",
      command: { ...asset, path: "/unexpected" },
    }).success,
    false,
  );
});

await test("adding a live recording changes access to its materials", () => {
  const record = {
    action: "live",
    command: {
      action: "record",
      id: randomUUID(),
      version: 1,
      materials: [randomUUID()],
    },
  };
  assert.equal(allowed("programme", record, "publish"), false);
  assert.ok(allowed("programme", record, "publish", "rights"));
});

await test("an author can grant access to personal session reminders separately", () => {
  const reminder = { action: "reminder", id: randomUUID(), enabled: true };
  assert.ok(allowed("settings", reminder, "settings"));
  assert.ok(!allowed("settings", reminder, "publish", "read", "draft"));
});

await test("Prodamus verification requires both support and payments", () => {
  for (const result of [
    { outcome: "closed" },
    { outcome: "refunded", externalId: "123" },
  ]) {
    const cmd = {
      action: "verifyProdamus",
      attempt: randomUUID(),
      amount: 43100,
      verified: true,
      ...result,
    };
    assert.ok(allowed("support", cmd, "support", "payments"));
    assert.ok(!allowed("support", cmd, "support"));
    assert.ok(!allowed("support", cmd, "payments"));
  }
});

await test("receiving a payment method refusal needs both support and payment credentials", () => {
  const cmd = {
    action: "refuseCharges",
    id: randomUUID(),
    parent: randomUUID(),
    receivedByEmail: true,
  };
  assert.ok(allowed("support", cmd, "support", "payments"));
  for (const grant of ["support", "payments", "rights", "sales"])
    assert.ok(!allowed("support", cmd, grant));
  assert.equal(
    authorCall.safeParse({
      tool: "support",
      command: { ...cmd, receivedByEmail: false },
    }).success,
    false,
  );
});

await test("club conditions have a read mode and publication requires both sales and publish", () => {
  const document = JSON.parse(
    readFileSync("tools/scenarios/club-terms.json", "utf8"),
  ) as unknown;
  const command = { action: "setClubTerms", document };
  const read = { action: "clubTerms" };
  assert.ok(allowed("sales", read, "read"));
  assert.ok(allowed("sales", command, "sales", "publish"));
  for (const grant of ["sales", "publish", "read", "payments"])
    assert.ok(!allowed("sales", command, grant));
  const result = (cmd: unknown, view: unknown) =>
    parseAuthorReply(authorCall.parse({ tool: "sales", command: cmd }), {
      status: 200,
      view,
    }).view;
  assert.deepEqual(result(read, null), { document: null });
  assert.deepEqual(result(read, document), { document });
  assert.deepEqual(result(command, { edition: 1 }), { edition: 1 });
  assert.throws(() => result(command, { edition: 2 }));
  assert.throws(() => result(read, { edition: 1 }));
});

await test("planning sales, reading the people and sending to them are separate rights", () => {
  const window = randomUUID();
  const plan = { window, expectedRevision: 1 };
  const needs = {
    read: [{ action: "state" }, { action: "link", source: "video" }],
    analytics: [{ action: "people" }, { action: "statistics" }],
    sales: [
      { action: "open", revision: 1 },
      { action: "close", revision: 1 },
      { action: "cancel", revision: 1, window },
      { action: "disableWindows", revision: 1, mode: "open" },
    ],
    draft: [
      { action: "saveMessages", window, expectedRevision: 0, messages: [] },
    ],
    trial: [{ action: "testMessages", ...plan, operationId: randomUUID() }],
    send: [
      { action: "reviewMessages", ...plan },
      { action: "cancelMessages", ...plan },
      {
        action: "confirmMessages",
        ...plan,
        token: randomUUID(),
        confirmed: true,
      },
    ],
  };
  const rights = Object.keys(needs);
  for (const [right, commands] of Object.entries(needs))
    for (const command of commands) {
      assert.ok(allowed("enrollment", command, right), command.action);
      const others = rights.filter((name) => name !== right);
      assert.equal(allowed("enrollment", command, ...others), false);
    }
  // A change without the revision it was decided on, or a confirmation in passing.
  for (const command of [
    { action: "close" },
    { action: "confirmMessages", ...plan, token: randomUUID() },
  ])
    assert.equal(
      authorCall.safeParse({ tool: "enrollment", command }).success,
      false,
    );
});

await test("a personal link needs the right to sell, and its reply must be about the same command", () => {
  const link = {
    id: randomUUID(),
    product: { kind: "club", months: 6, recurring: false },
    amount: 28300,
    note: "Для знакомого",
  };
  const id = randomUUID();
  const create = { action: "createPersonalLink", link };
  const disable = { action: "disablePersonalLink", link: id };
  for (const command of [create, disable, { action: "personalLinks" }]) {
    assert.ok(allowed("sales", command, "sales"), command.action);
    assert.equal(
      allowed("sales", command, "read", "publish", "payments", "support"),
      false,
    );
  }
  const call = authorCall.parse({ tool: "sales", command: create });
  assert.ok(
    call.tool === "sales" && call.command.action === "createPersonalLink",
  );
  assert.equal(call.command.link.limit, 1);
  const view = {
    id,
    request: link.id,
    url: "https://school.example.test/offers/" + id,
    title: "Клуб на 6 месяцев",
    product: link.product,
    amount: link.amount,
    currency: "RUB",
    note: link.note,
    recipient: null,
    limit: 1,
    expiresAt: null,
    createdAt: "2030-01-02T10:00:00.000Z",
    disabledAt: null,
    state: "open",
    purchases: 0,
    buyers: [],
  };
  const reply = (command: unknown, answer: unknown) =>
    parseAuthorReply(authorCall.parse({ tool: "sales", command }), {
      status: 200,
      view: answer,
    }).view;
  assert.deepEqual(reply(create, view), view);
  assert.throws(() => reply(create, { ...view, request: randomUUID() }));
  assert.throws(() => reply(disable, view), "The link is still open");
  const disabled = {
    ...view,
    state: "disabled",
    disabledAt: "2030-01-03T10:00:00.000Z",
  };
  assert.deepEqual(reply(disable, disabled), disabled);
  assert.throws(() => reply(disable, { ...disabled, id: randomUUID() }));
  // No silent loss of a field the author has set.
  for (const wrong of [
    { ...link, limit: 0 },
    { ...link, product: { ...link.product, months: 4 } },
    { ...link, expiresAt: "2030-01-02T10:00" },
  ])
    assert.equal(
      authorCall.safeParse({
        tool: "sales",
        command: { action: "createPersonalLink", link: wrong },
      }).success,
      false,
    );
});

await test("a link to courses keeps the parts and the terms the author gave", () => {
  const course = randomUUID();
  const group = randomUUID();
  const part = { kind: "course", id: course, title: "Ритм" };
  const terms = {
    url: "https://example.test/legal/purchase/v1",
    text: "Синтетическая редакция",
    label: "Принимаю",
    summary: "Доступ после оплаты",
    baseAmount: 30000,
    materialsAmount: 20000,
    supportAmount: 1000,
  };
  const parse = (product: unknown) =>
    authorCall.safeParse({
      tool: "sales",
      command: {
        action: "createPersonalLink",
        link: { id: randomUUID(), amount: 21000, product },
      },
    });
  const product = {
    kind: "courses",
    parts: [
      { ...part, id: course.toUpperCase() },
      { kind: "community", id: group, title: "Практикум", days: 30 },
    ],
    terms,
  };
  const sent = parse(product);
  assert.ok(
    sent.success &&
      sent.data.tool === "sales" &&
      sent.data.command.action === "createPersonalLink" &&
      sent.data.command.link.product.kind === "courses",
  );
  assert.equal(sent.data.command.link.product.parts[0]?.id, course);
  const amounts = {
    baseAmount: 30000,
    materialsAmount: 20000,
    supportAmount: 1000,
  };
  // The missing terms are refused by the server, which names the reason.
  for (const right of [
    { ...product, title: "Для своих" },
    { ...product, terms: { offer: randomUUID(), ...amounts } },
    { ...product, terms: undefined },
  ])
    assert.ok(parse(right).success, JSON.stringify(right));
  for (const wrong of [
    { ...product, parts: [] },
    { ...product, parts: [product.parts[1]] },
    { ...product, parts: [{ ...part, kind: "club" }] },
    { ...product, terms: { offer: randomUUID() } },
    { ...product, terms: { ...terms, offer: randomUUID() } },
    { ...product, months: 6 },
  ])
    assert.ok(!parse(wrong).success, JSON.stringify(wrong));
});

await test("a personal link names its recipient by email or by Telegram, one of them", () => {
  const link = {
    id: randomUUID(),
    product: { kind: "club", months: 1, recurring: false },
    amount: 28300,
  };
  const parse = (recipient: unknown) => {
    const { data } = authorCall.safeParse({
      tool: "sales",
      command: { action: "createPersonalLink", link: { ...link, recipient } },
    });
    return data?.tool === "sales" &&
      data.command.action === "createPersonalLink"
      ? data.command.link.recipient
      : "refused";
  };
  assert.deepEqual(parse({ email: " Friend@Example.TEST " }), {
    email: "friend@example.test",
  });
  for (const telegram of ["1000000295", "@Sample_Name"])
    assert.deepEqual(parse({ telegram }), { telegram });
  assert.equal(parse(undefined), undefined);
  for (const wrong of [
    {},
    { email: "friend" },
    { telegram: "Sample_Name" },
    { telegram: "@a b" },
    { telegram: "0" },
    { email: "friend@example.test", telegram: "1000000295" },
  ])
    assert.equal(parse(wrong), "refused");
});

await test("club library uploads cannot publish or read other editions", () => {
  const bundle = JSON.parse(
    readFileSync("tests/fixtures/club-library.json", "utf8"),
  ) as unknown;
  const target = { id: "weekly", version: "1.2.0" };
  const commands = [
    ["read", { action: "bundles" }],
    ["read", { action: "previewBundle", ...target }],
    ["draft", { action: "uploadBundle", bundle }],
    ["publish", { action: "publishBundle", ...target, expectedRevision: 0 }],
    ["publish", { action: "hideBundle", ...target, expectedRevision: 1 }],
  ] as const;
  for (const [grant, command] of commands) {
    assert.ok(allowed("club", command, grant));
    assert.ok(
      !allowed(
        "club",
        command,
        ...["read", "draft", "publish", "rights"].filter((p) => p !== grant),
      ),
    );
  }
  const preview = authorCall.parse({ tool: "club", command: commands[1][1] });
  const reply = (value: unknown) =>
    parseAuthorReply(preview, {
      status: 200,
      view: { bundle: value, revision: 0, active: null },
    });
  assert.deepEqual(reply(bundle).view.bundle, bundle);
  assert.throws(() => reply({ ...(bundle as object), version: "2.0.0" }));
});
