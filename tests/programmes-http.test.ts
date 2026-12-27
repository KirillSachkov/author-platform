import {
  parseCommandReply,
  parseCommandSuccess,
} from "../packages/contracts/command-reply.js";
import assert from "node:assert/strict";
import test from "node:test";
import { programmeCommand } from "../packages/contracts/programmes.js";

await test("publishing content preserves visibility unless the author changes a reviewed publication", () => {
  const lesson = {
    materialId: "65a339d1-7009-4930-a644-1809b7111e87",
    version: 3,
  };
  const accepts = (intent: object) =>
    programmeCommand.safeParse({
      action: "publishLessons",
      lessons: [{ ...lesson, ...intent }],
    }).success;
  assert.equal(accepts({}), true);
  assert.equal(accepts({ open: true }), false);
  assert.equal(
    accepts({ visibility: { open: false, expectedGeneration: 4 } }),
    true,
  );
});

await test("publication replies preserve the protected-viewer refusal and reject invalid successful identifiers", () => {
  const command = programmeCommand.parse({
    action: "publishLessons",
    lessons: [{ materialId: crypto.randomUUID(), version: 1 }],
  });
  const denial = { status: 409, view: { error: "viewer_session_unverified" } };
  assert.deepEqual(parseCommandReply("programme", command, denial), denial);
  const pending = { status: 503, view: { error: "embed_privacy_unconfirmed" } };
  assert.deepEqual(parseCommandReply("programme", command, pending), pending);
  assert.deepEqual(
    parseCommandReply(
      "programme",
      { action: "syncVideoPrivacy", materialId: crypto.randomUUID() },
      pending,
    ),
    pending,
  );
  assert.throws(() =>
    parseCommandSuccess("programme", "addLesson", {
      materialId: "not-an-id",
      route: "/lessons/example",
    }),
  );
  assert.throws(() =>
    parseCommandSuccess("material", "upload", { assetId: "wrong" }),
  );
});

await test("an author announcement requires an audience and Telegram delivery is opt-in", () => {
  const request = {
    action: "announce",
    operationId: crypto.randomUUID(),
    audience: { courseId: crypto.randomUUID() },
    title: "Новая глава",
    text: "Доступны три занятия",
  };
  const accepted = programmeCommand.parse(request);
  assert.deepEqual(accepted, { ...request, publish: true, notify: false });
  assert.equal(
    programmeCommand.safeParse({ ...request, audience: {} }).success,
    false,
  );
  assert.equal(
    programmeCommand.safeParse({ ...request, link: "javascript:void(0)" })
      .success,
    false,
  );
});

await test("only a single publication can opt into notifying material readers", () => {
  const lesson = { materialId: crypto.randomUUID(), version: 2 };
  assert.equal(
    programmeCommand.safeParse({
      action: "publishLessons",
      lessons: [lesson],
      notifyReaders: true,
    }).success,
    true,
  );
  assert.equal(
    programmeCommand.safeParse({
      action: "publishLessons",
      lessons: [lesson, { ...lesson, materialId: crypto.randomUUID() }],
      notifyReaders: true,
    }).success,
    false,
  );
});

await test("browser and MCP title edits require the draft version", async () => {
  const { materialCommand } =
    await import("../packages/contracts/materials.js");
  for (const [command, ids] of [
    [programmeCommand, { courseId: crypto.randomUUID() }],
    [materialCommand, { materialId: crypto.randomUUID() }],
  ] as const) {
    const intent = { action: "rename", title: "Второе название", ...ids };
    assert.equal(command.safeParse(intent).success, false);
    assert.ok(command.safeParse({ ...intent, version: 1 }).success);
  }
});

await test("a custom Telegram course or club announcement requires its own approved audience", () => {
  const command = {
    action: "announce",
    operationId: crypto.randomUUID(),
    audience: { club: true },
    title: "Встреча",
    text: "Подготовьте вопросы",
    notify: true,
    publish: false,
  };
  assert.equal(programmeCommand.safeParse(command).success, false);
  assert.equal(
    programmeCommand.safeParse({ ...command, publish: true }).success,
    false,
  );
  assert.equal(
    programmeCommand.safeParse({ ...command, confirmed: true }).success,
    false,
  );
  const review = { ...command, action: "reviewAnnouncement" };
  assert.ok(programmeCommand.safeParse(review).success);
  const approval = {
    token: crypto.randomUUID(),
    id: command.operationId,
    destination: "club",
    digest: "a".repeat(64),
    audienceDigest: "b".repeat(64),
    audience: 3,
    sendAt: null,
    revision: 1,
  };
  assert.deepEqual(
    parseCommandSuccess("programme", "reviewAnnouncement", {
      approval,
      body: "Встреча",
    }),
    { approval, body: "Встреча" },
  );
  assert.ok(
    programmeCommand.safeParse({ ...command, approval, confirmed: true })
      .success,
  );
  for (const change of [
    { confirmed: false },
    { notify: false, publish: true },
    { link: "https://api.telegram.org/bot123/sendMessage" },
    { text: "\u0000" },
  ]) {
    assert.equal(
      programmeCommand.safeParse({
        ...command,
        approval,
        confirmed: true,
        ...change,
      }).success,
      false,
    );
  }
});

import { announcementFeed } from "../packages/contracts/announcements.js";
await test("legacy announcement links cannot break the rest of the feed or escape the new address rules", () => {
  const items = [
    "https://example.test/курс 1",
    "https://api.telegram.org/bot123/sendMessage",
    "/courses/a",
  ].map((link) => ({
    title: "Новости",
    text: "Упражнение",
    link,
    pinned: true,
    id: crypto.randomUUID(),
    publishedAt: new Date().toISOString(),
  }));
  const feed = announcementFeed.parse({ items });
  assert.deepEqual(
    feed.items.map((i) => i.link),
    [new URL(items[0]!.link).href, null, "/courses/a"],
  );
  assert.equal(
    programmeCommand.safeParse({
      action: "announce",
      operationId: crypto.randomUUID(),
      audience: { club: true },
      title: "Встреча",
      text: "Подготовьте вопросы",
      link: items[0]!.link,
    }).success,
    false,
  );
});
