import assert from "node:assert/strict";
import { test } from "node:test";
import { relayDelivery } from "../packages/runtime/telegram-relay.js";
import { funnelRelayStarted } from "../packages/contracts/funnels.js";

await test("only explicit pre-dispatch rejection is safe to retry after a 503", async (t) => {
  let dispatch = "rejected";
  t.mock.method(
    globalThis,
    "fetch",
    () =>
      new Response(null, {
        status: 503,
        headers: { [funnelRelayStarted]: dispatch },
      }),
  );
  const send = async () =>
    (
      await relayDelivery(
        {
          id: "00000000-0000-4000-8000-000000000068",
          chat: "100",
          text: "Продление",
        },
        "test",
      )
    ).outcome;
  assert.equal(await send(), "rejected");
  for (dispatch of ["started", ""]) assert.equal(await send(), "unknown");
});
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

import { funnelDelivery, funnelDraft } from "../packages/contracts/funnels.js";
const authorChannel = [
  { text: "Канал Кирилла", url: "https://t.me/sachkov_blog" },
];

const sample = {
  id: "00000000-0000-4000-8000-000000000068",
  chat: "100",
  text: '🚀 <b>Тест</b> <a href="https://example.test/">сайт</a>',
  choices: ["Да", "Нет"],
};
function payload(input: unknown) {
  const result = funnelMessage(funnelDelivery.parse(input));
  if (typeof result.body !== "string") assert.fail();
  return JSON.parse(result.body) as {
    text: string;
    entities?: unknown;
    reply_markup?: unknown;
  };
}
await test("Telegram formatting is opt-in and keeps UTF-16 ranges and buttons", () => {
  const plain = payload(sample);
  assert.equal(plain.text, sample.text);
  const formatted = payload({ ...sample, format: "rich" });
  assert.equal(formatted.text, "🚀 Тест сайт");
  assert.deepEqual(formatted.entities, [
    { type: "bold", offset: 3, length: 4 },
    { type: "text_link", url: "https://example.test/", offset: 8, length: 4 },
  ]);
  assert.deepEqual(plain.reply_markup, formatted.reply_markup);
});
await test("the author contract rejects malformed formatting before delivery", () => {
  const draft = (text: string, format: "rich" | null = "rich") =>
    funnelDraft.safeParse({
      title: "План",
      material: { title: "Файл", content: "Текст" },
      first: "intro",
      steps: [
        { id: "intro", text, delaySeconds: 0, format: format ?? undefined },
      ],
    }).success;
  assert.equal(draft("<b>Привет</b>"), true);
  assert.equal(draft("<b>обычный", null), true);
  for (const invalid of ["\ud83d", "abc\u0000def"]) {
    assert.equal(draft(invalid, null), false);
    assert.equal(draft(invalid), false);
  }
  assert.equal(draft("<b>x</b>".repeat(100)), true);
  assert.equal(draft("<b>x</b>".repeat(101)), false);
  for (const text of [
    '<a href="javascript:alert(1)">ссылка</a>',
    "<b>",
    "<b> </b>",
    "<b>без конца",
    "<b><i>x</b></i>",
    "<script>x</script>",
  ])
    assert.equal(draft(text), false);
});

await test("rich text cannot split a surrogate or expose a bot endpoint", () => {
  for (const text of [
    "<b>\ud83d</b>\ude80",
    "<b>safe</b>\ud800",
    '<a href="https://api.telegram.org/file/botSynthetic/private">невидимая ссылка</a>',
    '<a href="https://%61pi.telegram.org./%62otTest/endpoint">скрытая</a>',
    '<a href="https://example.test/&#10;">ввод</a>'.replace("&#10;", "\u0001"),
    '<a href="https://example.test/%0a">ввод</a>',
    '<a href="https://user@example.test/">адрес</a>',
  ])
    assert.equal(
      funnelDelivery.safeParse({ ...sample, text, format: "rich" }).success,
      false,
    );
});

await test("preview and delivery treat an escaped query separator as a single ampersand", () => {
  const message = payload({
    ...sample,
    format: "rich",
    text: '<a href="https://example.test/?a=1&amp;b=2">сайт</a>',
  });
  assert.deepEqual(message.entities, [
    {
      type: "text_link",
      offset: 0,
      length: 4,
      url: "https://example.test/?a=1&b=2",
    },
  ]);
});

await test("a private rehearsal has the same offer button without a live source tag", (t) => {
  const old = process.env.TELEGRAM_ACCOUNT_URL;
  process.env.TELEGRAM_ACCOUNT_URL = "https://courses.example.test/account";
  t.after(() => {
    if (old === undefined) delete process.env.TELEGRAM_ACCOUNT_URL;
    else process.env.TELEGRAM_ACCOUNT_URL = old;
  });
  const id = "BBCCDDEE-FEED-4567-8111-AACCBBCCDDDD";
  const rehearsal = { ...sample, format: "rich", previewOffer: id };
  const message = payload(rehearsal);
  assert.deepEqual(
    (message.reply_markup as { inline_keyboard: unknown[] }).inline_keyboard[0],
    [
      {
        text: "Открыть предложение",
        url: "https://courses.example.test/offers/" + id.toLowerCase(),
      },
    ],
  );
  assert.equal(
    funnelDelivery.safeParse({
      ...rehearsal,
      offer: { id: sample.id, source: "first" },
    }).success,
    false,
  );
});

await test("one material card accepts one immediate silent MP4 and no other actions", () => {
  const film = {
    id: crypto.randomUUID(),
    kind: "video",
    mime: "video/mp4",
    name: "scroll.mp4",
    bytes: 8,
    sha256: "a".repeat(64),
  };
  const step = {
    id: "preview",
    text: "Справочник",
    delaySeconds: 0,
    media: [film],
  };
  const material = { publicationId: crypto.randomUUID() };
  const draft = {
    title: "Справочник",
    singleMessage: true,
    material,
    first: "preview",
    steps: [step],
  };
  assert.ok(funnelDraft.safeParse(draft).success);
  const rich = {
    ...step,
    format: "rich",
    text: "<b>📄 Гайд</b>\n\n<i>Внутри</i>",
  };
  assert.ok(funnelDraft.safeParse({ ...draft, steps: [rich] }).success);
  for (const patch of [
    { material: { title: "Файл", content: "Текст" } },
    { material: { ...material, following: [crypto.randomUUID()] } },
    { steps: [step, { ...step, id: "second" }] },
    { first: "other" },
    ...[
      { media: [] },
      { media: [{ ...film, kind: "document" }] },
      { delaySeconds: 1 },
      { text: "я".repeat(1024) },
      { offerId: crypto.randomUUID() },
      { next: "preview" },
      { buttons: [{ label: "Переход", url: "https://example.org" }] },
    ].map((change) => ({ steps: [{ ...step, ...change }] })),
  ])
    assert.equal(funnelDraft.safeParse({ ...draft, ...patch }).success, false);
});

await test("one Bot API animation carries the caption and the recipient's link only in its button", () => {
  const film = {
    id: crypto.randomUUID(),
    kind: "video",
    mime: "video/mp4",
    name: "scroll.mp4",
    bytes: 8,
    sha256: "a".repeat(64),
  };
  const materialUrl =
    "https://example.test/lessons/" +
    crypto.randomUUID() +
    "?delivery=" +
    crypto.randomUUID();
  const job = funnelDelivery.parse({
    id: crypto.randomUUID(),
    chat: "123",
    format: "rich",
    text: "<b>📄 Гайд</b>\n\n<i>Внутри</i>",
    media: [film],
    materialUrl,
  });
  const files = new Map([[film.id, new Blob(["preview!"])]]);
  const message = funnelMessage(job, files);
  assert.equal(message.method, "sendAnimation");
  assert.ok(message.body instanceof FormData);
  assert.ok(message.body.get("animation") instanceof Blob);
  assert.equal(message.body.get("caption"), "📄 Гайд\n\nВнутри");
  const entities = message.body.get("caption_entities");
  assert.ok(typeof entities === "string");
  assert.deepEqual(JSON.parse(entities), [
    { type: "bold", offset: 0, length: 7 },
    { type: "italic", offset: 9, length: 6 },
  ]);
  assert.equal(
    message.body.get("reply_markup"),
    JSON.stringify({
      inline_keyboard: [
        [{ text: "Открыть материал", url: materialUrl }],
        authorChannel,
      ],
    }),
  );
  const ordinary = funnelDelivery.parse({
    id: job.id,
    chat: job.chat,
    text: job.text,
    media: [film],
  });
  assert.equal(funnelMessage(ordinary, files).method, "sendVideo");
});

await test("an application entry is one private message with a button that opens it in Telegram", () => {
  const app = { label: "Открыть", url: "https://example.test/app/" };
  const step = { id: "card", text: "Приложение", delaySeconds: 0 };
  const draft = {
    title: "Приложение",
    singleMessage: true,
    material: { app },
    first: "card",
    steps: [step],
  };
  const photo = {
    id: crypto.randomUUID(),
    kind: "photo",
    mime: "image/png",
    name: "cover.png",
    bytes: 8,
    sha256: "a".repeat(64),
  };
  assert.ok(funnelDraft.safeParse(draft).success);
  const pictured = { ...step, media: [photo] };
  assert.ok(funnelDraft.safeParse({ ...draft, steps: [pictured] }).success);
  for (const patch of [
    { singleMessage: undefined },
    { material: { app: { ...app, url: "http://example.test/" } } },
    ...[
      "https://a:b@example.test/",
      "https:example.test/x",
      "https://example.test/a b",
      "https://api.telegram.org/bot123:abc/getMe",
    ].map((url) => ({ material: { app: { ...app, url } } })),
    { steps: [{ ...pictured, media: [photo, photo] }] },
    { steps: [{ ...step, next: "card" }] },
    { steps: [{ ...step, delaySeconds: 1 }] },
  ])
    assert.equal(funnelDraft.safeParse({ ...draft, ...patch }).success, false);

  const job = { id: crypto.randomUUID(), chat: "123", text: "Текст", app };
  const markup = {
    inline_keyboard: [
      [{ text: app.label, web_app: { url: app.url } }],
      authorChannel,
    ],
  };
  const plain = funnelMessage(funnelDelivery.parse(job));
  assert.equal(plain.method, "sendMessage");
  assert.ok(typeof plain.body === "string");
  assert.deepEqual(JSON.parse(plain.body), {
    chat_id: "123",
    text: "Текст",
    reply_markup: markup,
  });
  const file = funnelMessage(
    funnelDelivery.parse({ ...job, app: undefined, document: "Материал" }),
  );
  assert.equal(file.method, "sendDocument");
  assert.ok(file.body instanceof FormData);
  assert.equal(
    file.body.get("reply_markup"),
    JSON.stringify({ inline_keyboard: [authorChannel] }),
  );
  const bare = funnelMessage(funnelDelivery.parse({ ...job, app: undefined }));
  assert.ok(typeof bare.body === "string");
  assert.equal("reply_markup" in (JSON.parse(bare.body) as object), false);
  const card = funnelMessage(
    funnelDelivery.parse({ ...job, media: [photo] }),
    new Map([[photo.id, new Blob(["preview!"])]]),
  );
  assert.equal(card.method, "sendPhoto");
  assert.ok(card.body instanceof FormData);
  assert.equal(card.body.get("reply_markup"), JSON.stringify(markup));
  const channel = { ...job, chat: "-1001", channel: "publish" };
  assert.equal(funnelDelivery.safeParse(channel).success, false);
});
