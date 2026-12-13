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

import { funnelCommand } from "../packages/contracts/funnels.js";

await test("broadcast requires an explicit audience and accepts an offer for purchase suppression", () => {
  const request = {
    action: "broadcast",
    operationId: crypto.randomUUID(),
    text: "Напоминание",
    offerId: crypto.randomUUID(),
  };
  assert.ok(funnelCommand.safeParse({ ...request, recipients: "all" }).success);
  assert.ok(
    funnelCommand.safeParse({ ...request, recipients: ["111"] }).success,
  );
  for (const recipients of [undefined, [], "", "everyone"])
    assert.equal(
      funnelCommand.safeParse({ ...request, recipients }).success,
      false,
    );
});

await test("a mini-course preserves the order of distinct published materials", () => {
  const publicationId = crypto.randomUUID();
  const following = [crypto.randomUUID(), crypto.randomUUID()];
  const save = (ids: string[]) =>
    funnelCommand.safeParse({
      action: "save",
      slug: "mini",
      expectedRevision: 0,
      draft: {
        title: "Мини-курс",
        material: { publicationId, following: ids },
        first: "end",
        steps: [{ id: "end", text: "Готово", delaySeconds: 0 }],
      },
    });
  assert.ok(save(following).success);
  assert.equal(save([...following, publicationId]).success, false);
  assert.equal(save([...following, ...following]).success, false);
});

await test("automatic transitions distinguish sources, observed actions, rights and purchases", () => {
  const id = crypto.randomUUID();
  function save(kind: string, target: string) {
    return funnelCommand.safeParse({
      action: "save",
      slug: "mini",
      expectedRevision: 0,
      draft: {
        title: "Выбор",
        material: { publicationId: id },
        first: "start",
        steps: [
          {
            id: "start",
            text: "Начало",
            delaySeconds: 0,
            branch: { kind, target, yes: "yes", no: "no" },
          },
          { id: "yes", text: "Да", delaySeconds: 0 },
          { id: "no", text: "Нет", delaySeconds: 0 },
        ],
      },
    });
  }
  assert.ok(save("entered", "video_1").success);
  assert.ok(save("access", "club").success);
  for (const kind of ["access", "purchased", "lessonOpened", "offerOpened"]) {
    assert.ok(save(kind, id).success);
    assert.equal(save(kind, "video_1").success, false);
  }
});
