import { test } from "node:test";
import assert from "node:assert/strict";
import {
  funnelCommand,
  funnelDraft,
  funnelDelivery,
} from "../packages/contracts/funnels.js";

const photo = {
  id: crypto.randomUUID(),
  kind: "photo",
  name: "Кадр.jpg",
  mime: "image/jpeg",
  bytes: 100,
  sha256: "a".repeat(64),
};
const video = {
  ...photo,
  id: crypto.randomUUID(),
  kind: "video",
  name: "Сюжет.mp4",
  mime: "video/mp4",
};
const pdf = {
  ...photo,
  id: crypto.randomUUID(),
  kind: "document",
  name: "Текст.pdf",
  mime: "application/pdf",
};
const buttons = [
  { label: "Памятка", url: "https://example.test/guide?a=1&b=2" },
];
const note = {
  text: "<blockquote>Мысль</blockquote>",
  format: "rich",
  buttons,
  media: [photo],
};
function variants(body: object) {
  const result = [];
  result.push(
    funnelDraft.safeParse({
      title: "Курс",
      first: "one",
      material: { title: "Пример", content: "Текст" },
      steps: [{ ...body, id: "one", delaySeconds: 0 }],
    }).success,
  );
  result.push(
    funnelDelivery.safeParse({ ...body, id: crypto.randomUUID(), chat: "901" })
      .success,
  );
  for (const target of [
    { kind: "broadcast", recipients: "all" },
    { kind: "channel" },
  ])
    result.push(
      funnelCommand.safeParse({
        action: "compose",
        id: crypto.randomUUID(),
        expectedRevision: 0,
        draft: { title: "Сюжет", target, sendAt: null, body },
      }).success,
    );
  return result;
}
await test("the stored message, step and Telegram reservation share caption, album and button rules", () => {
  for (const value of [
    note,
    { text: "Сообщение", buttons },
    { text: "Кадры", media: [photo, video] },
    { text: "Файл", media: [pdf] },
    { ...note, text: "<b>" + "я".repeat(1024) + "</b>" },
  ])
    assert.deepEqual(variants(value), [true, true, true, true]);
  for (const value of [
    { ...note, buttons: [{ label: "Открыть", url: "javascript:alert(1)" }] },
    {
      ...note,
      buttons: [
        {
          label: "Открыть",
          url: "https://api.telegram.org/bot123/sendMessage",
        },
      ],
    },
    {
      ...note,
      buttons: [{ label: "Ссылка\nна сайт", url: "https://example.test/" }],
    },
    { ...note, media: [photo, video] },
    { ...note, text: "я".repeat(1025) },
    { text: "Вложение", media: [photo, pdf] },
    { text: "Дубль", media: [photo, photo] },
    { ...note, media: [{ ...photo, name: "../a.jpg" }] },
    { ...note, media: [{ ...photo, mime: "video/mp4" }] },
    { ...note, media: [{ ...photo, url: "https://example.test/file.jpg" }] },
    {
      text: "Слишком много",
      media: Array.from({ length: 11 }, () => ({
        ...photo,
        id: crypto.randomUUID(),
      })),
    },
  ])
    assert.deepEqual(variants(value), [false, false, false, false]);
});

import {
  messageChannel,
  matchesChannel,
} from "../packages/contracts/message-channels.js";
await test("a channel trial is limited to the exact, private, non-community destination", () => {
  const id = "-100800000001";
  const channels = { preview: id, publish: "-100800000002" };
  assert.equal(messageChannel("preview", channels, []), id);
  assert.equal(messageChannel("preview", channels, [id]), undefined);
  assert.equal(
    messageChannel("preview", { ...channels, publish: id }, []),
    undefined,
  );
  assert.equal(messageChannel("publish", {}, []), undefined);
  const chat = { type: "channel", id: Number(id) };
  assert.ok(matchesChannel("preview", id, chat));
  for (const other of [
    { ...chat, id: -100800000003 },
    { ...chat, type: "supergroup" },
    { ...chat, username: "public" },
    { ...chat, active_usernames: ["public"] },
    null,
  ])
    assert.equal(matchesChannel("preview", id, other), false);
  assert.ok(matchesChannel("publish", id, { ...chat, username: "public" }));
});
import { funnelMessage } from "../apps/telegram/delivery.js";

function part(form: FormData, key: string): unknown {
  const value = form.get(key);
  if (typeof value !== "string") assert.fail("Expected a text part");
  return JSON.parse(value) as unknown;
}

await test("Telegram receives authorized uploads as multipart data with the exact caption and keyboard", async () => {
  const id = crypto.randomUUID();
  const bytes = new Map([
    [photo.id, new Blob(["JPEG"])],
    [video.id, new Blob(["mp4"])],
  ]);
  const job = funnelDelivery.parse({ ...note, id, chat: "101" });
  assert.throws(() => funnelMessage(job));
  const single = funnelMessage(job, bytes);
  assert.equal(single.method, "sendPhoto");
  assert.ok(single.body instanceof FormData);
  const image = single.body.get("photo");
  assert.ok(image instanceof File);
  assert.equal(await image.text(), "JPEG");
  assert.equal(image.name, photo.name);
  assert.equal(single.body.get("caption"), "Мысль");
  assert.deepEqual(part(single.body, "caption_entities"), [
    { type: "blockquote", offset: 0, length: 5 },
  ]);
  assert.deepEqual(part(single.body, "reply_markup"), {
    inline_keyboard: [[{ text: buttons[0]!.label, url: buttons[0]!.url }]],
  });
  const album = funnelMessage(
    funnelDelivery.parse({
      id,
      chat: "-100800000001",
      channel: "preview",
      ...note,
      buttons: undefined,
      media: [photo, video],
    }),
    bytes,
  );
  assert.equal(album.method, "sendMediaGroup");
  assert.ok(album.body instanceof FormData);
  assert.equal(album.body.get("reply_markup"), null);
  assert.deepEqual(part(album.body, "media"), [
    {
      type: "photo",
      media: "attach://file0",
      caption: "Мысль",
      caption_entities: [{ type: "blockquote", offset: 0, length: 5 }],
    },
    { type: "video", media: "attach://file1" },
  ]);
  assert.equal(await (album.body.get("file1") as File).text(), "mp4");
  assert.equal(
    funnelMessage(funnelDelivery.parse({ ...job, media: [video] }), bytes)
      .method,
    "sendVideo",
  );
  assert.equal(
    funnelMessage(
      funnelDelivery.parse({ ...job, media: [pdf] }),
      new Map([[pdf.id, new Blob(["pdf"])]]),
    ).method,
    "sendDocument",
  );
});

await test("edition requests fit PostgreSQL integers, including a save which increments the revision", () => {
  for (const command of [
    { action: "preview", slug: "demo", revision: 2147483648 },
    { action: "publish", slug: "demo", expectedRevision: 2147483648 },
    {
      action: "test",
      slug: "demo",
      expectedRevision: 2147483648,
      operationId: crypto.randomUUID(),
    },
    {
      action: "save",
      slug: "demo",
      expectedRevision: 2147483647,
      draft: {
        title: "Курс",
        first: "one",
        material: { title: "Пример", content: "Текст" },
        steps: [{ ...note, id: "one", delaySeconds: 0 }],
      },
    },
  ])
    assert.equal(funnelCommand.safeParse(command).success, false);
  assert.ok(
    funnelCommand.safeParse({
      action: "preview",
      slug: "demo",
      revision: 2147483647,
    }).success,
  );
});

await test("student actions cannot add a keyboard to an album at dispatch", () => {
  const request = {
    id: crypto.randomUUID(),
    text: "Образец",
    chat: "504",
    student: "654",
  };
  assert.ok(funnelDelivery.safeParse({ ...request, media: [photo] }).success);
  assert.equal(
    funnelDelivery.safeParse({ ...request, media: [photo, video] }).success,
    false,
  );
});
