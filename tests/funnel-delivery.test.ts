import assert from "node:assert/strict";
import { test } from "node:test";
import { funnelMessage } from "../apps/telegram/delivery.js";

await test("an offer button opens the exact offer and keeps the video entry tag", (t) => {
  const previous = process.env.TELEGRAM_ACCOUNT_URL;
  process.env.TELEGRAM_ACCOUNT_URL = "https://courses.example.test/account";
  t.after(() => {
    if (previous === undefined) delete process.env.TELEGRAM_ACCOUNT_URL;
    else process.env.TELEGRAM_ACCOUNT_URL = previous;
  });
  const offer = "00000000-0000-4000-8000-000000000067";
  const message = funnelMessage({
    id: "00000000-0000-4000-8000-000000000068",
    chat: "100",
    text: "Продолжи обучение",
    choices: ["Оглавление", "Другая тема"],
    offer: { id: offer, source: "first_video" },
  });
  assert.equal(message.method, "sendMessage");
  if (typeof message.body !== "string") assert.fail("Expected JSON message");
  const payload = JSON.parse(message.body) as {
    reply_markup: { inline_keyboard: unknown };
  };
  assert.deepEqual(payload.reply_markup.inline_keyboard, [
    [
      {
        text: "Открыть предложение",
        url:
          "https://courses.example.test/offers/" +
          offer +
          "?source=first_video",
      },
    ],
    [
      {
        text: "Оглавление",
        callback_data: "f:00000000-0000-4000-8000-000000000068:0",
      },
    ],
    [
      {
        text: "Другая тема",
        callback_data: "f:00000000-0000-4000-8000-000000000068:1",
      },
    ],
  ]);
});
