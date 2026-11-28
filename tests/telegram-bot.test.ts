import assert from "node:assert/strict";
import { test } from "node:test";
import { readUpdate } from "../apps/telegram/update.js";
const message = {
  chat: { type: "private", id: 123 },
  from: { id: 123, is_bot: false },
  text: "/start",
};
await test("a real private sender can request the free file without a cabinet", () => {
  assert.deepEqual(readUpdate({ update_id: 42, message }), {
    updateId: 42,
    telegramId: "123",
    action: "material",
  });
  assert.equal(
    readUpdate({
      update_id: 42,
      message: { ...message, chat: { type: "group", id: -123 } },
    }),
    null,
  );
});

await test("callbacks accept only an explicit decision by the same private sender", () => {
  const id = "533493d4-9708-4cf8-8026-080b395010ba";
  const callback = {
    id: "callback",
    message: { chat: message.chat },
    from: message.from,
    data: "approve:" + id,
  };
  assert.deepEqual(readUpdate({ update_id: 43, callback_query: callback }), {
    updateId: 43,
    telegramId: "123",
    action: "approve",
    attemptId: id,
  });
  assert.equal(
    readUpdate({
      update_id: 44,
      callback_query: { ...callback, data: "material:" + id },
    }),
    null,
  );
  assert.equal(
    readUpdate({
      update_id: 45,
      callback_query: { ...callback, from: { id: 456, is_bot: false } },
    }),
    null,
  );
});

await test("the private chat identifies the contact change being confirmed", async () => {
  const { botReply } = await import("../packages/contracts/telegram.js");
  const { delivery } = await import("../apps/telegram/delivery.js");
  for (const [purpose, expected] of [
    ["change-current", "смену почты"],
    ["change-next", "замену Telegram"],
  ] as const) {
    const reply = botReply.parse({
      kind: "prompt",
      purpose,
      attemptId: "533493d4-9708-4cf8-8026-080b395010ba",
    });
    const { body } = delivery("123", reply);
    assert.ok(typeof body === "string" && body.includes(expected));
  }
});

await test("a marked start link preserves its source and cannot be forwarded", () => {
  const marked = { ...message, text: "/start f_video_demo" };
  assert.deepEqual(readUpdate({ update_id: 46, message: marked }), {
    updateId: 46,
    telegramId: "123",
    action: "entry",
    source: "video_demo",
  });
  assert.equal(
    readUpdate({ update_id: 47, message: { ...marked, forward_origin: {} } }),
    null,
  );
});
